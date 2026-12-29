import type { SupabaseClient } from '@supabase/supabase-js';
import { FfmpegFailedError, FfmpegTimeoutError, runFfmpeg } from '@/core/services/ffmpeg-run';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import type { TimelineClip, TimelineTrack, TransitionType } from '@/core/types/timeline';
import {cueSchema,validCue,cueSamples} from './anime/direction';
import { buildXfadeFilter, TRANSITION_REGISTRY, type ClipTransitionPair } from '@/core/services/transitions';
import { getGradeById, buildColorGradeFilter } from '@/core/services/color-grading';
import {
  buildMusicMixArgs,
  buildNormalizeArgs,
  effectiveDurationSec,
  clipFrames,
  FINAL_VIDEO,
  parseResolution,
  renderFps,
  type MusicCue,
} from '@/core/services/timeline-render';
import { buildCaptionBurnInArgs, isCaptionStyle, segmentsToAss, type CaptionWord } from '@/core/services/captions';
import { probeMedia } from '@/core/services/media-probe';
import { fetchPublicBytes } from '@/core/utils/security/safe-fetch';
import { clipSpeed } from '@/core/services/timeline-ops';
import { DEFAULT_FRAME_FIT, isFrameFit } from '@/core/services/video-format';
import { buildLockedAudioMixArgs, remapCues } from '@/core/services/long-form-audio';
import { AUDIO_BUCKET, MAX_AUDIO_BYTES, sha256Hex, videoClipFingerprint, type LockedAudioSnapshot } from '@/core/services/long-form-audio-store';

const MAX_CLIPS = 60;
const MAX_CLIP_BYTES = 300 * 1024 * 1024;
const MAX_MUSIC_BYTES = 50 * 1024 * 1024;
export const CAPTION_FONTS_DIR = resolve(process.cwd(), 'assets/fonts');

/** A message safe to show the creator; anything else is reported generically. */
export class RenderError extends Error {}

export const RENDER_TOO_LONG_MESSAGE =
  "This export needs more than the 5 minutes a render can run, so it was stopped. Export a shorter edit, or fewer clips at a time, then try again.";

export interface RenderContext {
  supabase: SupabaseClient;
  userId: string;
  timelineId: string;
  ffmpeg: string;
  onProgress: (progress: number, stage: string) => Promise<void>;
  /** Downloads clip footage; defaults to the public-HTTPS-only fetcher. */
  fetchClip?: (url: string) => Promise<Buffer>;
  /** Long Form locked audio, planned and checked when the export was requested. */
  lockedAudio?: LockedAudioSnapshot;
  /** Absolute time (ms) the render must finish by, before the platform stops it. */
  deadline?: number;
  /** Renders only these shots, silent, with their captions: one piece of a longer video. */
  part?: { from: number; to: number };
  /** Has one part rendered elsewhere at the same time and gives back its storage path. Long videos need it. */
  renderPart?: (part: { from: number; to: number }) => Promise<string>;
}

/** Longer than this, a video is rendered in pieces: one server can't encode it within its five minutes. */
const PARTS_FROM_MS = 45_000;
const PART_MS = 20_000;

/**
 * Splits a long edit into runs of whole shots of about 20 s, or null when it has to be made in one go: short
 * edits, any transition (it overlaps two shots), or shots with their own sound.
 */
export function planParts(clips: Pick<TimelineClip, 'start_ms' | 'end_ms' | 'transition_out'>[], silent: boolean): { from: number; to: number }[] | null {
  const total = clips.reduce((sum, c) => sum + c.end_ms - c.start_ms, 0);
  if (!silent || total <= PARTS_FROM_MS || clips.some((c) => c.transition_out && c.transition_out !== 'cut')) return null;
  const size = total / Math.ceil(total / PART_MS);
  const parts: { from: number; to: number }[] = [];
  let from = 0, run = 0;
  clips.forEach((c, i) => {
    const next = c.end_ms - c.start_ms;
    // Ends the piece where it is closest to the size aimed for.
    if (i > from && run + next / 2 > size) { parts.push({ from, to: i }); from = i; run = 0; }
    run += next;
  });
  parts.push({ from, to: clips.length });
  return parts.length > 1 ? parts : null;
}

/** A transition set on the last shot means "end the film this way": a fade out. */
function endingFade(clip: TimelineClip): { sec: number; color: 'black' | 'white' } | undefined {
  const t = clip.transition_out;
  if (!t || t === 'cut' || !TRANSITION_REGISTRY[t as TransitionType]) return undefined;
  const sec = (clip.transition_out_ms || TRANSITION_REGISTRY[t as TransitionType].default_duration_ms) / 1000;
  return { sec: Math.max(0.2, Math.min(3, sec)), color: t === 'fade_white' ? 'white' : 'black' };
}

/** Storage paths for uploads must sit in the user's own folder. */
export function ownStoragePath(path: unknown, userId: string): string | null {
  if (typeof path !== 'string' || !path.startsWith(`${userId}/`) || path.includes('..') || path.length > 400) return null;
  return path;
}

export async function renderTimeline(ctx: RenderContext): Promise<{ url: string; storageKey: string; clips: number }> {
  const { supabase, ffmpeg } = ctx;
  /** One ffmpeg step: stopped at the deadline, progress spread over [from, to], a plain message if it fails. */
  const ff = async (args: string[], failure: string, progress?: { from: number; to: number; stage: string; expectedSec: number }) => {
    try {
      await runFfmpeg(ffmpeg, args, {
        deadline: ctx.deadline,
        expectedSec: progress?.expectedSec,
        onProgress: progress ? (fraction) => ctx.onProgress(Math.round(progress.from + (progress.to - progress.from) * fraction), progress.stage) : undefined,
      });
    } catch (error) {
      if (error instanceof FfmpegTimeoutError) throw new RenderError(RENDER_TOO_LONG_MESSAGE);
      if (error instanceof FfmpegFailedError) {
        console.error('Render step failed', { timelineId: ctx.timelineId, failure, stderr: error.stderrTail });
        throw new RenderError(failure);
      }
      throw error;
    }
  };
  const { data: timeline } = await supabase
    .from('timeline_projects')
    .select('*')
    .eq('id', ctx.timelineId)
    .maybeSingle();
  if (!timeline) throw new RenderError('Timeline not found.');

  const { data: trackRows } = await supabase
    .from('timeline_tracks')
    .select('*')
    .eq('timeline_id', ctx.timelineId)
    .order('order_index');
  const tracks = (trackRows || []) as TimelineTrack[];
  const videoTrack = tracks.find((t) => t.track_type === 'video');
  if (!videoTrack) throw new RenderError('This timeline has no video track.');

  const { data: clipRows } = await supabase
    .from('timeline_clips')
    .select('*')
    .in('track_id', tracks.map((t) => t.id))
    .order('start_ms');
  const allClips = (clipRows || []) as TimelineClip[];
  let clips = allClips.filter((c) => c.track_id === videoTrack.id);
  if (clips.length === 0) throw new RenderError('Add clips to the timeline before rendering.');
  if (clips.length > MAX_CLIPS) throw new RenderError(`Renders are limited to ${MAX_CLIPS} clips.`);
  const locked = ctx.lockedAudio;
  // Locked audio was placed against these exact clip positions; an edit made since would misplace it.
  if (locked && locked.cues.length && videoClipFingerprint(clips) !== locked.clipFingerprint) {
    throw new RenderError('The edit changed after this export started. Export again so locked audio lines up.');
  }
  const mutedClips = new Set(locked?.mutedClipIds ?? []);
  const parts = ctx.part || !ctx.renderPart || locked?.cues.length ? null : planParts(clips, videoTrack.muted);
  if (ctx.part) clips = clips.slice(ctx.part.from, ctx.part.to);
  if (!clips.length) throw new RenderError('That part of the video is missing. Export again.');
  /** Where this render begins in the edit: 0 unless it is a later part. */
  const offsetSec = ctx.part ? clips[0].start_ms / 1000 : 0;

  const tmpDir = await mkdtemp(join(tmpdir(), 'timeline-render-'));
  /** Every piece made at the same time, then joined without encoding anything again. */
  const joinParts = async (list: { from: number; to: number }[], output: string) => {
    let done = 0;
    await ctx.onProgress(5, `Rendering ${list.length} parts`);
    const made: string[] = [];
    // The job is only believed to be alive while it reports, and a part can take a minute or two.
    const beat = setInterval(() => void ctx.onProgress(5 + Math.round((done / list.length) * 60), `Rendering ${list.length} parts`).catch(() => {}), 20_000);
    try {
      // All of them end before any failure is reported, so no part is left behind in storage.
      const ended = await Promise.allSettled(list.map(async (part, i) => {
        const key = await ctx.renderPart!(part);
        made.push(key);
        const { data } = await supabase.storage.from('renders').download(key);
        if (!data) throw new RenderError('One part of the video went missing. Export again.');
        const file = join(tmpDir, `part-${i}.mp4`);
        await writeFile(file, Buffer.from(await data.arrayBuffer()));
        await ctx.onProgress(5 + Math.round((++done / list.length) * 60), `Rendering ${list.length} parts`);
        return file;
      }));
      const files = ended.map((e) => { if (e.status === 'rejected') throw e.reason; return e.value; });
      const listFile = join(tmpDir, 'parts.txt');
      await writeFile(listFile, files.map((f) => `file '${f}'`).join('\n'));
      await ctx.onProgress(70, 'Joining shots');
      await ff(['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-map', '0:v:0', '-c', 'copy', output], 'Joining the video failed. Export again.');
      await Promise.all(files.map((f) => rm(f, { force: true })));
    } finally {
      clearInterval(beat);
      if (made.length) await supabase.storage.from('renders').remove(made).then(() => {}, () => {});
    }
  };
  try {
    const [width, height] = parseResolution(timeline.resolution);
    const fps = renderFps(timeline.fps);
    const fit = isFrameFit(timeline.frame_fit) ? timeline.frame_fit : DEFAULT_FRAME_FIT;
    const normalized: string[] = [];
    const durations: number[] = [];
    if (parts) await joinParts(parts, join(tmpDir, 'picture.mp4'));

    for (let i = 0; i < clips.length && !parts; i++) {
      const stage = `Preparing clip ${i + 1} of ${clips.length}`;
      const span = { from: 5 + (i / clips.length) * 55, to: 5 + ((i + 1) / clips.length) * 55 };
      await ctx.onProgress(Math.round(span.from), stage);
      if (ctx.deadline !== undefined && Date.now() >= ctx.deadline) throw new RenderError(RENDER_TOO_LONG_MESSAGE);
      const clip = clips[i];
      let url = clip.asset_url;
      if (!url && clip.take_id) {
        const { data: take } = await supabase.from('shot_generations').select('output_url').eq('id', clip.take_id).maybeSingle();
        url = take?.output_url ?? null;
      }
      if (!url) throw new RenderError(`Clip ${i + 1} has no footage.`);

      const sourcePath = join(tmpDir, `clip-${i}`);
      const downloadMs = Math.max(1000, Math.min(60_000, (ctx.deadline ?? Infinity) - Date.now()));
      const fetchClip = ctx.fetchClip ?? ((u: string) => fetchPublicBytes(u, MAX_CLIP_BYTES, AbortSignal.timeout(downloadMs)));
      try {
        await writeFile(sourcePath, await fetchClip(url));
      } catch (error) {
        if (error instanceof RenderError) throw error;
        const reason = error instanceof Error && /too large/i.test(error.message) ? 'it is over 300 MB' : error instanceof Error && /abort|timeout/i.test(`${error.name} ${error.message}`) ? 'the download took too long' : "the file couldn't be reached";
        throw new RenderError(`Clip ${i + 1}'s footage couldn't be downloaded (${reason}). Replace the clip or try again.`);
      }
      const info = await probeMedia(ffmpeg, sourcePath).catch(() => { throw new RenderError(`Clip ${i + 1} couldn't be read. Check it plays, or replace it.`); });
      if (!info.hasVideo) throw new RenderError(`Clip ${i + 1} is not a playable video.`);
      const trimStartSec = Math.max(0, clip.trim_start_ms) / 1000;
      // Footage plays at the clip's speed: a 2 s clip at 0.5× uses 1 s of footage.
      const speed = clipSpeed(clip);
      const footageLeftSec = (info.durationSec - trimStartSec) / speed;
      const usableSec = effectiveDurationSec((clip.end_ms - clip.start_ms) / 1000, footageLeftSec + trimStartSec, trimStartSec);
      if (usableSec <= 0) throw new RenderError(`Clip ${i + 1} has no usable footage after its trim point.`);
      const durationSec = clipFrames(clip.start_ms, clip.start_ms + usableSec * 1000, footageLeftSec, fps) / fps;

      const grade = getGradeById(clip.color_grade_id || timeline.color_grade_id || 'natural');
      const outPath = join(tmpDir, `norm-${i}.mov`);
      const rawCue=cueSchema.safeParse((clip.metadata as Record<string,unknown>|null)?.animeCue);
      const frameCount=Math.round(durationSec*fps);
      const animeCue=rawCue.success&&fps===24&&validCue(rawCue.data,frameCount)?rawCue.data:undefined;
      let cueFile:string|undefined;
      if(animeCue&&animeCue.sound!=='silence'&&animeCue.sound!=='none'&&!mutedClips.has(clip.id)){
        cueFile=join(tmpDir,'cue-'+i+'.pcm');
        const pcm=cueSamples(animeCue,Math.min(frameCount,120));
        await writeFile(cueFile,Buffer.from(pcm.buffer));
      }
      await ff(buildNormalizeArgs({
        animeCue,cueFile,
        input: sourcePath,
        output: outPath,
        trimStartSec,
        durationSec,
        width,
        height,
        fps,
        colorFilter: grade ? buildColorGradeFilter(grade) : '',
        hasAudio: info.hasAudio,
        // Approved dialogue replaces this shot's generated voice; the clip's own file is untouched.
        volume: mutedClips.has(clip.id) ? 0 : clip.volume,
        fit,
        speed,
        fadeOut: i === clips.length - 1 ? endingFade(clip) : undefined,
        // A one-clip export is never re-encoded, so it gets the final settings straight away.
        final: clips.length === 1,
      }), `Clip ${i + 1} couldn't be prepared. Check it plays, or replace it, then export again.`, { ...span, stage, expectedSec: durationSec });
      normalized.push(outPath);
      durations.push(durationSec);
    }

    if (!parts) await ctx.onProgress(62, 'Joining shots');
    let current = join(tmpDir, 'picture.mp4');
    // Where each clip really starts in the output (transitions overlap clips), for placing locked audio.
    let outStartsSec: number[] = [0];
    if (parts) {
      // Already joined, already captioned.
    } else if (normalized.length === 1) {
      await ff(['-y', '-i', normalized[0], '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', current], 'Saving the shot failed. Try again.');
    } else {
      const pairs: ClipTransitionPair[] = [];
      for (let i = 0; i < clips.length - 1; i++) {
        const transition = (clips[i].transition_out || 'cut') as TransitionType;
        pairs.push({
          clip_a_path: normalized[i],
          clip_b_path: normalized[i + 1],
          clip_a_duration_sec: durations[i],
          clip_b_duration_sec: durations[i + 1],
          transition,
          duration_ms: clips[i].transition_out_ms || TRANSITION_REGISTRY[transition]?.default_duration_ms || 0,
        });
      }
      const { inputArgs, filterComplex, maps, startsSec } = buildXfadeFilter(pairs, { fps });
      outStartsSec = startsSec;
      const joinedSec = durations.reduce((sum, d) => sum + d, 0) - pairs.reduce((sum, p) => sum + (p.transition === 'cut' ? 0 : p.duration_ms / 1000), 0);
      await ff([
        '-y', ...inputArgs, '-filter_complex', filterComplex, ...maps,
        ...FINAL_VIDEO,
        '-c:a', 'aac', '-b:a', '192k', current,
      ], "Joining the shots failed. Try again, or change a transition.", { from: 62, to: 74, stage: 'Joining shots', expectedSec: Math.max(1, joinedSec) });
    }
    const totalSec = (await probeMedia(ffmpeg, current)).durationSec;

    const musicTracks = new Set(tracks.filter((t) => t.track_type === 'audio' && !t.muted).map((t) => t.id));
    const musicClips = ctx.part ? [] : allClips.filter((c) => musicTracks.has(c.track_id) && c.start_ms / 1000 < totalSec);
    if (musicClips.length || videoTrack.muted) {
      await ctx.onProgress(75, 'Mixing music');
      const cues: MusicCue[] = [];
      for (let i = 0; i < musicClips.length; i++) {
        const clip = musicClips[i];
        const meta = (clip.metadata || {}) as Record<string, unknown>;
        const path = ownStoragePath(meta.storage_path, ctx.userId);
        if (!path) continue;
        const { data: file } = await supabase.storage.from('elements').download(path);
        if (!file || file.size > MAX_MUSIC_BYTES) throw new RenderError('A music file could not be loaded.');
        const local = join(tmpDir, `music-${i}`);
        await writeFile(local, Buffer.from(await file.arrayBuffer()));
        cues.push({
          path: local,
          startSec: clip.start_ms / 1000,
          trimSec: clip.trim_start_ms / 1000,
          durationSec: (clip.end_ms - clip.start_ms) / 1000,
          volume: clip.volume,
          fadeInSec: Number(meta.fade_in_sec ?? 0.5),
          fadeOutSec: Number(meta.fade_out_sec ?? 1.5),
          lead: meta.lead === true,
        });
      }
      const mixed = join(tmpDir, 'mixed.mp4');
      if (cues.length) {
        await ff(buildMusicMixArgs({ video: current, output: mixed, totalSec, keepVideoAudio: !videoTrack.muted, music: cues }), 'Mixing the music failed. Check the music file, or remove it, then export again.', { from: 75, to: 79, stage: 'Mixing music', expectedSec: totalSec });
        current = mixed;
      } else if (videoTrack.muted) {
        await ff(['-y', '-i', current, '-c:v', 'copy', '-an', mixed], 'Muting the video failed. Try again.');
        current = mixed;
      }
    }

    if (locked?.cues.length) {
      await ctx.onProgress(80, 'Adding locked audio');
      const placed = remapCues(locked.cues, clips.map((c, i) => ({ startMs: c.start_ms, endMs: c.end_ms, outStartMs: Math.round((outStartsSec[i] ?? 0) * 1000), outDurationMs: Math.round(durations[i] * 1000) })));
      const prepared = [];
      for (let i = 0; i < placed.length; i++) {
        const cue = placed[i];
        const { data: file } = await supabase.storage.from(AUDIO_BUCKET).download(cue.path);
        if (!file || file.size > MAX_AUDIO_BYTES) throw new RenderError('A locked recording is missing. Re-lock it, then export again.');
        const bytes = Buffer.from(await file.arrayBuffer());
        if (sha256Hex(bytes) !== cue.sha256) throw new RenderError('A locked recording has changed since it was approved. Re-lock it, then export again.');
        const localPath = join(tmpDir, `locked-${i}`);
        await writeFile(localPath, bytes);
        prepared.push({ ...cue, localPath });
      }
      const withLocked = join(tmpDir, 'locked.mp4');
      const baseHasAudio = (await probeMedia(ffmpeg, current)).hasAudio;
      await ff(buildLockedAudioMixArgs({ video: current, output: withLocked, totalSec, cues: prepared, baseHasAudio }), 'Adding the locked audio failed. Nothing was published. Try again.', { from: 80, to: 84, stage: 'Adding locked audio', expectedSec: totalSec });
      const check = await probeMedia(ffmpeg, withLocked);
      // The export must actually carry sound for its full length, or it isn't published.
      if (!check.hasAudio || check.durationSec < totalSec - 0.25) throw new RenderError('Locked audio could not be added to the full video. Nothing was published.');
      current = withLocked;
    }

    const captionTracks = new Set(tracks.filter((t) => t.track_type === 'caption' && t.visible).map((t) => t.id));
    const captions = (parts ? [] : allClips)
      .filter((c) => captionTracks.has(c.track_id))
      .map((c) => {
        const meta = (c.metadata || {}) as Record<string, unknown>;
        return {
          start_sec: Math.max(0, c.start_ms / 1000 - offsetSec),
          end_sec: Math.min(totalSec, c.end_ms / 1000 - offsetSec),
          text: typeof meta.text === 'string' ? meta.text.slice(0, 300) : '',
          style: isCaptionStyle(meta.style) ? meta.style : undefined,
          words: Array.isArray(meta.words) ? (meta.words as CaptionWord[]).slice(0, 100).map((w) => (offsetSec ? { ...w, start_sec: Math.max(0, w.start_sec - offsetSec), end_sec: Math.max(0, w.end_sec - offsetSec) } : w)) : undefined,
        };
      })
      .filter((c) => c.text.trim() && c.end_sec > c.start_sec);
    if (captions.length) {
      await ctx.onProgress(85, 'Adding captions');
      const assPath = join(tmpDir, 'captions.ass');
      await writeFile(assPath, segmentsToAss(captions, 'standard', width, height));
      const captioned = join(tmpDir, 'captioned.mp4');
      await ff(buildCaptionBurnInArgs(current, assPath, captioned, CAPTION_FONTS_DIR), 'Adding the captions failed. Try again, or hide the caption track.', { from: 85, to: 92, stage: 'Adding captions', expectedSec: totalSec });
      current = captioned;
    }

    await ctx.onProgress(93, 'Saving your video');
    const finalPath = join(tmpDir, 'final.mp4');
    await ff(['-y', '-i', current, '-c', 'copy', '-movflags', '+faststart', finalPath], 'Saving your video failed. Try again.');
    const storageKey = `${ctx.userId}/timeline/${timeline.project_id}/${ctx.timelineId}/${ctx.part ? `part-${ctx.part.from}-` : 'render-'}${Date.now()}.mp4`;
    const { error: uploadError } = await supabase.storage
      .from('renders')
      .upload(storageKey, await readFile(finalPath), { contentType: 'video/mp4', upsert: false });
    if (uploadError) throw new RenderError('Could not store the finished video.');
    const { data: { publicUrl } } = supabase.storage.from('renders').getPublicUrl(storageKey);
    return { url: publicUrl, storageKey, clips: clips.length };
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
