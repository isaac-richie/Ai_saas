'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Film, LayoutGrid, Scissors } from '@/interface/components/ui/icons';
import type { EditableWork } from '@/core/actions/editor-hub';
import { SIMPLE_STUDIO } from '@/core/config/studio-navigation';

const KIND = {
  film: { label: 'Film', icon: Film },
  storyboard: { label: 'Storyboard', icon: LayoutGrid },
  edit: { label: 'Edit', icon: Scissors },
} as const;

export function EditList({ work }: { work: EditableWork[] }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const matches = work.filter(item => (item.title + ' ' + KIND[item.kind].label).toLowerCase().includes(term));
  return (
    <section aria-label="My edits" className="space-y-5 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[22px] text-ink-1">My edits</h2>
        {SIMPLE_STUDIO && work.length > 1 && (
          <input type="search" aria-label="Search edits" placeholder="Search by title or type"
            className="min-h-11 w-full rounded-xl border border-line bg-ground-1 px-4 text-base sm:w-72"
            value={query} onChange={event => setQuery(event.target.value)} />
        )}
      </div>
      {!matches.length && <p role="status" className="text-quiet">No matching edits. <button type="button" className="underline" onClick={() => setQuery('')}>Clear search</button></p>}
      <ul className="grid grid-cols-1 gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
        {matches.map(item => <WorkCard key={item.projectId} item={item} />)}
      </ul>
    </section>
  );
}

function WorkCard({ item }: { item: EditableWork }) {
  const kind = KIND[item.kind];
  const Icon = kind.icon;
  return (
    <li className="min-w-0">
      <Link href={`/dashboard/editor?project=${item.projectId}`} className="group block">
        <div className="relative aspect-video overflow-hidden rounded-xl bg-ground-1 transition-colors group-hover:bg-ground-2">
          {item.previewUrl ? (
            <video src={`${item.previewUrl}#t=0.5`} muted playsInline preload="metadata" className="size-full object-cover" />
          ) : (
            <div className="grid size-full place-items-center text-faint"><Icon className="size-8" strokeWidth={1.4} /></div>
          )}
        </div>
        <div className="pt-3">
          <p className="truncate text-[15px] font-semibold text-ink-1">{item.title}</p>
          <p className="mt-0.5 text-[14px] text-quiet">
            {kind.label}{item.clipCount ? ` · ${item.clipCount} finished shot${item.clipCount === 1 ? '' : 's'}` : ''}
          </p>
        </div>
      </Link>
    </li>
  );
}
