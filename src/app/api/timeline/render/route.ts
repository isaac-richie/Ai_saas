import { NextResponse, after } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/infrastructure/supabase/server';
import { requireMediaRuntime, MediaRuntimeUnavailableError } from '@/core/utils/security/media-runtime';
import { checkRateLimit } from '@/core/utils/security/rate-limit';
import { BETA_LOCKED_MESSAGE, hasBetaAccess } from '@/core/services/beta-access';
import { UnsafeUrlError } from '@/core/utils/security/safe-fetch';
import { renderTimeline, RenderError } from '@/core/services/timeline-render-job';
import { planTimelineAudio, videoClipFingerprint, type LockedAudioSnapshot } from '@/core/services/long-form-audio-store';

export const runtime = 'nodejs';
export const maxDuration = 300;

// Every render step now stops itself before the platform limit and reports progress every few seconds,
// so a job silent for this long was cut off (a crash or the platform), not slow.
const STALE_MS = 3 * 60 * 1000;
/** Seconds kept back from maxDuration to record a clear failure before the platform stops the function. */
const DEADLINE_MARGIN_SEC = 25;
const bodySchema = z.object({ timeline_id: z.string().uuid() });
const partSchema = bodySchema.extend({ part: z.object({ from: z.number().int().min(0).max(59), to: z.number().int().min(1).max(60) }).refine((p) => p.to > p.from) });

/** Whether two exports would make the same video. */
const sameEdit = (a: Record<string, unknown> | null, b: Record<string, unknown>) =>
  Boolean(a?.timeline_updated_at) && a!.timeline_updated_at === b.timeline_updated_at && a!.clip_fingerprint === b.clip_fingerprint;

async function authorise() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: 'Please sign in.' }, { status: 401 }) };
  if (!(await hasBetaAccess(user.email))) return { error: NextResponse.json({ error: BETA_LOCKED_MESSAGE }, { status: 403 }) };
  return { supabase, user };
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  const auth = await authorise();
  if ('error' in auth) return auth.error;
  const { supabase, user } = auth;
  if (!checkRateLimit(`timeline-render:${user.id}`, { max: 4, windowMs: 60_000 }).allowed) {
    return NextResponse.json({ error: 'Please wait a moment before rendering again.' }, { status: 429 });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'timeline_id required' }, { status: 400 });
  const timelineId = parsed.data.timeline_id;

  let ffmpeg: string;
  try {
    ffmpeg = await requireMediaRuntime();
  } catch (error) {
    const message = error instanceof MediaRuntimeUnavailableError ? error.message : 'Rendering is unavailable.';
    return NextResponse.json({ error: message }, { status: 503 });
  }

  await supabase
    .from('timeline_render_jobs')
    .update({ status: 'failed', error_message: 'The render took too long and was stopped.', updated_at: new Date().toISOString() })
    .eq('timeline_id', timelineId)
    .in('status', ['queued', 'rendering'])
    .lt('updated_at', new Date(Date.now() - STALE_MS).toISOString());

  // Export gate: every locked recording of every Long Form film in this edit must be present, timed and
  // decided before a render is queued. The plan is saved as the job's manifest and the render uses it.
  const { data: timeline } = await supabase.from('timeline_projects').select('id, updated_at').eq('id', timelineId).maybeSingle();
  if (!timeline) return NextResponse.json({ error: 'Timeline not found.' }, { status: 404 });
  const { data: videoTracks } = await supabase.from('timeline_tracks').select('id').eq('timeline_id', timelineId).eq('track_type', 'video');
  const { data: videoClips } = videoTracks?.length
    ? await supabase.from('timeline_clips').select('id, start_ms, end_ms, take_id, asset_url, metadata').in('track_id', videoTracks.map((t) => t.id)).order('start_ms')
    : { data: [] };
  let lockedAudio: LockedAudioSnapshot | undefined;
  let manifest: Record<string, unknown> | null = null;
  try {
    const audio = await planTimelineAudio(supabase, user.id, videoClips ?? []);
    if (audio.issues.length) {
      return NextResponse.json({
        error: `Not ready to export: ${audio.issues[0].message}${audio.issues.length > 1 ? ` (+${audio.issues.length - 1} more)` : ''} Your video work is saved.`,
        issues: audio.issues.map((issue) => issue.message),
      }, { status: 409 });
    }
    lockedAudio = { cues: audio.cues, mutedClipIds: audio.mutedClipIds, clipFingerprint: videoClipFingerprint(videoClips ?? []) };
    manifest = {
      timeline_id: timelineId, timeline_updated_at: timeline.updated_at, clip_fingerprint: lockedAudio.clipFingerprint,
      video: (videoClips ?? []).map((c) => ({ clip_id: c.id, take_id: c.take_id, start_ms: c.start_ms, end_ms: c.end_ms, film_shot_id: (c.metadata as Record<string, unknown> | null)?.film_shot_id ?? null })),
      native_audio_muted_clips: audio.mutedClipIds,
      locked_audio: audio.manifest,
    };
  } catch {
    return NextResponse.json({ error: 'Could not check locked audio. Nothing was rendered.' }, { status: 503 });
  }

  const insertJob = (withManifest: boolean) => supabase
    .from('timeline_render_jobs')
    .insert({ timeline_id: timelineId, user_id: user.id, status: 'queued', stage: 'Waiting to start', ...(withManifest && manifest ? { manifest } : {}) })
    .select('id')
    .single();
  let { data: job, error } = await insertJob(true);
  // Before migration 0053 there is no manifest column; an edit with no locked audio still renders.
  if (error && (error.code === 'PGRST204' || error.code === '42703') && !lockedAudio.cues.length) ({ data: job, error } = await insertJob(false));
  if (error || !job) {
    // The unique index allows one active render per timeline.
    const busy = error?.code === '23505';
    // Asked for twice, by a second press or another tab: follow the one already being made, unless the edit has changed since.
    if (busy && manifest) {
      const { data: active } = await supabase.from('timeline_render_jobs').select('id, manifest').eq('timeline_id', timelineId).eq('user_id', user.id)
        .in('status', ['queued', 'rendering']).order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (active && sameEdit(active.manifest, manifest)) return NextResponse.json({ job_id: active.id }, { status: 202 });
    }
    return NextResponse.json({ error: busy ? 'This video is already rendering.' : 'Timeline not found.' }, { status: busy ? 409 : 404 });
  }

  const update = (patch: Record<string, unknown>) =>
    supabase.from('timeline_render_jobs').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', job.id);

  after(async () => {
    // The whole render must end before the platform's limit, counted from when the request began.
    const deadline = startedAt + (maxDuration - DEADLINE_MARGIN_SEC) * 1000;
    try {
      await update({ status: 'rendering', progress: 2, stage: 'Starting' });
      const result = await renderTimeline({
        supabase,
        userId: user.id,
        timelineId,
        ffmpeg,
        lockedAudio,
        deadline,
        renderPart: async (part) => {
          const reply = await fetch(new URL('/api/timeline/render', request.url), {
            method: 'PUT', headers: { 'Content-Type': 'application/json', cookie: request.headers.get('cookie') ?? '' },
            body: JSON.stringify({ timeline_id: timelineId, part }), signal: AbortSignal.timeout(Math.max(1000, deadline - Date.now())),
          }).catch(() => null);
          const made = (await reply?.json().catch(() => null)) as { key?: string; error?: string } | null;
          if (!made?.key?.startsWith(`${user.id}/`)) throw new RenderError(made?.error ?? "Part of the video couldn't be made. Export again.");
          return made.key;
        },
        onProgress: async (progress, stage) => {
          await update({ progress, stage });
        },
      });
      await update({ status: 'completed', progress: 100, stage: 'Done', output_url: result.url, storage_key: result.storageKey });
    } catch (err) {
      const message =
        err instanceof RenderError || err instanceof UnsafeUrlError
          ? err.message
          : 'Render failed. Check that every clip is a playable video and try again.';
      if (!(err instanceof RenderError)) console.error('Timeline render failed', err);
      await update({ status: 'failed', error_message: message });
    }
  });

  return NextResponse.json({ job_id: job.id }, { status: 202 });
}

/**
 * One part of a longer video, made for the export above while its other parts are made elsewhere. It runs as
 * the same signed-in creator, so it can only read their own edit and write to their own folder.
 */
export async function PUT(request: Request) {
  const startedAt = Date.now();
  const auth = await authorise();
  if ('error' in auth) return auth.error;
  if (!checkRateLimit(`timeline-part:${auth.user.id}`, { max: 60, windowMs: 60_000 }).allowed) return NextResponse.json({ error: 'Please wait a moment before rendering again.' }, { status: 429 });
  const parsed = partSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'timeline_id and part required' }, { status: 400 });
  try {
    const { storageKey } = await renderTimeline({
      supabase: auth.supabase, userId: auth.user.id, timelineId: parsed.data.timeline_id, part: parsed.data.part,
      ffmpeg: await requireMediaRuntime(), deadline: startedAt + (maxDuration - DEADLINE_MARGIN_SEC) * 1000, onProgress: async () => {},
    });
    return NextResponse.json({ key: storageKey });
  } catch (error) {
    if (!(error instanceof RenderError)) console.error('Timeline part failed', error);
    return NextResponse.json({ error: error instanceof RenderError || error instanceof MediaRuntimeUnavailableError ? error.message : 'Part of the video failed. Export again.' }, { status: 422 });
  }
}

export async function GET(request: Request) {
  const auth = await authorise();
  if ('error' in auth) return auth.error;
  const jobId = new URL(request.url).searchParams.get('job_id');
  if (!jobId || !z.string().uuid().safeParse(jobId).success) {
    return NextResponse.json({ error: 'job_id required' }, { status: 400 });
  }
  const { data: job } = await auth.supabase
    .from('timeline_render_jobs')
    .select('id, status, progress, stage, output_url, storage_key, error_message, updated_at')
    .eq('id', jobId)
    .maybeSingle();
  if (!job) return NextResponse.json({ error: 'Render not found.' }, { status: 404 });
  const stale = (job.status === 'rendering' || job.status === 'queued') && Date.now() - Date.parse(job.updated_at) > STALE_MS;
  return NextResponse.json(
    stale ? { ...job, status: 'failed', error_message: 'The render took too long and was stopped.' } : job,
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
