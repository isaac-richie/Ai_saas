'use client';

import { useRef, useEffect, type ReactNode } from 'react';
import { CaretDown } from '@phosphor-icons/react';
import { SIMPLE_STUDIO } from '@/core/config/studio-navigation';

/** Leave controls mounted so closing the disclosure never interrupts an upload. */
export function StudioOptions({ title, summary, attention, children }: {
  title: string; summary?: string; attention?: boolean; children: ReactNode;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (attention && details.current) details.current.open = true;
  }, [attention]);
  if (!SIMPLE_STUDIO) return <>{children}</>;
  return (
    <details
      className="studio-options group/options min-w-0 border-y border-line"
      ref={details}
    >
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 py-2 text-sm text-ink-1 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">{title}</span>
        {summary && <span className="max-w-[45%] truncate text-xs text-quiet">{summary}</span>}
        <CaretDown className="size-4 shrink-0 text-gold-300 group-open/options:rotate-180" aria-hidden />
      </summary>
      <div className="min-w-0 space-y-4 pb-4 pt-2">{children}</div>
    </details>
  );
}
