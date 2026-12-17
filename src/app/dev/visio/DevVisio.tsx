'use client';

import { useMemo, useState } from 'react';
import { FastVideoStudio } from '@/interface/components/fast-video/FastVideoStudio';
import { VisioAgent } from '@/interface/components/visio/VisioAgent';
import { createVideoShow } from '@/interface/components/visio/create-video-show';

export function DevVisio() {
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
          <p className="mt-5 text-[16px] leading-relaxed text-[#B0B8C4]">Tap the glowing microphone and tell Visio what you want to see.</p>
        </div>
      ) : (
        <FastVideoStudio projects={[]} />
      )}
      <VisioAgent show={show} idea="make me a fast video of a woman running" listenWith="browser" />
    </div>
  );
}
