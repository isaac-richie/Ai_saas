'use client';

import { useEffect, useRef } from 'react';
import { cn } from '@/core/utils';

/**
 * Silent footage behind a card or page. It loops only while it is on screen, and stays a still
 * picture for anyone who prefers less motion or is saving data.
 */
export function LoopClip({
  src,
  poster,
  className,
}: {
  src: string;
  poster: string;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection;
    if (
      connection?.saveData ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.classList.contains('motion-reduce-user')
    )
      return;
    const watcher = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void video.play().catch(() => null);
      else video.pause();
    });
    watcher.observe(video);
    return () => watcher.disconnect();
  }, []);

  return (
    <video
      ref={ref}
      src={src}
      poster={poster}
      muted
      loop
      playsInline
      preload="none"
      aria-hidden="true"
      tabIndex={-1}
      className={cn('absolute inset-0 size-full object-cover', className)}
    />
  );
}
