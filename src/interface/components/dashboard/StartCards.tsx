import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight } from '@/interface/components/ui/icons';
import { LoopClip } from '@/interface/components/ui/LoopClip';
import { cn } from '@/core/utils';
import { QuickIdea } from './QuickIdea';

const ANIME = process.env.NEXT_PUBLIC_ANIME_STUDIO === 'true';
const MUSIC = process.env.NEXT_PUBLIC_MUSIC_VIDEO === 'true';
const REELS = ['short_film', 'travel', 'brand_film'];
const LOOKS = ['shojo', 'shonen', 'cyberpunk'];

const card =
  'group relative isolate flex min-w-0 overflow-hidden rounded-[28px] border border-white/[0.08] bg-[#111311] transition-colors duration-500 hover:border-gold-400/40';

/** Home's first question: what do you want to make? The biggest card takes the idea right there. */
export function StartCards() {
  return (
    <section aria-label="Start something" className="grid gap-4 md:gap-5 lg:grid-cols-12">
      <div className={cn(card, 'min-h-[320px] items-end md:min-h-[420px] lg:col-span-8')}>
        <LoopClip src="/home/quick.mp4" poster="/home/quick.webp" className="-z-20" />
        <span className="absolute inset-0 -z-10 bg-gradient-to-t from-[#080908] via-[#080908]/60 to-transparent" />
        <div className="w-full p-5 sm:p-8">
          <h2 className="text-[32px] leading-none font-light tracking-[-0.035em] text-[#f6f1e5] md:text-[42px]">
            Quick video
          </h2>
          <p className="mt-3 text-[15px] text-white/75">
            Type an idea, get a cinematic clip in minutes.
          </p>
          <QuickIdea />
        </div>
      </div>

      <Link
        href="/dashboard/fast-video?mode=film"
        className={cn(card, 'min-h-[240px] items-end lg:col-span-4')}
      >
        <LoopClip src="/home/film.mp4" poster="/home/film.webp" className="-z-20" />
        <span className="absolute inset-0 -z-10 bg-gradient-to-t from-[#080908] via-[#080908]/45 to-transparent" />
        <Words title="Longer film" body="Plan a few shots that tell one story." />
      </Link>

      <div
        className={cn(
          'grid gap-4 sm:grid-cols-2 md:gap-5 lg:col-span-12',
          ANIME !== MUSIC && 'lg:grid-cols-3',
          ANIME && MUSIC && 'xl:grid-cols-4'
        )}
      >
        <FanCard
          href="/dashboard/reels"
          title="Reels"
          body="Vertical videos, ready to post."
          frames={REELS.map((name) => (
            <LoopClip
              key={name}
              src={`/reels/motion/${name}.mp4`}
              poster={`/reels/samples/${name}-0.jpg`}
            />
          ))}
        />
        {ANIME && (
          <FanCard
            href="/dashboard/anime"
            title="Anime Studio"
            body="Turn a story into an animated short."
            frames={LOOKS.map((name) => (
              <Image
                key={name}
                src={`/anime/${name}.webp`}
                alt=""
                fill
                sizes="140px"
                className="object-cover"
              />
            ))}
          />
        )}
        {MUSIC && (
          <Link href="/dashboard/music" className={cn(card, 'min-h-[200px] items-end')}>
            <Image
              src="/presets/style_anamorphic_flare.jpg"
              alt=""
              fill
              sizes="(max-width: 640px) 100vw, 50vw"
              className="-z-20 object-cover transition-transform duration-[1.4s] ease-out group-hover:scale-[1.03]"
            />
            <span className="absolute inset-0 -z-10 bg-gradient-to-t from-[#080908] via-[#080908]/45 to-transparent" />
            <SoundWave />
            <Words title="Music video" body="Bring a song, get a video that sings it." />
          </Link>
        )}
        <Link
          href="/dashboard/gallery"
          className={cn(
            card,
            'min-h-[200px] items-end',
            ANIME !== MUSIC && 'sm:col-span-2 lg:col-span-1'
          )}
        >
          <Image
            src="/presets/style_golden_hour_film.jpg"
            alt=""
            fill
            sizes="(max-width: 640px) 100vw, 50vw"
            className="-z-20 object-cover object-[50%_30%] transition-transform duration-[1.4s] ease-out group-hover:scale-[1.03]"
          />
          <span className="absolute inset-0 -z-10 bg-gradient-to-t from-[#080908] via-[#080908]/45 to-transparent" />
          <Words title="My videos" body="Watch, download and share." />
        </Link>
      </div>
    </section>
  );
}

const WAVE = [30, 52, 38, 74, 46, 90, 62, 100, 70, 84, 48, 66, 36, 58, 28, 44];

/** A song's loudness, drawn across the picture. */
function SoundWave() {
  return (
    <span aria-hidden="true" className="absolute inset-x-5 top-8 flex h-14 items-center gap-[5px] sm:inset-x-7">
      {WAVE.map((height, i) => (
        <span
          key={i}
          className="bg-gold-300/80 w-[3px] rounded-full transition-transform duration-500 ease-out group-hover:scale-y-110 motion-reduce:transition-none"
          style={{ height: `${height}%` }}
        />
      ))}
    </span>
  );
}

function Words({ title, body, className }: { title: string; body: string; className?: string }) {
  return (
    <span className={cn('flex w-full items-end justify-between gap-4 p-5 sm:p-7', className)}>
      <span className="min-w-0">
        <span className="block text-[24px] leading-tight font-light tracking-[-0.03em] text-[#f6f1e5]">
          {title}
        </span>
        <span className="mt-1.5 block text-[14px] leading-snug text-white/70">{body}</span>
      </span>
      <ArrowRight className="text-gold-200 mb-1 size-5 shrink-0 transition-transform duration-300 group-hover:translate-x-1" />
    </span>
  );
}

/** Three upright frames fanned like prints on a table; they spread a little when pointed at. */
function FanCard({
  href,
  title,
  body,
  frames,
}: {
  href: string;
  title: string;
  body: string;
  frames: ReactNode[];
}) {
  return (
    <Link href={href} className={cn(card, 'min-h-[200px] flex-col')}>
      <span aria-hidden="true" className="relative mx-auto mt-6 h-[150px] w-[270px] max-w-full">
        {frames.map((frame, i) => (
          <span
            key={i}
            className={cn(
              'absolute top-0 left-1/2 h-[190px] w-[108px] overflow-hidden rounded-2xl bg-[#1a1c19] shadow-[0_18px_40px_-12px_#000] transition-transform duration-500 ease-out',
              [
                '-translate-x-[112%] translate-y-4 -rotate-6 group-hover:-translate-x-[120%]',
                'z-10 -translate-x-1/2 group-hover:-translate-y-1.5',
                'translate-x-[12%] translate-y-4 rotate-6 group-hover:translate-x-[20%]',
              ][i]
            )}
          >
            {frame}
          </span>
        ))}
      </span>
      <span className="relative z-20 mt-auto block w-full bg-gradient-to-t from-[#111311] from-60% to-transparent pt-8">
        <Words title={title} body={body} />
      </span>
    </Link>
  );
}
