'use server';
import { createClient } from '@/infrastructure/supabase/server';
import { BETA_LOCKED_MESSAGE, hasBetaAccess } from '@/core/services/beta-access';
import { canCreateProject } from '@/core/services/billing';
import { checkRateLimit } from '@/core/utils/security/rate-limit';
import { getOrCreateTimeline } from '@/core/actions/timeline';
import { buildReelTimeline } from '@/core/services/reels/assemble';
import { animeStoriesOn } from '@/core/services/anime/access';
import { animeExportPlan } from '@/core/services/anime/export';

export async function assembleAnimeExport(
  input: unknown
): Promise<{ projectId: string; timelineId: string } | { error: string }> {
  if (!animeStoriesOn()) return { error: 'Anime Studio is unavailable.' };
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return { error: 'Please sign in again.' };
  if (!(await hasBetaAccess(user.email))) return { error: BETA_LOCKED_MESSAGE };
  const plan = animeExportPlan(input, user.id);
  if (!plan)
    return {
      error: 'Check the export format and that your saved shots total 15, 30, 45 or 60 seconds.',
    };
  if (!checkRateLimit('anime-export:' + user.id, { max: 6, windowMs: 60000 }).allowed)
    return { error: 'Please wait a minute before creating another edit.' };
  const limit = await canCreateProject(db, user.id);
  if (!limit.allowed) return { error: limit.message ?? 'Project limit reached.' };
  const { data: project } = await db
    .from('projects')
    .insert({
      user_id: user.id,
      name: plan.title.slice(0, 100),
      description: 'Made in Anime Studio',
      aspect_ratio: plan.aspectRatio,
    })
    .select('id')
    .single();
  if (!project) return { error: 'Could not save the project. Try again.' };
  try {
    const opened = await getOrCreateTimeline(project.id);
    if ('error' in opened || !opened.timeline) throw new Error();
    const timelineId = opened.timeline.id;
    const { data: tracks } = await db
      .from('timeline_tracks')
      .select('id, track_type')
      .eq('timeline_id', timelineId)
      .order('order_index');
    const video = tracks?.find((t) => t.track_type === 'video');
    const audio = tracks?.find((t) => t.track_type === 'audio');
    if (!video || !audio) throw new Error();
    let captionTrackId: string | null = null;
    if (plan.captions) {
      const { data: track } = await db
        .from('timeline_tracks')
        .insert({
          timeline_id: timelineId,
          name: 'Captions',
          track_type: 'caption',
          visible: true,
          order_index: tracks!.length,
        })
        .select('id')
        .single();
      if (!track) throw new Error();
      captionTrackId = track.id;
    }
    const built = buildReelTimeline(plan, {
      videoTrackId: video.id,
      audioTrackId: audio.id,
      captionTrackId,
      voiceUrl: null,
    });
    if (built.durationMs !== plan.durationMs) throw new Error();
    const footage = built.video.map((clip, i) => {
      const d = plan.direction?.[i];
      if (!d) return clip;
      const frames = Math.round(((clip.end_ms - clip.start_ms) * 24) / 1000);
      return {
        ...clip,
        metadata: {
          ...clip.metadata,
          ...(d.paired ? { speed: 120 / frames } : {}),
          ...(d.cue ? { animeCue: d.cue } : {}),
        },
      };
    });
    await db
      .from('timeline_clips')
      .insert([...footage, ...built.captions], { defaultToNull: false })
      .throwOnError();
    await db
      .from('timeline_projects')
      .update({
        duration_ms: built.durationMs,
        fps: 24,
        resolution: plan.resolution,
        updated_at: new Date().toISOString(),
      })
      .eq('id', timelineId)
      .select('id')
      .single()
      .throwOnError();
    return { projectId: project.id, timelineId };
  } catch {
    await db.from('projects').delete().eq('id', project.id).eq('user_id', user.id);
    return { error: 'Could not prepare the edit. Your shots are still available. Try again.' };
  }
}
