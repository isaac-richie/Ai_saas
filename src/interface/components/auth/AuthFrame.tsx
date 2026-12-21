import type { ReactNode } from 'react';
import Link from 'next/link';
import { AnimatedBrandMark } from '@/interface/components/branding/AnimatedBrandMark';
import { LoopClip } from '@/interface/components/ui/LoopClip';

/** Every sign-in page: one quiet column for the form beside a single moving shot. */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="cinema-site grid min-h-svh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section className="relative z-10 flex min-w-0 flex-col px-6 pb-8 sm:px-10 lg:px-14 lg:py-10">
        <header className="flex h-24 shrink-0 items-center lg:h-12">
          <Link href="/" className="cinema-brand" aria-label="Visiowave Studios home">
            <AnimatedBrandMark />
            <span>
              VISIOWAVE<small>STUDIOS</small>
            </span>
          </Link>
        </header>
        {/* On phones the shot sits behind the logo and fades into the page. */}
        <div className="h-[clamp(20px,9svh,90px)] shrink-0 lg:hidden" aria-hidden="true" />
        <div className="lux-rise mx-auto my-auto w-full max-w-[400px] py-6 lg:py-12">
          {children}
        </div>
        <footer className="mx-auto flex w-full max-w-[400px] gap-6 text-[13px] text-white/50">
          <Link href="/terms" className="py-2 transition-colors hover:text-white">
            Terms
          </Link>
          <Link href="/privacy" className="py-2 transition-colors hover:text-white">
            Privacy
          </Link>
        </footer>
      </section>
      <aside className="absolute inset-x-0 top-0 h-[42svh] overflow-hidden lg:sticky lg:inset-auto lg:top-0 lg:h-svh lg:p-4">
        <div className="relative size-full overflow-hidden lg:rounded-[28px]">
          <LoopClip src="/home/film.mp4" poster="/home/film.webp" className="object-[50%_30%]" />
          <div className="absolute inset-0 bg-gradient-to-b from-[#0b0c0b]/55 via-[#0b0c0b]/60 to-[#0b0c0b] lg:from-transparent lg:via-transparent lg:to-[#0b0c0b]/80" />
          <p className="absolute right-10 bottom-10 left-10 hidden text-[clamp(30px,3vw,46px)] leading-[1.12] font-light tracking-[-0.035em] text-balance text-[#f6f1e5] lg:block">
            Every story needs a <span className="lux-serif text-gold-200">first frame.</span>
          </p>
        </div>
      </aside>
    </div>
  );
}
