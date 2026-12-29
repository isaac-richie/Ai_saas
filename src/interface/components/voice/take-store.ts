'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { deleteTake, keepTake, listTakes } from '@/core/actions/voice-takes';
import { excerptOf, takeRecipe, type SavedTake } from '@/core/services/speech/takes';
import { REFERENCE_BUCKET } from '@/core/validation/media-reference';
import { createClient } from '@/infrastructure/supabase/client';

/** Puts audio in the creator's private folder. */
export async function uploadVoice(bytes: ArrayBuffer): Promise<string> {
  const db = createClient();
  const {
    data: { session },
  } = await db.auth.getSession();
  if (!session) throw new Error('Please sign in again.');
  const path = `${session.user.id}/voice/${crypto.randomUUID()}.mp3`;
  const { error } = await db.storage
    .from(REFERENCE_BUCKET)
    .upload(path, new Blob([bytes], { type: 'audio/mpeg' }), { contentType: 'audio/mpeg', upsert: false });
  if (error) throw new Error('The upload didn’t finish. Download this take to keep it.');
  return path;
}
export async function openVoice(path: string): Promise<ArrayBuffer> {
  const { data } = await createClient().storage.from(REFERENCE_BUCKET).download(path);
  if (!data) throw new Error('This take couldn’t be opened. Try again.');
  return data.arrayBuffer();
}
/** How long some audio runs, read from the audio itself. */
export function audioSeconds(bytes: ArrayBuffer): Promise<number> {
  return new Promise((done, fail) => {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
    const audio = new Audio();
    const end = (seconds: number) => {
      URL.revokeObjectURL(url);
      if (Number.isFinite(seconds) && seconds > 0) done(seconds);
      else fail(new Error('This audio couldn’t be read.'));
    };
    audio.onloadedmetadata = () => end(audio.duration);
    audio.onerror = () => end(NaN);
    audio.preload = 'metadata';
    audio.src = url;
  });
}

export type TakeApi = { list: typeof listTakes; keep: typeof keepTake; remove: typeof deleteTake; upload: typeof uploadVoice; open: typeof openVoice };
const live: TakeApi = { list: listTakes, keep: keepTake, remove: deleteTake, upload: uploadVoice, open: openVoice };

export type TakeStore = ReturnType<typeof useTakes>;
export function useTakes(api: TakeApi = live) {
  const [takes, setTakes] = useState<SavedTake[]>([]);
  /** Null until we know whether takes can be saved here. */
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let here = true;
    api
      .list()
      .catch(() => ({ error: 'We could not load your saved takes.', off: undefined }))
      .then((got) => {
        if (!here) return;
        if ('takes' in got) setTakes(got.takes);
        setOn(!('error' in got && got.off));
        setError('error' in got && !got.off ? got.error : '');
      });
    return () => {
      here = false;
    };
  }, [api, turn]);
  /** Null when saved, otherwise what to tell the creator. */
  const keep = useCallback(
    async (key: string, label: string, text: string, bytes: ArrayBuffer): Promise<string | null> => {
      try {
        const [recipe, seconds] = await Promise.all([takeRecipe(key), audioSeconds(bytes)]);
        const path = await api.upload(bytes);
        const r = await api.keep({ label: label.slice(0, 80), excerpt: excerptOf(text), recipe, path, seconds });
        if ('error' in r) return r.error;
        setTakes((all) => [r.take, ...all]);
        return null;
      } catch {
        return 'This take couldn’t be saved to your account. Download it to keep it.';
      }
    },
    [api]
  );
  const remove = useCallback(
    async (id: string): Promise<string | null> => {
      const r = await api.remove(id).catch(() => ({ error: 'We could not delete this take. Try again.' }));
      if ('error' in r) return r.error;
      setTakes((all) => all.filter((t) => t.id !== id));
      return null;
    },
    [api]
  );
  return useMemo(
    () => ({ takes, on, error, keep, remove, open: api.open, reload: () => setTurn((n) => n + 1) }),
    [takes, on, error, keep, remove, api]
  );
}
