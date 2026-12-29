/** A character's chosen voice on their line in a shot. Safe for the browser. */
import { z } from 'zod';
import type { Character } from './characters';
import type { Story } from './story';

export const lineVoiceSchema = z.object({
  /** A private file in the creator's folder. */
  path: z.string().max(200),
  seconds: z.number().positive().max(60),
  /** The voice and words it was made from. */
  key: z.string().max(400),
  /** Seconds into the shot. */
  start: z.number().min(0).max(5),
  /** Whether the clip's own sound stays underneath. */
  own: z.boolean(),
});
export type LineVoice = z.infer<typeof lineVoiceSchema>;
export const lineVoiceKey = (voice: string, text: string) => JSON.stringify([voice, text.trim()]);

/** Who speaks in a shot, and the voice chosen for them in My cast. Null when nobody does. */
export function spokenLine(story: Story, index: number, mine: Character[]) {
  const line = story.shots[index].line;
  if (!line?.text.trim()) return null;
  const who = story.cast.find((c) => c.id === line.speaker);
  if (!who) return null;
  const saved = mine.find((c) => c.id === who.pin?.character);
  return { name: who.name, text: line.text.trim(), saved: Boolean(saved), voice: saved?.voice ?? null };
}
/** The voice take, if it still says this line in this voice. */
export const currentVoice = (line: ReturnType<typeof spokenLine>, take?: LineVoice) =>
  line?.voice && take?.key === lineVoiceKey(line.voice, line.text) ? take : null;
