'use server';

import { resilientDirector } from '@/core/services/anime/reliability';
import { recordHealth } from '@/core/services/health/store';
import { resolveProductionModel } from '@/core/config/production-model-routing';
import { providerFailure, quotaOperation } from '@/core/services/provider-failure';
import { rhythmSchema } from '@/core/services/anime/direction';
import { z } from 'zod';
import { createClient } from '@/infrastructure/supabase/server';
import { BETA_LOCKED_MESSAGE, hasBetaAccess } from '@/core/services/beta-access';
import { checkRateLimit } from '@/core/utils/security/rate-limit';
import { openAiDirectorModel } from '@/core/services/reels/openai-model';
import { directStory } from '@/core/services/anime/director';
import { createAdminClient } from '@/infrastructure/supabase/admin';
import { everyVersion, type SavedCharacter } from '@/core/services/anime/characters';
import { animeStoriesOn } from '@/core/services/anime/access';
import {
  MAX_CAST,
  MAX_IDEA_CHARS,
  draftSchemaFor,
  storyFormatSchema,
  type Story,
} from '@/core/services/anime/story';

const request = z.strictObject({
  ...storyFormatSchema.shape,
  rhythm: rhythmSchema.optional(),
  idea: z.string().trim().max(MAX_IDEA_CHARS),
  cast: z.string().trim().max(600).default(''),
  look: z.string().trim().max(150).default(''),
  /** Saved characters to include, by version. Their looks are read from the database, never sent. */
  saved: z.array(z.uuid()).max(MAX_CAST).default([]),
});

/** Plans a story with the text model only. Makes no images or video and uses no allowance. */
export async function planAnimeStory(
  input: unknown
): Promise<{ story: Story } | { error: string }> {
  if (!animeStoriesOn()) return { error: 'Anime Studio isn’t open yet.' };
  const parsed = request.safeParse(input);
  if (!parsed.success) return { error: `Keep your idea under ${MAX_IDEA_CHARS} characters.` };
  if (parsed.data.idea.length < 10)
    return { error: 'Tell the Director a little more: who is it about, and what happens?' };
  try {
    const db = await createClient();
    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user) return { error: 'Please sign in to plan your own story.' };
    if (!(await hasBetaAccess(user.email))) return { error: BETA_LOCKED_MESSAGE };
    if (!process.env.OPENAI_API_KEY)
      return { error: 'The Director isn’t set up on this server yet.' };
    if (!checkRateLimit(`anime-plan:${user.id}`, { max: 6, windowMs: 60_000 }).allowed)
      return { error: 'Please wait a moment before planning again.' };
    let saved: SavedCharacter[] = [];
    if (parsed.data.saved.length) {
      const { data, error } = await createAdminClient().rpc('anime_character_command', {
        p_owner: user.id,
        p_command: { op: 'list' },
      });
      if (error) return { error: 'Your saved characters couldn’t be loaded. Try again.' };
      saved = everyVersion(data).filter((c) => parsed.data.saved.includes(c.version));
      if (saved.length !== new Set(parsed.data.saved).size)
        return { error: 'One of those characters is no longer in your cast. Choose again.' };
    }
    const task = {
      role: 'anime-director',
      schema: draftSchemaFor(parsed.data, true),
      name: 'anime_story',
    };
    const key = process.env.ANIME_BACKUP_OPENAI_API_KEY?.trim();
    const separate = !!key && key !== process.env.OPENAI_API_KEY;
    const alternate = process.env.ANIME_BACKUP_MODEL?.trim() || resolveProductionModel('shot-enhancer').model;
    const backup = separate || alternate !== resolveProductionModel(task.role).model
      ? openAiDirectorModel(key || undefined, task, alternate) : undefined;
    let switched = false;
    const model = resilientDirector(openAiDirectorModel(undefined,task),backup,separate,(cause)=>{
      if(providerFailure(cause)==="quota") recordHealth({provider:"OpenAI",operation:quotaOperation(cause,"Director quota"),duration_ms:0,outcome:"quota"});
      switched = true;
      console.info('[anime] using backup director');
    });
    const result = await directStory(model, { ...parsed.data, saved });
    if (switched && result.ok) result.story.notes = ['Planned with the backup Director.', ...result.story.notes].slice(0,12);
    return result.ok ? { story: result.story } : { error: result.reason };
  } catch (error) {
    const reason = providerFailure(error);
    console.error('[anime] planning failed', { status: (error as { status?: number })?.status, reason });
    if (reason === 'quota') {
      recordHealth({provider:'OpenAI',operation:quotaOperation(error,'Director quota'),duration_ms:0,outcome:'quota'});
      return { error: 'AI planning is unavailable because the studio’s AI credits ran out. Your draft is unchanged.' };
    }
    return {
      error:
        reason === 'throttled'
          ? 'The Director is busy. Try again in a minute.'
          : 'The Director couldn’t plan this story. Try again.',
    };
  }
}
