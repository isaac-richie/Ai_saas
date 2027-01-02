'use client';

import { useMemo, useState } from 'react';
import { FastVideoStudio } from '@/interface/components/fast-video/FastVideoStudio';
import { VisioAgent } from '@/interface/components/visio/VisioAgent';
import { createVideoShow } from '@/interface/components/visio/create-video-show';

import { conversationDelay } from '@/interface/components/visio/turn-taking';
import type { listen } from '@/interface/components/visio/speech';

// A deterministic microphone substitute for testing the real panel without recording anyone.
const sample: typeof listen = (_, listener) => {
  let ended = false;
  let held = listener.manual;
  let tick = 0;
  const words = 'Make a quick video of a fox running through snow'.split(' ');
  const finish = () => {
    if (ended) return;
    ended = true;
    clearInterval(timer);
    listener.onLevel(0);
    listener.onDone(listener.kind === 'answer' ? { error: 'silent' } : { text: words.join(' ') });
  };
  const timer = setInterval(() => {
    tick++;
    if (listener.kind === 'answer') {
      if (tick >= 60) finish();
      return;
    }
    const elapsed = (tick - words.length * 5) * 75;
    listener.onLevel(elapsed > 0 ? 0 : 0.15 + Math.abs(Math.sin(tick * .4)) * .7);
    if (elapsed <= 0 && tick % 5 === 0) listener.onInterim(words.slice(0, tick / 5).join(' '));
    if (!held && elapsed >= 0) {
      const remaining = conversationDelay(!!listener.extraPause, listener.quick, words.join(' ')) - elapsed;
      if (remaining <= 0) return finish();
      listener.onCountdown?.(Math.ceil(remaining / 1000));
    }
    if (tick >= 600) finish();
  }, 75);
  listener.onReady?.();
  return { finish, hold() { held = true; }, cancel() { ended = true; clearInterval(timer); } };
};

const outOfCredits: typeof listen = (_, listener) => {
  const timer = setTimeout(() => listener.onDone({ error: 'quota' }), 200);
  return { finish() {}, cancel() { clearTimeout(timer); } };
};

export function DevVisio({ demo = false, quota = false }: { demo?: boolean; quota?: boolean }) {
  const [page, setPage] = useState<'home' | 'create'>('home');

  const show = useMemo(() => createVideoShow({
    // The real menu item, without leaving the demo for the signed-in page.
    openCreate: () => setPage('create'),
    // Acted out: the real button is never clicked here, so nothing is generated or charged.
    submit: async () => {
      await new Promise((resolve) => setTimeout(resolve, 3200));
      return { line: 'Your video is ready.', video: '/reels/motion/short_film.mp4', note: 'Sample clip for this demo. In the real version, your own video plays here.' };
    },
  }), []);

  return (
    <div className="workspace-page workspace-fast mx-auto max-w-6xl px-4 py-6 md:px-8">
      {/* No account here, so Create's sign-in notices would only distract from the demo. */}
      <style>{'[data-sonner-toaster]{display:none}'}</style>
      {page === 'home' ? (
        <div className="max-w-xl py-[12vh]">
          <h1 className="text-balance text-[40px] font-light leading-[1.05] tracking-[-0.03em] text-white sm:text-[60px]">Say it. Visio makes it.</h1>
          <p className="mt-5 text-[16px] leading-relaxed text-[#B0B8C4]">{demo ? 'Sample audio levels and transcript. Tap the microphone to rehearse without recording.' : 'Tap the glowing microphone and tell Visio what you want to see.'}</p>
        </div>
      ) : (
        <FastVideoStudio projects={[]} />
      )}
      <VisioAgent userId="visio-demo" show={show} idea="make me a fast video of a woman running" listenWith={demo ? "studio" : "browser"} capture={quota ? outOfCredits : demo ? sample : undefined} />
    </div>
  );
}
