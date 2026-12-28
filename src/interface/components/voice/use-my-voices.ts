'use client';
import { useCallback, useEffect, useState } from 'react';
import type { StudioVoiceId } from '@/core/config/voices';
import type { MyVoice, VoiceCommand } from '@/core/services/speech/voice-design';

/** A studio voice, or the id of one the creator made. */
export type VoiceId = StudioVoiceId | (string & {});
const URL_ = '/api/voice-studio/voices';

async function read<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(body?.error || 'Voice service is unavailable. Try again.');
  return body as T;
}
/** Throws an error whose message is meant for the creator. */
export async function sendVoiceCommand<T>(command: VoiceCommand): Promise<T> {
  let res: Response;
  try {
    res = await fetch(URL_, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(195_000),
    });
  } catch {
    throw new Error('Could not connect to the voice service. Check your connection and try again.');
  }
  return read<T>(res);
}

export function useMyVoices() {
  const [voices, setVoices] = useState<MyVoice[]>([]);
  /** Null until we know. */
  const [canCreate, setCanCreate] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    fetch(URL_, { signal: stop.signal })
      .then((r) => read<{ voices: MyVoice[]; canCreate: boolean }>(r))
      .then((got) => {
        setVoices(got.voices);
        setCanCreate(got.canCreate);
        setError('');
      })
      .catch(() => {
        if (!stop.signal.aborted) setError('We could not load your saved voices.');
      });
    return () => stop.abort();
  }, [turn]);
  const keep = useCallback(
    (v: MyVoice) => setVoices((all) => (all.some((x) => x.id === v.id) ? all.map((x) => (x.id === v.id ? v : x)) : [v, ...all])),
    []
  );
  const drop = useCallback((id: string) => setVoices((all) => all.filter((x) => x.id !== id)), []);
  return { voices, canCreate, error, keep, drop, reload: () => setTurn((n) => n + 1) };
}
