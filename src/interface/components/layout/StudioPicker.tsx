'use client';

import Link from 'next/link';
import { SquaresFour } from '@phosphor-icons/react';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '../ui/dialog';
import { STUDIO_LINKS } from './nav-items';
import { LookSwitch } from './LookSwitch';

export function StudioPicker() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" data-tour="studios" className="inline-flex min-h-11 items-center gap-2 rounded-xl px-2 text-sm font-medium text-ink-1 hover:bg-white/5">
          <SquaresFour className="size-5 text-gold-300" weight="duotone" aria-hidden />
          Studios
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] max-w-xl overflow-y-auto border-line bg-ground-1 p-5 text-ink-1">
        <DialogTitle>Choose a studio</DialogTitle>
        <DialogDescription className="sr-only">Open a creative workspace</DialogDescription>
        <div className="grid gap-1 sm:grid-cols-2">
          {STUDIO_LINKS.map(({ href, name, hint, icon: Icon }) => (
            <DialogClose asChild key={href}>
              <Link href={href} className="flex items-center gap-3 rounded-xl px-3 py-2.5 hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-gold-300">
                <Icon weight="duotone" className="size-6 shrink-0 text-gold-300" aria-hidden />
                <span className="text-sm font-medium">{name}<span className="block text-xs font-normal text-quiet">{hint}</span></span>
              </Link>
            </DialogClose>
          ))}
        </div>
        <div className="flex items-center justify-between border-t border-line text-sm text-quiet md:hidden">Accent colour<LookSwitch /></div>
      </DialogContent>
    </Dialog>
  );
}
