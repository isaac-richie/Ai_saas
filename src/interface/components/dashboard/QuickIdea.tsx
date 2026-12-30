'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FAST_TRACK_HANDOFF_KEY, FILM_HANDOFF_KEY } from '@/core/config/handoff';
import { TalkButton } from '@/interface/components/visio/TalkButton';

const IDEAS = [
  'A neon car chase in the rain',
  'Waves crashing under a lighthouse',
  'Steam off a black coffee',
];
const KINDS = [
  { id: 'quick', label: 'Quick video', short: 'Quick' },
  { id: 'film', label: 'Longer film', short: 'Film' },
] as const;

/** Type an idea on Home and arrive in Create with it filled in. Nothing is made until they press Generate there. */
export function QuickIdea() {
  const router = useRouter();
  const [idea, setIdea] = useState('');
  const [kind, setKind] = useState<(typeof KINDS)[number]['id']>('quick');
  function go() {
    const film = kind === 'film';
    try {
      if (idea.trim() && film) sessionStorage.setItem(FILM_HANDOFF_KEY, idea.trim());
      else if (idea.trim()) sessionStorage.setItem(FAST_TRACK_HANDOFF_KEY, idea.trim());
    } catch {
      // Storage blocked: Create opens empty.
    }
    router.push(film ? '/dashboard/fast-video?mode=film' : '/dashboard/fast-video');
  }
  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
        className="focus-within:border-gold-400 rounded-xl border border-transparent bg-ground-1 transition-colors"
      >
        <textarea
          aria-label="Describe your video"
          placeholder="Describe your video…"
          maxLength={2000}
          rows={2}
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            go();
          }}
          className="block w-full resize-none !border-0 !bg-transparent px-5 pt-5 pb-2 text-[17px] leading-snug text-ink-1 !shadow-none !outline-none placeholder:text-quiet sm:px-6 md:text-[20px]"
        />
        <div className="flex items-center gap-1 p-3">
          <div role="radiogroup" aria-label="What to make" className="flex gap-1">
            {KINDS.map(({ id, label, short }) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={kind === id}
                aria-label={label}
                onClick={() => setKind(id)}
                className="min-h-11 rounded-lg px-3 text-[14px] text-quiet transition-colors hover:text-ink-1 aria-checked:bg-ground-2 aria-checked:text-ink-1"
              >
                <span className="sm:hidden">{short}</span>
                <span className="max-sm:hidden">{label}</span>
              </button>
            ))}
          </div>
          <div className="ml-auto flex gap-1">
            <TalkButton />
            <button
              type="submit"
              className="bg-gold-400 hover:bg-gold-300 min-h-11 rounded-lg px-5 text-[15px] font-semibold text-on-gold transition-colors"
            >
              Create
            </button>
          </div>
        </div>
      </form>
      <div className="mt-3 flex flex-wrap gap-x-6 max-sm:hidden">
        {IDEAS.map((text) => (
          <button
            key={text}
            type="button"
            onClick={() => setIdea(text)}
            className="min-h-9 text-left text-[14px] text-quiet transition-colors hover:text-ink-1"
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
