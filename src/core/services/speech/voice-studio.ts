import { z } from 'zod';
import { STUDIO_VOICE_IDS } from '@/core/config/voices';

export const voiceTake = z.strictObject({
  voice: z.enum(STUDIO_VOICE_IDS),
  speed: z.number().min(0.7).max(1.2),
  text: z.string().trim().min(3).max(1500),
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
