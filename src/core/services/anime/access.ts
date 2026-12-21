/** Custom stories run in development and on private preview builds, live beta requires explicit opt-in. */
export function animeStoriesOn(env: Record<string, string | undefined> = process.env) {
  return env.NEXT_PUBLIC_ANIME_STUDIO === 'true' || animePreviewOn(env);
}

/** The beta flag enables only authenticated dashboard pages, never the dev harness. */
export function animePreviewOn(env: Record<string, string | undefined> = process.env) {
  return env.VERCEL_ENV ? env.VERCEL_ENV !== 'production' : env.NODE_ENV !== 'production';
}
