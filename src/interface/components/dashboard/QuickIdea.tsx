'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight } from '@/interface/components/ui/icons';
import { FAST_TRACK_HANDOFF_KEY } from '@/core/config/handoff';

const IDEAS = [
  'A neon car chase in the rain',
  'Waves crashing under a lighthouse',
  'Steam off a black coffee',
];

/** Type an idea on Home and arrive in Create with it filled in. Nothing is made until they press Generate there. */
export function QuickIdea() {
  const router = useRouter();
  const [idea, setIdea] = useState('');
  function go(text: string) {
    try {
      if (text.trim()) sessionStorage.setItem(FAST_TRACK_HANDOFF_KEY, text.trim());
    } catch {
      // Storage blocked: Create opens empty.
    }
    router.push('/dashboard/fast-video');
  }
  return (
    <div className="mt-6 w-full max-w-[560px]">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          go(idea);
        }}
        className="focus-within:border-gold-300/70 flex items-center gap-2 rounded-[20px] border border-white/15 bg-black/45 p-1.5 backdrop-blur-md transition-colors"
      >
        <input
          aria-label="Describe your video"
          placeholder="Describe your video…"
          maxLength={2000}
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          className="h-12 min-w-0 flex-1 !border-0 !bg-transparent px-4 text-base text-white !shadow-none outline-none placeholder:text-white/55"
        />
        <button
          type="submit"
          className="bg-gold-300 hover:bg-gold-200 flex h-12 shrink-0 items-center gap-2 rounded-2xl px-5 text-[15px] font-medium text-[#1a160e] transition-colors"
        >
          Create
          <ArrowRight className="size-4 max-sm:hidden" />
        </button>
      </form>
      <div className="mt-3 hidden flex-wrap gap-x-5 gap-y-1 md:flex">
        {IDEAS.map((text) => (
          <button
            key={text}
            type="button"
            onClick={() => setIdea(text)}
            className="hover:text-gold-200 min-h-8 text-left text-[13px] text-white/65 transition-colors"
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
