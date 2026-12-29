/** Finished voice takes kept on the creator's account. Safe for the browser. */
import { z } from 'zod';

export const MAX_TAKES = 100;
const VOICE_FILE = /^[a-f0-9-]{36}\/voice\/[a-f0-9-]{36}\.mp3$/;
export const isOwnVoiceFile = (path: unknown, user: string): path is string =>
  typeof path === 'string' && VOICE_FILE.test(path) && path.startsWith(user + '/');

export const takeToKeep = z.strictObject({
  label: z.string().trim().min(1).max(80),
  excerpt: z.string().trim().min(1).max(200),
  recipe: z.string().regex(/^[0-9a-f]{64}$/),
  path: z.string().regex(VOICE_FILE),
  seconds: z.number().positive().lt(3600),
});
export type SavedTake = z.infer<typeof takeToKeep> & { id: string; created_at: string };

/** The same words in the same voice give the same fingerprint, on any device. */
export async function takeRecipe(key: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export const excerptOf = (text: string) => {
  const letters = Array.from(text.replace(/\s+/g, ' ').trim());
  return letters.length > 160 ? letters.slice(0, 159).join('').trimEnd() + '…' : letters.join('');
};
export const clock = (seconds: number) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
