'use server';
import { createClient } from '@/infrastructure/supabase/server';
import { checkRateLimit } from '@/core/utils/security/rate-limit';
import { directorChange, mergeDirector, type DirectorCloud } from '@/core/services/visio/sync';
import { changeMemory } from '@/core/services/visio/memory-store';

export async function syncDirector(
  expectedUser: string,
  change?: unknown
): Promise<DirectorCloud | null> {
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (
    !user ||
    expectedUser !== user.id ||
    !checkRateLimit('visio-sync:' + user.id, { max: 90, windowMs: 60000 }).allowed
  )
    return null;
  const patch = directorChange.safeParse(change);
  if (change !== undefined && !patch.success) return null;
  let result: DirectorCloud | null = null;
  const ok = await changeMemory(db, user.id, (row) => {
    result = mergeDirector(row.director, patch.data);
    return patch.success ? { ...row, director: result } : null;
  });
  return ok ? result : null;
}
