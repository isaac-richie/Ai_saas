'use server';
import { z } from 'zod';
import { hasBetaAccess } from '@/core/services/beta-access';
import { isOwnVoiceFile, MAX_TAKES, takeToKeep, type SavedTake } from '@/core/services/speech/takes';
import { checkRateLimit } from '@/core/utils/security/rate-limit';
import { REFERENCE_BUCKET } from '@/core/validation/media-reference';
import { createClient } from '@/infrastructure/supabase/server';

const COLUMNS = 'id, label, excerpt, recipe, path, seconds, created_at';
/** `off` means this can't be used here, so the page keeps asking creators to download. */
type Failed = { error: string; off?: true };
const notReady = (e: { code?: string }) => ['42P01', 'PGRST205'].includes(e.code ?? '');

async function signedIn() {
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  return user && (await hasBetaAccess(user.email)) ? { db, user } : null;
}

export async function listTakes(): Promise<{ takes: SavedTake[] } | Failed> {
  const me = await signedIn();
  if (!me) return { error: 'Please sign in again.', off: true };
  const { data, error } = await me.db
    .from('voice_takes')
    .select(COLUMNS)
    .eq('user_id', me.user.id)
    .order('created_at', { ascending: false })
    .limit(MAX_TAKES);
  if (error) return notReady(error) ? { error: 'Saving takes isn’t switched on yet.', off: true } : { error: 'We could not load your saved takes.' };
  return { takes: data };
}

/** Records a take whose audio is already in the creator's private folder. */
export async function keepTake(input: unknown): Promise<{ take: SavedTake } | Failed> {
  const parsed = takeToKeep.safeParse(input);
  const me = await signedIn();
  if (!me) return { error: 'Please sign in again.' };
  if (!parsed.success || !isOwnVoiceFile(parsed.data.path, me.user.id)) return { error: 'This take couldn’t be saved. Download it to keep it.' };
  const { db, user } = me;
  const refuse = async (error: string) => {
    await db.storage.from(REFERENCE_BUCKET).remove([parsed.data.path]);
    return { error };
  };
  if (!checkRateLimit('voice-takes:' + user.id, { max: 60, windowMs: 60_000 }).allowed) return refuse('That’s a lot at once. Download this take to keep it.');
  const { count, error: uncounted } = await db.from('voice_takes').select('id', { count: 'exact', head: true }).eq('user_id', user.id);
  if (uncounted) return refuse('This take couldn’t be saved. Download it to keep it.');
  if ((count ?? 0) >= MAX_TAKES) return refuse(`You have ${MAX_TAKES} saved takes, the most we keep. Delete some in Saved, or download this one.`);
  const { data, error } = await db.from('voice_takes').insert({ ...parsed.data, user_id: user.id }).select(COLUMNS).single();
  return error ? refuse('This take couldn’t be saved. Download it to keep it.') : { take: data };
}

export async function deleteTake(id: unknown): Promise<{ ok: true } | Failed> {
  const failed = { error: 'We could not delete this take. Try again.' };
  const me = await signedIn();
  if (!me) return { error: 'Please sign in again.' };
  if (!z.uuid().safeParse(id).success) return failed;
  const { data, error } = await me.db.from('voice_takes').delete().eq('id', id as string).eq('user_id', me.user.id).select('path');
  if (error) return failed;
  // The row goes first: a file nobody lists is harmless, a listed take without its sound is not.
  if (data[0]) await me.db.storage.from(REFERENCE_BUCKET).remove([data[0].path]);
  return { ok: true };
}
