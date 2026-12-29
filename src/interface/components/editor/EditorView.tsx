'use client';

import type { KieVideoModelFamilyId } from '@/core/config/kie-video-models';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from '@/interface/components/ui/icons';
import { useTimelineStore } from '@/interface/hooks/use-timeline-store';
import {
  addTimelineTrack,
  getLatestRenderJob,
  getOrCreateTimeline,
  getStoryboardUpdates,
  getTimelineClips,
  getTimelineTracks,
  importStoryboardToTimeline,
  addUploadedClips,
  addLibraryClips,
  removeTimelineClip,
  removeTimelineTrack,
  updateTimelineClip,
  updateTimelineSettings,
  updateTimelineTrack,
  upsertTimelineClips,
  upsertTimelineTracks,
} from '@/core/actions/timeline';
import { createClient } from '@/infrastructure/supabase/client';
import { diffTimeline, isEmptyDiff } from '@/interface/lib/timeline-diff';
import { timelineToOutputMs } from '@/core/services/timeline-ops';
import { getTimelineTranscripts, correctTranscriptWord } from '@/core/actions/transcript';
import { transcriptCaptions, type SourceTranscript } from '@/core/services/transcript';
import { isCaptionStyle } from '@/core/services/captions';
import type { TimelineClip, TimelineProject, TimelineTrack } from '@/core/types/timeline';
import { DEFAULT_FRAME_FIT } from '@/core/services/video-format';
import { isStaleServerActionError, recoverFromStaleServerAction } from '@/interface/lib/server-action-recovery';
import { listTimelineRevisions, restoreTimelineRevision } from '@/core/actions/timeline-revisions';
import { createReviewLink, listReviewLinks, setReviewNoteResolved, turnOffReviewLink, type OwnerShare } from '@/core/actions/video-review';
import { autoEditInstruction, openingTitle, type AutoEditStyle } from '@/core/services/auto-edit';
import { EditorWorkspace, type RenderState } from './EditorWorkspace';
import type { AgentReply } from './AgentPanel';
import type { TakeStatus } from './ClipPanel';

type Snapshot = { clips: TimelineClip[]; tracks: TimelineTrack[]; grade: string; resolution: string; fit: string };
const IDLE: RenderState = { status: 'idle', progress: 0, stage: '', url: null, storageKey: null, error: null };
const MUSIC_EXTENSIONS = ['mp3', 'm4a', 'aac', 'wav', 'ogg'];

function snapshotOf(s: { clips: TimelineClip[]; tracks: TimelineTrack[]; timeline: TimelineProject | null }): Snapshot {
  return {
    clips: s.clips,
    tracks: s.tracks,
    grade: s.timeline?.color_grade_id || 'natural',
    resolution: s.timeline?.resolution || '1920x1080',
    fit: s.timeline?.frame_fit || DEFAULT_FRAME_FIT,
  };
}

/** Unsaved edits are kept in the browser until the server has them, so a studio update or a
 * dropped tab never costs a creator their cut. */
const unsavedKey = (projectId: string) => `visiowave.editor-unsaved.${projectId}`;
type UnsavedCut = { timelineId: string; at: number; snapshot: Snapshot };

function keepUnsaved(projectId: string, timelineId: string, snapshot: Snapshot) {
  try {
    window.localStorage.setItem(unsavedKey(projectId), JSON.stringify({ timelineId, at: Date.now(), snapshot } satisfies UnsavedCut));
  } catch {
    // Full or blocked storage: the save retry below is still running.
  }
}

function dropUnsaved(projectId: string) {
  try { window.localStorage.removeItem(unsavedKey(projectId)); } catch { /* nothing kept */ }
}

function readUnsaved(projectId: string, timelineId: string): Snapshot | null {
  try {
    const raw = window.localStorage.getItem(unsavedKey(projectId));
    const kept = raw ? JSON.parse(raw) as UnsavedCut : null;
    // A week-old leftover is more likely to surprise than to help.
    if (!kept || kept.timelineId !== timelineId || Date.now() - kept.at > 7 * 86_400_000) return null;
    return Array.isArray(kept.snapshot?.clips) && Array.isArray(kept.snapshot?.tracks) ? kept.snapshot : null;
  } catch {
    return null;
  }
}

async function postJson(url: string, body: unknown) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { error: 'Could not reach VisioWave. Check your connection.' } };
  }
}

export function EditorView({ projectId, title }: { projectId: string; title?: string }) {
  const { load, addTrack, addClip, selectClip } = useTimelineStore();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [render, setRender] = useState<RenderState>(IDLE);
  const [reframes, setReframes] = useState<{ aspect: string; url: string }[]>([]);
  const [reframing, setReframing] = useState(false);
  const saved = useRef<Snapshot>({ clips: [], tracks: [], grade: 'natural', resolution: '1920x1080', fit: DEFAULT_FRAME_FIT });
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reloading = useRef(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pollId = useRef(0);
  const [takeStatus, setTakeStatus] = useState<Record<string, TakeStatus>>({});
  const [reviews, setReviews] = useState<OwnerShare[]>([]);
  const takePolls = useRef(new Set<string>());
  const [transcripts, setTranscripts] = useState<SourceTranscript[]>([]);
  const [transcriptsReady, setTranscriptsReady] = useState(true);

  const current = (): Snapshot => {
    const s = useTimelineStore.getState();
    return snapshotOf(s);
  };

  const flush = useCallback(() => {
    // Saves run one after another so an older write can never land after a newer one.
    queue.current = queue.current.then(async () => {
      const timeline = useTimelineStore.getState().timeline;
      const now = current();
      const diff = diffTimeline(saved.current, now);
      if (!timeline || isEmptyDiff(diff)) return;
      keepUnsaved(projectId, timeline.id, now);
      setSaving(true);
      try {
        const results = [];
        results.push(await upsertTimelineTracks(diff.trackInserts));
        results.push(await upsertTimelineClips(diff.clipInserts));
        results.push(...(await Promise.all([
          ...diff.clipUpdates.map((u) => updateTimelineClip(u.id, u.patch)),
          ...diff.trackUpdates.map((u) => updateTimelineTrack(u.id, u.patch)),
          ...diff.clipDeletes.map((id) => removeTimelineClip(id)),
        ])));
        results.push(...(await Promise.all(diff.trackDeletes.map((id) => removeTimelineTrack(id)))));
        const videoTrack = now.tracks.find((t) => t.track_type === 'video');
        const end = Math.max(0, ...now.clips.filter((c) => c.track_id === videoTrack?.id).map((c) => c.end_ms));
        results.push(await updateTimelineSettings(timeline.id, {
          color_grade_id: now.grade,
          duration_ms: end,
          ...(diff.format ?? {}),
        }));
        if (results.some((r) => 'error' in r && r.error)) throw new Error('save');
        saved.current = now;
        if (isEmptyDiff(diffTimeline(now, current()))) dropUnsaved(projectId);
        setSaveFailed(false);
      } catch (cause) {
        // The studio was updated mid-edit: reload onto the new version; the kept cut comes back.
        if (isStaleServerActionError(cause)) {
          reloading.current = true;
          if (recoverFromStaleServerAction(cause)) return;
          reloading.current = false;
        }
        // The next edit retries everything still different from the last good save.
        setSaveFailed(true);
      } finally {
        setSaving(false);
      }
    });
    return queue.current;
  }, [projectId]);

  // A failed save (dropped connection) quietly retries until it goes through.
  useEffect(() => {
    if (!saveFailed) return;
    const id = setTimeout(() => void flush(), 5000);
    return () => clearTimeout(id);
  }, [saveFailed, flush]);

  useEffect(() => {
    const unsubscribe = useTimelineStore.subscribe((state, prev) => {
      if (state.clips === prev.clips && state.tracks === prev.tracks && state.timeline === prev.timeline) return;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => void flush(), 600);
    });
    const beforeUnload = (e: BeforeUnloadEvent) => {
      if (!reloading.current && !isEmptyDiff(diffTimeline(saved.current, current()))) e.preventDefault();
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      unsubscribe();
      // A counter, not a DOM node: bumping the latest value is what ends any running poll.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      pollId.current++;
      window.removeEventListener('beforeunload', beforeUnload);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      void flush();
    };
  }, [flush]);

  /** Loads the timeline from the server. `recordAs` keeps the previous state as an undo step. */
  const loadTimeline = useCallback(async (recordAs?: string) => {
    const res = await getOrCreateTimeline(projectId);
    if (!res.timeline) {
      setError(('error' in res && res.error) || 'Could not open this project.');
      setLoading(false);
      return null;
    }
    const trackRes = await getTimelineTracks(res.timeline.id);
    if (!trackRes.tracks) {
      setError(trackRes.error || 'Could not load the timeline.');
      setLoading(false);
      return null;
    }
    const clipRes = await getTimelineClips(trackRes.tracks.map((t) => t.id));
    if (clipRes.error) setError(clipRes.error);
    const data = { timeline: res.timeline, tracks: trackRes.tracks, clips: clipRes.clips || [] };
    // The baseline is set first so loading is never mistaken for an edit that needs saving.
    saved.current = snapshotOf(data);
    load(data, recordAs);
    setLoading(false);
    return data.timeline;
  }, [projectId, load]);

  const pollRender = useCallback(async (jobId: string) => {
    // Only the newest poll runs; leaving the editor or starting another render ends older ones.
    const id = ++pollId.current;
    for (let attempt = 0; attempt < 400; attempt++) {
      await new Promise((r) => setTimeout(r, attempt < 5 ? 1500 : 3000));
      if (id !== pollId.current) return;
      try {
        const res = await fetch(`/api/timeline/render?job_id=${jobId}`, { cache: 'no-store' });
        const job = await res.json();
        if (!res.ok) {
          setRender({ ...IDLE, status: 'failed', error: job.error || 'Could not check on your video.' });
          return;
        }
        if (id !== pollId.current) return;
        setRender({ status: job.status, progress: job.progress, stage: job.stage, url: job.output_url, storageKey: job.storage_key, error: job.error_message });
        if (job.status === 'completed' || job.status === 'failed') return;
      } catch {
        // A dropped connection should not end the wait; the job keeps running on the server.
      }
    }
  }, []);

  /** Checks a shot's new take until it is placed or fails; one loop per shot. */
  const pollTake = useCallback(async (clipId: string) => {
    if (takePolls.current.has(clipId)) return;
    takePolls.current.add(clipId);
    try {
      for (let attempt = 0; attempt < 400; attempt++) {
        await new Promise((r) => setTimeout(r, attempt < 3 ? 4000 : 6000));
        let body: { status?: string; error?: string; message?: string } = {};
        try {
          const res = await fetch(`/api/timeline/regenerate?clip_id=${clipId}`, { cache: 'no-store' });
          body = await res.json().catch(() => ({}));
          if (res.status === 404) return setTakeStatus((t) => ({ ...t, [clipId]: { state: 'idle' } }));
          if (!res.ok) continue;
        } catch {
          continue; // A dropped connection doesn't end the wait; the take keeps going.
        }
        if (body.status === 'completed') {
          await flush();
          await loadTimeline(`take:${clipId}:${Date.now()}`);
          setTakeStatus((t) => ({ ...t, [clipId]: { state: 'idle' } }));
          setNotice('Your new take is in. The earlier one is kept under Takes.');
          return;
        }
        if (body.status === 'failed' || body.status === 'idle') {
          setTakeStatus((t) => ({ ...t, [clipId]: body.status === 'failed' ? { state: 'failed', message: body.error || 'The new take could not be made.' } : { state: 'idle' } }));
          return;
        }
        setTakeStatus((t) => ({ ...t, [clipId]: { state: 'working', message: body.message } }));
      }
    } finally {
      takePolls.current.delete(clipId);
    }
  }, [flush, loadTimeline]);

  useEffect(() => {
    (async () => {
      const timeline = await loadTimeline();
      if (!timeline) return;
      const unsaved = readUnsaved(projectId, timeline.id);
      if (unsaved && !isEmptyDiff(diffTimeline(saved.current, unsaved))) {
        // Put back edits that never reached the server; autosave then sends them.
        load({
          timeline: { ...timeline, color_grade_id: unsaved.grade, resolution: unsaved.resolution, frame_fit: unsaved.fit },
          tracks: unsaved.tracks,
          clips: unsaved.clips,
        }, `recovered:${Date.now()}`);
        setNotice('We kept your latest edits while the studio updated.');
      } else if (unsaved) {
        dropUnsaved(projectId);
      }
      void getTimelineTranscripts(timeline.id)
        .then(({ transcripts: list, ready }) => { setTranscripts(list); setTranscriptsReady(ready); })
        .catch(() => {});
      // Shots regenerated in Create since they were brought in are flagged, never swapped.
      void getStoryboardUpdates(timeline.id)
        .then(({ updates }) => useTimelineStore.getState().setStoryboardUpdates(Object.fromEntries(updates.map((u) => [u.clip_id, { url: u.url, duration_ms: u.duration_ms }]))))
        .catch(() => {});
      // Takes still being made when the editor was last closed carry on here.
      for (const c of useTimelineStore.getState().clips) {
        if ((c.metadata as { pending_take?: unknown } | null)?.pending_take) {
          setTakeStatus((t) => ({ ...t, [c.id]: { state: 'working' } }));
          void pollTake(c.id);
        }
      }
      const { job } = await getLatestRenderJob(timeline.id);
      if (!job) return;
      setRender({ status: job.status, progress: job.progress, stage: job.stage, url: job.output_url, storageKey: job.storage_key, error: job.error_message });
      if (job.status === 'queued' || job.status === 'rendering') void pollRender(job.id);
    })();
  }, [projectId, load, loadTimeline, pollRender, pollTake]);

  // Notes from reviewers arrive while the creator works.
  const refreshReviews = useCallback(async () => {
    const id = useTimelineStore.getState().timeline?.id;
    if (!id) return;
    try {
      const { shares } = await listReviewLinks(id);
      setReviews(shares);
    } catch {
      // Feedback is a nice-to-have here; editing carries on.
    }
  }, []);

  useEffect(() => {
    if (loading) return;
    void refreshReviews();
    const id = setInterval(() => void refreshReviews(), 30000);
    return () => clearInterval(id);
  }, [loading, refreshReviews]);

  const onShareForReview = async (): Promise<string | null> => {
    const id = timelineId();
    if (!id) return 'Open a project first.';
    const res = await createReviewLink(id);
    if ('error' in res) return res.error;
    await refreshReviews();
    return null;
  };

  const onResolveNote = async (noteId: string, resolved: boolean) => {
    setReviews((all) => all.map((r) => ({ ...r, notes: r.notes.map((n) => (n.id === noteId ? { ...n, resolved } : n)) })));
    const res = await setReviewNoteResolved(noteId, resolved);
    if ('error' in res) {
      setError(res.error ?? 'Could not update the note.');
      void refreshReviews();
    }
  };

  const onTurnOffLink = async (shareId: string) => {
    const res = await turnOffReviewLink(shareId);
    if ('error' in res) return setError(res.error ?? 'Could not turn the link off.');
    setReviews((all) => all.filter((r) => r.id !== shareId));
    setNotice('Link turned off. Anyone who has it now sees that it was turned off.');
  };

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 4500);
    return () => clearTimeout(id);
  }, [notice]);

  const timelineId = () => useTimelineStore.getState().timeline?.id;

  const onImport = async () => {
    setImporting(true);
    await flush();
    const res = await importStoryboardToTimeline(projectId);
    setImporting(false);
    if ('error' in res && res.error) {
      setError(res.error);
      return;
    }
    const count = 'clip_count' in res ? res.clip_count : 0;
    setNotice(count ? `Added ${count} shot${count === 1 ? '' : 's'} from your storyboard.` : 'Every storyboard shot is already here.');
    await loadTimeline(count ? `import:${Date.now()}` : undefined);
  };

  /** A thrown error (dropped connection, or the studio updated mid-session) as a reply the AI panel can show. */
  const agentFailure = (cause: unknown): AgentReply => {
    if (isStaleServerActionError(cause)) {
      reloading.current = true;
      if (recoverFromStaleServerAction(cause)) return { ok: false, error: 'VisioWave was just updated. Reloading the editor…' };
      reloading.current = false;
      return { ok: false, error: 'VisioWave was just updated. Reload the page, then try again.' };
    }
    return { ok: false, error: 'The AI edit didn’t finish. Check your connection and try again.' };
  };

  const onAgent = async (instruction: string): Promise<AgentReply> => {
    try {
      await flush();
      const { ok, data } = await postJson('/api/timeline/agent', { timeline_id: timelineId(), instruction });
      if (!ok) return { ok: false, error: data.error || 'Something went wrong.' };
      if (data.applied > 0) await loadTimeline(`agent:${Date.now()}`);
      return {
        ok: true,
        summary: data.summary,
        applied: data.applied,
        rejected: data.rejected || [],
        changes: data.changes || [],
        revisionId: data.revision_id ?? null,
        newShots: data.new_shots || [],
      };
    } catch (cause) {
      return agentFailure(cause);
    }
  };

  const onRender = async () => {
    await flush();
    setReframes([]);
    setRender({ ...IDLE, status: 'queued', stage: 'Getting ready' });
    const { ok, data } = await postJson('/api/timeline/render', { timeline_id: timelineId() });
    if (!ok) {
      setRender({ ...IDLE, status: 'failed', error: data.error || 'Could not start your video.' });
      return;
    }
    void pollRender(data.job_id);
  };

  const onReframe = async () => {
    if (!render.storageKey) return;
    setReframing(true);
    const { ok, data } = await postJson('/api/timeline/reframe', { timeline_id: timelineId(), storage_key: render.storageKey, aspects: ['9:16', '1:1'] });
    setReframing(false);
    if (!ok) return setError(data.error || 'Could not make the phone versions.');
    setReframes(data.outputs || []);
    if (!data.tracked) setNotice('Made centred versions. Following the subject was unavailable this time.');
  };

  /** Finished clips from the creator's other films and storyboards, added to the end. */
  const onAddLibraryClips = async (urls: string[]): Promise<boolean> => {
    setImporting(true);
    try {
      await flush();
      const res = await addLibraryClips(projectId, urls);
      if ('error' in res && res.error) { setError(res.error); return false; }
      setNotice(`Added ${urls.length} clip${urls.length === 1 ? '' : 's'}.`);
      await loadTimeline(`library:${Date.now()}`);
      return true;
    } finally {
      setImporting(false);
    }
  };

  /** Videos from the creator's own phone or computer go to the end of the edit, in the order picked. */
  const onUploadVideos = async (files: File[]): Promise<string | null> => {
    const chosen = files.filter((f) => VIDEO_EXTENSIONS.includes(f.name.split('.').pop()?.toLowerCase() || ''));
    if (!chosen.length) return 'Choose MP4, MOV or WebM videos.';
    const tooBig = chosen.find((f) => f.size > MAX_UPLOAD_BYTES);
    if (tooBig) return `${tooBig.name} is ${Math.round(tooBig.size / 1024 / 1024)} MB. Each video must be under ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`;
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return 'Please sign in again.';
    setImporting(true);
    try {
      const uploads: { path: string; name: string; durationMs: number }[] = [];
      for (const [index, file] of chosen.entries()) {
        setNotice(chosen.length > 1 ? `Uploading video ${index + 1} of ${chosen.length}…` : 'Uploading your video…');
        const ext = file.name.split('.').pop()!.toLowerCase();
        const path = `${user.id}/edits/${crypto.randomUUID()}.${ext}`;
        const [durationMs, { error: uploadError }] = await Promise.all([
          videoDurationMs(file),
          supabase.storage.from('elements').upload(path, file, { contentType: file.type || `video/${ext === 'mov' ? 'quicktime' : ext}`, upsert: false }),
        ]);
        if (uploadError) return `${file.name} did not finish uploading. Check your connection and try again.`;
        uploads.push({ path, name: file.name, durationMs });
      }
      await flush();
      const res = await addUploadedClips(projectId, uploads);
      if ('error' in res && res.error) return res.error;
      setNotice(`Added ${uploads.length} video${uploads.length === 1 ? '' : 's'} from your device.`);
      await loadTimeline(`upload:${Date.now()}`);
      return null;
    } finally {
      setImporting(false);
    }
  };

  const onUploadMusic = async (file: File): Promise<string | null> => {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!MUSIC_EXTENSIONS.includes(ext)) return 'Choose an MP3, M4A, WAV or OGG file.';
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return 'Please sign in again.';
    const path = `${user.id}/music/${crypto.randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from('elements').upload(path, file, { contentType: file.type || undefined, upsert: false });
    if (uploadError) return 'The upload did not finish. Try again.';
    await flush();
    const { ok, data } = await postJson('/api/timeline/music', { timeline_id: timelineId(), storage_path: path, name: file.name.replace(/\.[^.]+$/, '').slice(0, 120) });
    if (!ok) return data.error || 'Could not add that song.';
    await loadTimeline(`music:${Date.now()}`);
    setNotice(data.bpm ? `Found the beat: ${Math.round(data.bpm)} beats per minute.` : 'Song added. We could not find a steady beat in it.');
    return null;
  };

  /** The text row, made on first use. Null (with the error shown) when it can't be made. */
  const ensureCaptionTrack = async (): Promise<TimelineTrack | null> => {
    const s = useTimelineStore.getState();
    if (!s.timeline) return null;
    const existing = s.tracks.find((t) => t.track_type === 'caption');
    if (existing) return existing;
    const res = await addTimelineTrack(s.timeline.id, 'Text', 'caption');
    if (!res.track) {
      setError(res.error || 'Could not add text.');
      return null;
    }
    saved.current = { ...saved.current, tracks: [...saved.current.tracks, res.track] };
    addTrack(res.track);
    return res.track;
  };

  /** Puts text on screen; `at` is in finished-video time. Returns false when the text row can't be made. */
  const addText = async (at: number | null, text: string, style: string, select: boolean) => {
    const s = useTimelineStore.getState();
    if (!s.timeline) return false;
    const track = await ensureCaptionTrack();
    if (!track) return false;
    const videoTrack = s.tracks.find((t) => t.track_type === 'video');
    let start = at ?? Math.round(timelineToOutputMs(s.clips.filter((c) => c.track_id === videoTrack?.id), s.playhead_ms));
    // Start after any text already on screen so two captions never stack.
    const existing = useTimelineStore.getState().clips.filter((c) => c.track_id === track!.id).sort((a, b) => a.start_ms - b.start_ms);
    for (const c of existing) if (c.start_ms <= start && c.end_ms > start) start = c.end_ms;
    const clip: TimelineClip = {
      id: crypto.randomUUID(),
      track_id: track.id,
      take_id: null,
      asset_url: null,
      clip_type: 'caption',
      start_ms: start,
      end_ms: start + 2500,
      trim_start_ms: 0,
      trim_end_ms: null,
      volume: 1,
      opacity: 1,
      transition_in: null,
      transition_in_ms: 0,
      transition_out: null,
      transition_out_ms: 0,
      color_grade_id: null,
      metadata: { text, style, source: 'manual' },
      order_index: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    addClip(clip);
    if (select) selectClip(clip.id);
    return true;
  };

  const onAddText = async () => {
    await addText(null, 'Your text here', 'standard', true);
  };

  /** One tap to a first cut: bring in the storyboard if needed, title it only if asked, then let the AI edit it in the chosen style. */
  const onAutoEdit = async (style: AutoEditStyle, options: { title: boolean }): Promise<AgentReply> => {
    const shotsNow = () => {
      const s = useTimelineStore.getState();
      const video = s.tracks.find((t) => t.track_type === 'video');
      return s.clips.filter((c) => c.track_id === video?.id);
    };
    try {
      if (shotsNow().length === 0) {
        await flush();
        const res = await importStoryboardToTimeline(projectId);
        if ('error' in res && res.error) return { ok: false, error: res.error };
        await loadTimeline(`import:${Date.now()}`);
        if (shotsNow().length === 0) return { ok: false, error: 'Your storyboard has no finished shots yet.' };
      }
      const s = useTimelineStore.getState();
      const name = openingTitle(title);
      const hasText = s.clips.some((c) => s.tracks.find((t) => t.id === c.track_id)?.track_type === 'caption');
      if (options.title && name && !hasText) await addText(0, name, 'bold_center', false);
      const music = s.clips.find((c) => s.tracks.find((t) => t.id === c.track_id && t.track_type === 'audio' && !t.muted));
      const beats = (music?.metadata as { beats?: unknown[] } | undefined)?.beats;
      return await onAgent(autoEditInstruction(style, Array.isArray(beats) && beats.length >= 2));
    } catch (cause) {
      return agentFailure(cause);
    }
  };

  const onRegenerate = async (clipId: string, options: { durationSec?: number; note?: string; lighting?: string; model?: KieVideoModelFamilyId }) => {
    await flush();
    setTakeStatus((t) => ({ ...t, [clipId]: { state: 'working', message: 'Sending to the studio…' } }));
    const { ok, data } = await postJson('/api/timeline/regenerate', { clip_id: clipId, duration_sec: options.durationSec, note: options.note || undefined, lighting: options.lighting || undefined, model: options.model });
    if (!ok) {
      setTakeStatus((t) => ({ ...t, [clipId]: { state: 'failed', message: data.error || 'Could not start a new take.' } }));
      return;
    }
    if (data.status === 'completed') {
      await loadTimeline(`take:${clipId}:${Date.now()}`);
      setTakeStatus((t) => ({ ...t, [clipId]: { state: 'idle' } }));
      return;
    }
    void pollTake(clipId);
  };

  const onListVersions = async () => {
    const id = timelineId();
    return id ? (await listTimelineRevisions(id)).revisions : [];
  };

  /** Puts a saved version back; the current cut is saved as a version first. */
  const onRestoreVersion = async (revisionId: string): Promise<boolean> => {
    await flush();
    const res = await restoreTimelineRevision(revisionId);
    if ('error' in res) {
      setError(res.error);
      return false;
    }
    await loadTimeline(`restore:${Date.now()}`);
    setNotice('Restored that version. Your previous cut was saved under Versions.');
    return true;
  };

  const onAutoCaptions = async (): Promise<string | null> => {
    // Captions are made from the edit as it is now; no export is needed first.
    await flush();
    const { ok, data } = await postJson('/api/timeline/captions', { timeline_id: timelineId() });
    if (!ok) return data.error || 'Could not create captions.';
    await loadTimeline(`captions:${Date.now()}`);
    return null;
  };

  /** Transcribes every source not yet done, a few per request, until none are left. */
  const onTranscribe = async (redo: boolean): Promise<string | null> => {
    await flush();
    let since: string | undefined;
    for (let round = 0; round < 20; round++) {
      const body = round === 0 ? { timeline_id: timelineId(), redo } : { timeline_id: timelineId(), ...(since ? { redo_since: since } : {}) };
      const { ok, data } = await postJson('/api/timeline/transcript', body);
      if (!ok) return data.error || 'Could not transcribe the edit.';
      setTranscripts(data.transcripts || []);
      if (data.failed) return `${data.failed} shot${data.failed === 1 ? '' : 's'} could not be transcribed. Try again in a moment.`;
      if (!data.remaining) return null;
      since = data.redo_since ?? undefined;
    }
    return 'This edit has a lot of shots; tap Transcribe again for the rest.';
  };

  const onCorrectWord = async (sourceKey: string, wordId: string, text: string): Promise<string | null> => {
    const id = timelineId();
    if (!id) return 'Open a project first.';
    const res = await correctTranscriptWord(id, sourceKey, wordId, text);
    if ('error' in res) return res.error;
    setTranscripts((all) => all.map((t) => (t.source_key === sourceKey ? { ...t, words: res.words } : t)));
    return null;
  };

  /** Automatic captions rebuilt from the transcript as the edit plays now. Typed titles stay. */
  const onCaptionsFromTranscript = async (): Promise<string | null> => {
    const s = useTimelineStore.getState();
    const video = s.tracks.find((t) => t.track_type === 'video');
    if (!video) return 'Add shots first.';
    const segments = transcriptCaptions(s.clips.filter((c) => c.track_id === video.id), transcripts, video.muted);
    if (!segments.length) return 'There are no spoken words in the edit to caption.';
    const track = await ensureCaptionTrack();
    if (!track) return 'Could not add captions.';
    if (track.locked) return 'The text track is locked. Unlock it to update captions.';
    const now = useTimelineStore.getState();
    const auto = now.clips.filter((c) => c.track_id === track.id && (c.metadata as { source?: unknown } | null)?.source === 'auto');
    const styles = new Set(auto.map((c) => (c.metadata as { style?: unknown }).style));
    const kept = styles.size === 1 ? [...styles][0] : undefined;
    const style = isCaptionStyle(kept) ? kept : 'standard';
    const stamp = new Date().toISOString();
    const made: TimelineClip[] = segments.slice(0, 500).map((seg) => ({
      id: crypto.randomUUID(), track_id: track.id, take_id: null, asset_url: null, clip_type: 'caption',
      start_ms: Math.round(seg.start_sec * 1000), end_ms: Math.round(seg.end_sec * 1000), trim_start_ms: 0, trim_end_ms: null,
      volume: 1, opacity: 1, transition_in: null, transition_in_ms: 0, transition_out: null, transition_out_ms: 0, color_grade_id: null,
      metadata: { text: seg.text, style, words: seg.words, source: 'auto' }, order_index: 0, created_at: stamp, updated_at: stamp,
    }));
    const drop = new Set(auto.map((c) => c.id));
    now.commitClips([...now.clips.filter((c) => !drop.has(c.id)), ...made], `transcript-captions:${Date.now()}`);
    return null;
  };

  if (loading) {
    return (
      <div className="grid h-[60vh] place-items-center">
        <Loader2 className="size-6 animate-spin text-gold-300/70" />
      </div>
    );
  }

  return (
    <EditorWorkspace
      backHref="/dashboard/edit"
      title={title}
      saving={saving}
      saveFailed={saveFailed}
      error={error}
      notice={notice}
      onDismissError={() => setError(null)}
      render={render}
      reframes={reframes}
      reframing={reframing}
      importing={importing}
      onImport={onImport}
      onRender={onRender}
      onReframe={onReframe}
      onAgent={onAgent}
      onUploadMusic={onUploadMusic}
      onUploadVideos={onUploadVideos}
      onAddLibraryClips={onAddLibraryClips}
      projectId={projectId}
      onAddText={onAddText}
      onAutoCaptions={onAutoCaptions}
      transcript={{ transcripts, ready: transcriptsReady, onTranscribe, onCorrect: onCorrectWord, onCaptions: onCaptionsFromTranscript }}
      onRegenerate={onRegenerate}
      onAutoEdit={onAutoEdit}
      onListVersions={onListVersions}
      onRestoreVersion={onRestoreVersion}
      reviews={reviews}
      onShareForReview={onShareForReview}
      onResolveNote={onResolveNote}
      onTurnOffLink={onTurnOffLink}
      takeStatus={takeStatus}
    />
  );
}

const VIDEO_EXTENSIONS = ['mp4', 'mov', 'webm', 'm4v'];
/** Supabase's default per-file limit; larger files fail mid-upload, so stop them up front. */
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Reads a video's length in the browser; 5 s when the browser cannot tell (some MOV files). */
function videoDurationMs(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    const done = (ms: number) => { URL.revokeObjectURL(url); resolve(ms); };
    const timer = setTimeout(() => done(5000), 8000);
    video.preload = 'metadata';
    video.onloadedmetadata = () => { clearTimeout(timer); done(Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration * 1000) : 5000); };
    video.onerror = () => { clearTimeout(timer); done(5000); };
    video.src = url;
  });
}
