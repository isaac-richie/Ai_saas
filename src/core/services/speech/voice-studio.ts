import { z } from 'zod';
import { STUDIO_VOICE_IDS } from '@/core/config/voices';
import { cleanDirection, MAX_DIRECTION, MAX_PART } from './scenes';

export const voiceTake = z.strictObject({
  /** A studio voice, or the id of one the creator made. */
  voice: z.union([z.enum(STUDIO_VOICE_IDS), z.uuid()]),
  speed: z.number().min(0.7).max(1.2),
  text: z.string().trim().min(3).max(MAX_PART),
  /** How to say it, such as "whispering, a little sad". */
  direction: z.string().max(MAX_DIRECTION).transform(cleanDirection).optional(),
  mode: z.enum(['preview', 'full']),
});

export function previewLine(script: string) {
  const words = script.trim().replace(/\s+/g, ' ');
  const line = words.match(/^.{3,}?[.!?。！？](?:\s|$)/u)?.[0]?.trim() ?? words;
  if (Array.from(line).length <= 120) return line;
  const clipped = Array.from(line).slice(0, 120).join('');
  const wholeWords = clipped.replace(/\s+\S*$/u, '').trim();
  return wholeWords.length >= 3 ? wholeWords : clipped;
}
