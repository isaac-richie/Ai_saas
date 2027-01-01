import type { DirectorModel } from '../reels/director';
import { providerFailure } from '../provider-failure';
import { storySchema, type Story } from './story';
import { storyKey } from './compile';

export type Version = { at: number; story: Story };
export function readVersions(raw: string | null): Version[] {
  try {
    const data = JSON.parse(raw ?? '[]');
    if (!Array.isArray(data)) return [];
    return data.slice(0, 10).flatMap((v) => {
      const parsed = storySchema.safeParse(v?.story);
      return parsed.success && Number.isSafeInteger(v?.at)
        ? [{ at: v.at, story: parsed.data }]
        : [];
    });
  } catch {
    return [];
  }
}
export function checkpoint(history: Version[], story: Story, at: number) {
  const key = storyKey(story);
  return [{ story, at }, ...history.filter((v) => storyKey(v.story) !== key)].slice(0, 10);
}

// Once switched, the schema repair pass must use the same fallback.
export function resilientDirector(
  primary: DirectorModel,
  fallback: DirectorModel | undefined,
  separateAccount: boolean,
  switched: (error:unknown) => void
): DirectorModel {
  let usingBackup = false;
  return async (...args) => {
    if (usingBackup && fallback) return fallback(...args);
    try {
      return await primary(...args);
    } catch (error) {
      const e = error as { status?: number; name?: string };
      const reason = providerFailure(error);
      const transient =
        reason === 'quota'
          ? separateAccount
          : reason === 'throttled' ||
            e?.status === 408 ||
            (e?.status ?? 0) >= 500 ||
            ['TimeoutError', 'APIConnectionTimeoutError', 'APIConnectionError'].includes(
              e?.name ?? ''
            );
      if (!fallback || !transient) throw error;
      usingBackup = true;
      switched(error);
      return fallback(...args);
    }
  };
}
