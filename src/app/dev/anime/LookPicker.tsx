'use client';

import Image from 'next/image';
import { useId, useState } from 'react';
import { LOOKS, lookOf } from '@/core/services/anime/looks';

export default function LookPicker({
  value,
  onChange,
  empty,
  disabled,
}: {
  value: string;
  onChange: (text: string, chosen: boolean) => void;
  empty: string;
  disabled?: boolean;
}) {
  const group = useId();
  const selected = lookOf(value);
  const active = LOOKS.find((l) => l.id === selected?.id);
  const [own, setOwn] = useState('');
  return (
    <fieldset disabled={disabled} className="@container min-w-0">
      <legend className="mb-3 font-semibold">Art direction</legend>
      <div className="grid snap-x auto-cols-[42%] grid-flow-col gap-3 overflow-x-auto pb-2 @min-[360px]:grid-flow-row @min-[360px]:grid-cols-4">
        {LOOKS.map((l) => (
          <label
            key={l.id}
            className="group relative cursor-pointer snap-start has-disabled:cursor-default"
          >
            <input
              type="radio"
              className="peer sr-only"
              name={group}
              checked={active?.id === l.id}
              onChange={() => {
                if (!active) setOwn(value);
                onChange(l.text, true);
              }}
            />
            <span className="relative block aspect-[3/4] max-h-[clamp(120px,19vh,192px)] overflow-hidden rounded-xl border-2 border-white/10 peer-checked:border-[#f2cd91] peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-4 peer-focus-visible:outline-amber-100">
              <Image
                src={'/anime/' + l.id + '.webp'}
                fill
                unoptimized
                alt=""
                className="object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105"
              />
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/75 to-transparent px-1.5 pt-9 pb-2">
                <span className="block text-xs font-semibold text-white @min-[510px]:text-sm">
                  {l.name}
                </span>
                <span className="hidden text-xs text-white/80 @min-[520px]:block">{l.hint}</span>
              </span>
              {active?.id === l.id && (
                <span
                  aria-hidden
                  className="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-[#f2cd91] font-bold text-black"
                >
                  ✓
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
      <div className="mt-1 flex items-start justify-between gap-3 text-sm">
        <p className="text-white/70" aria-live="polite">
          {active
            ? active.text.slice(active.name.length + 2)
            : selected
              ? 'Saved style · ' + selected.name
              : 'Describe your own look'}
        </p>
        {active && (
          <button
            type="button"
            className="shrink-0 text-amber-200 underline underline-offset-4"
            onClick={() => onChange(own, true)}
          >
            Custom style
          </button>
        )}
      </div>
      {!active && (
        <>
          <input
            className="mt-2 w-full rounded-xl border border-white/15 bg-[#12141b] px-4 py-3 text-base text-white"
            aria-label="Describe the drawing style"
            maxLength={150}
            placeholder="Fine ink lines, soft shading"
            value={value}
            onChange={(e) => onChange(e.target.value, false)}
          />
          {!value.trim() && <p className="mt-1 text-sm text-white/60">{empty}</p>}
        </>
      )}
    </fieldset>
  );
}
