/** Custom stories run in development and on private preview builds, live beta requires explicit opt-in. */
export function animeStoriesOn(env: Record<string, string | undefined> = process.env) {
  if (env.NEXT_PUBLIC_ANIME_STUDIO === "true") return true;
  return env.VERCEL_ENV ? env.VERCEL_ENV !== 'production' : env.NODE_ENV !== 'production';
}
