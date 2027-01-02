import { backupVoiceModel } from './speak';
import OpenAI from 'openai';
import { STUDIO_VOICES, type StudioVoiceId } from '@/core/config/voices';
import { elevenLabs } from './elevenlabs';
import { providerFailure, quotaOperation } from '../provider-failure';
import { recordHealth } from '../health/store';

/** Fail over only before playback. A second voice must never replay part of a sentence. */
export async function streamSpeech(text: string, id: StudioVoiceId, signal: AbortSignal, selected?: (provider: 'ElevenLabs' | 'OpenAI') => void) {
  const voice = STUDIO_VOICES.find((v) => v.id === id);
  if (!voice) throw Error('Unknown voice');
  const key = process.env.ELEVENLABS_API_KEY;
  if (key) {
    try {
      const r = await elevenLabs(
        'text-to-speech/' + voice.eleven + '/stream?output_format=pcm_24000',
        key,
        {
          json: true,
          body: JSON.stringify({ text, model_id: 'eleven_v4_turbo' }),
          timeoutMs: 8000,
          signal,
        }
      );
      if (r.body) {
        selected?.('ElevenLabs');
        return r.body;
      }
    } catch (error) {
      if (signal.aborted) throw error;
      if (providerFailure(error) === 'quota')
        recordHealth({
          provider: 'ElevenLabs',
          operation: 'Speech quota',
          outcome: 'quota',
          duration_ms: 0,
        });
    }
  }
  if (!voice.backup || !process.env.OPENAI_API_KEY || signal.aborted)
    throw Error('No voice available');
  try {
    const response = await new OpenAI({ maxRetries: 0 }).audio.speech.create(
      {
        model: backupVoiceModel(),
        voice: voice.backup,
        input: text,
        response_format: 'pcm',
        instructions: 'Friendly, clear and quick, like a film studio assistant.',
      },
      { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) }
    );
    if (!response.body) throw Error('Empty voice');
    selected?.('OpenAI');
    return response.body;
  } catch (error) {
    if (providerFailure(error) === 'quota')
      recordHealth({
        provider: 'OpenAI',
        operation: quotaOperation(error,'Speech quota'),
        outcome: 'quota',
        duration_ms: 0,
      });
    throw error;
  }
}
