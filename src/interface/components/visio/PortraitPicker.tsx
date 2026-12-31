'use client';
import { useState } from 'react';
import { getCreativeMemory, type MemoryCast } from '@/core/actions/creative-memory';
import { sampleReference } from '../fast-video/clip-frames';

export function PortraitPicker({
  images,
  change,
  loading,
  setLoading,
}: {
  images: string[];
  change: (images: string[]) => void;
  loading: boolean;
  setLoading: (on: boolean) => void;
}) {
  const [cast, setCast] = useState<MemoryCast[]>([]);
  const [message, setMessage] = useState('');
  async function load() {
    setLoading(true);
    try {
      const result = await getCreativeMemory();
      setCast(result.data?.cast ?? []);
      setMessage(
        result.error ??
          (result.data?.cast.length
            ? ''
            : 'No saved portraits. Remember a cast member in Reels or choose an image here.')
      );
    } catch {
      setMessage('Could not load cast. Please retry.');
    } finally {
      setLoading(false);
    }
  }
  async function add(url: string, local = false) {
    setLoading(true);
    try {
      const image = await sampleReference(url, AbortSignal.timeout(15000));
      if (images.includes(image)) return setMessage('That portrait is already selected.');
      change([...images, image]);
      setMessage('');
    } catch {
      setMessage('Could not read the portrait. Try a different image.');
    } finally {
      if (local) URL.revokeObjectURL(url);
      setLoading(false);
    }
  }
  return (
    <fieldset className="mt-3 space-y-2" disabled={loading}>
      <legend>Character references · {images.length}/2</legend>
      {images.map((src, i) => (
        <div key={i} className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="h-14 w-12 object-contain" alt="" src={src} />
          Design {i + 1}
          <button
            type="button"
            className="underline"
            onClick={() => change(images.filter((_, j) => i !== j))}
          >
            Remove
          </button>
        </div>
      ))}
      {images.length < 2 && (
        <>
          <div className="flex gap-3">
            <button type="button" className="underline" onClick={load}>
              Saved cast
            </button>
            <label className="cursor-pointer underline focus-within:ring">
              Choose image
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  if (
                    file.size > 12 * 1024 * 1024 ||
                    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
                  )
                    return setMessage('Choose a PNG, JPEG or WebP up to 12 MB.');
                  void add(URL.createObjectURL(file), true);
                }}
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            {cast.map((c) => (
              <button type="button" key={c.id} onClick={() => add(c.url)}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="h-14 w-12 object-contain" src={c.url} alt="" />
                {c.name}
              </button>
            ))}
          </div>
        </>
      )}
      {(loading || message) && <p role="status">{loading ? 'Loading…' : message}</p>}
    </fieldset>
  );
}
