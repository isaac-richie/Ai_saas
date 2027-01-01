import { STUDIO_VOICES } from '@/core/config/voices';

export const SAMPLE_SCRIPT = 'The last train had gone. Then the station clock began to run backwards.';
export const DEFAULT_DRAFT = { text: SAMPLE_SCRIPT, voice: 'stefanie', speed: 1 };

export function readVoiceDraft(raw: string): typeof DEFAULT_DRAFT | null {
  try {
    const { text, voice, speed } = JSON.parse(raw);
    if (typeof text !== 'string' || text.length > 1500) return null;
    const validVoice = typeof voice === 'string' && (STUDIO_VOICES.some(v => v.id === voice)
      || /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(voice));
    return {
      text,
      voice: validVoice ? voice : DEFAULT_DRAFT.voice,
      speed: typeof speed === 'number' && speed >= 0.7 && speed <= 1.2 ? speed : 1,
    };
  } catch { return null; }
}
