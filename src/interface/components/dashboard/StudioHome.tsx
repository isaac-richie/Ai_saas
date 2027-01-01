'use client';

import Link from 'next/link';
import Image from 'next/image';
import { ArrowUpRight } from '@phosphor-icons/react';
import { CREATE_PATHS } from '@/core/config/studio-navigation';
import { STUDIO_LINKS } from '../layout/nav-items';
import { QuickIdea } from './QuickIdea';

const featured = [
  { href: '/dashboard/reels', name: 'Reels', image: '/reels/samples/travel-0.jpg' },
  { href: CREATE_PATHS.ads, name: 'Ads & UGC', image: '/reels/samples/product_demo-0.jpg' },
  { href: '/dashboard/anime', name: 'Anime', image: '/anime/shonen.webp' },
  { href: CREATE_PATHS.film, name: 'Longer film', image: '/home/film.webp' },
].filter(item => STUDIO_LINKS.some(link => link.href === item.href));

export function StudioHome() {
  return (
    <section aria-labelledby="studio-home-title" className="mx-auto max-w-5xl">
      <h1 id="studio-home-title" className="mb-5 text-balance text-[28px] font-medium leading-tight tracking-[-0.035em] text-ink-1 md:mb-7 md:text-[40px]">
        What do you want to make?
      </h1>
      <QuickIdea />
      <h2 className="mb-4 mt-8 text-lg font-medium text-ink-1 md:mt-10">Explore studios</h2>
      <div className={`grid grid-cols-2 gap-3 sm:gap-4 ${featured.length === 4 ? 'md:grid-cols-4' : 'md:grid-cols-3'}`}>
        {featured.map(({ href, name, image }) => (
          <Link key={href} href={href} className="group relative isolate flex aspect-[1.4] min-h-28 items-end overflow-hidden rounded-2xl bg-ground-1 p-3 text-white focus-visible:ring-2 focus-visible:ring-gold-300 sm:p-4">
            <Image src={image} fill sizes="(max-width: 767px) 45vw, 260px" alt="" className="-z-20 object-cover motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-105" />
            <span className="absolute inset-0 -z-10 bg-gradient-to-t from-black/90 via-black/25 to-transparent" />
            <span className="flex w-full items-center justify-between gap-1 font-semibold tracking-tight">{name}<ArrowUpRight aria-hidden className="size-4 shrink-0" /></span>
          </Link>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
        {STUDIO_LINKS.filter(({ href }) => href !== CREATE_PATHS.quick && !featured.some(item => item.href === href)).map(({ name, href, icon: Icon }) => (
          <Link key={href} href={href} className="inline-flex min-h-11 items-center gap-2 text-sm text-ink-2 hover:text-gold-200">
            <Icon className="size-5 text-gold-300" weight="duotone" aria-hidden />{name}
          </Link>
        ))}
      </div>
    </section>
  );
}
