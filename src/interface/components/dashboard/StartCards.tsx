import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from '@/interface/components/ui/icons';
import { LoopClip } from '@/interface/components/ui/LoopClip';
import { QuickIdea } from './QuickIdea';

const ANIME = process.env.NEXT_PUBLIC_ANIME_STUDIO === 'true';
const MUSIC = process.env.NEXT_PUBLIC_MUSIC_VIDEO === 'true';

type Studio = { href: string; title: string; body: string; shape: number; picture: ReactNode };

const still = (src: string) => (
  <Image src={src} alt="" fill sizes="(max-width: 640px) 50vw, 300px" className="object-cover" />
);

/** Each studio is shown in the shape it makes: a wide film, a square song, an upright story. */
const STUDIOS: Studio[] = [
  {
    href: '/dashboard/fast-video?mode=film',
    title: 'Longer film',
    body: 'A few shots that tell one story',
    shape: 16 / 9,
    picture: <LoopClip src="/home/film.mp4" poster="/home/film.webp" />,
  },
  ...(MUSIC
    ? [{ href: '/dashboard/music', title: 'Music video', body: 'Bring a song and a face', shape: 1, picture: still('/music/block.webp') }]
    : []),
  ...(ANIME
    ? [{ href: '/dashboard/anime', title: 'Anime', body: 'Your story, animated', shape: 3 / 4, picture: still('/anime/shonen.webp') }]
    : []),
  {
    href: '/dashboard/reels',
    title: 'Reels',
    body: 'Ready to post',
    shape: 9 / 16,
    picture: <LoopClip src="/reels/motion/travel.mp4" poster="/reels/samples/travel-0.jpg" />,
  },
];

const MORE = [
  { href: '/dashboard/voice', title: 'Voice', body: 'Read a script, or create a voice' },
  { href: '/dashboard/mimic', title: 'Mimic', body: 'Perform it, then change who is in it' },
  { href: '/dashboard/edit', title: 'Edit', body: 'Cut your own clips together' },
  { href: '/dashboard/gallery', title: 'My videos', body: 'Watch, download and share' },
];

const wide = (studios: Studio[]) => studios.reduce((sum, { shape }) => sum + shape, 0);

/** Home's first question: what do you want to make? The idea box comes first, then the studios. */
export function StartCards() {
  const rows = [STUDIOS.slice(0, 2), STUDIOS.slice(2)].filter((row) => row.length);
  return (
    <section aria-label="Start something">
      <QuickIdea />
      {/* Pictures in a row share one height because each is as wide as its shape. Phones get two rows. */}
      <div className="mt-10 flex gap-3.5 max-sm:mt-8 max-sm:flex-col max-sm:gap-6">
        {rows.map((row, i) => (
          <div
            key={i}
            className="flex min-w-0 gap-3.5 max-sm:flex-none!"
            style={{ flex: `${wide(row)} 1 ${(row.length - 1) * 14}px` }}
          >
            {row.map(({ href, title, body, shape, picture }) => (
              <Link key={href} href={href} className="group min-w-0" style={{ flex: `${shape} 1 0px` }}>
                <span className="relative block overflow-hidden rounded-lg bg-ground-1" style={{ aspectRatio: shape }}>
                  <span className="absolute inset-0 transition-transform duration-[400ms] ease-out group-hover:scale-[1.03] motion-reduce:transition-none">
                    {picture}
                  </span>
                </span>
                <span className="mt-3 block text-[15px] font-semibold text-ink-1">{title}</span>
                <span className="mt-0.5 block text-[14px] leading-snug text-quiet max-sm:hidden">{body}</span>
              </Link>
            ))}
          </div>
        ))}
      </div>
      <ul className="mt-10 border-t border-white/10">
        {MORE.map(({ href, title, body }) => (
          <li key={href} className="border-b border-white/10">
            <Link href={href} className="group flex min-h-14 items-center gap-4 text-[15px]">
              <span className="w-24 shrink-0 font-semibold text-ink-1 sm:w-40">{title}</span>
              <span className="min-w-0 flex-1 text-quiet">{body}</span>
              <ArrowRight className="group-hover:text-gold-400 size-4 shrink-0 text-quiet transition-colors" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
