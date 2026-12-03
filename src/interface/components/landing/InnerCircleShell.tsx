import Link from 'next/link';
import { LINK_SAFETY_NOTICE, STATUS_NOTICE } from '@/core/config/story-builder';
import styles from '@/app/inner-circle/inner-circle.module.css';

/** The plain frame for the Inner Circle's smaller pages: confirm, rules, guide, referrals. */
export function InnerCircleShell({ eyebrow, title, children, wide = false }: {
  eyebrow: string;
  title: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <main className={styles.page}>
      <div className={styles.backdrop} aria-hidden="true">
        <div className={styles.shade} />
        <div className={styles.grain} />
      </div>
      <div className={`relative z-10 mx-auto flex min-h-svh w-full flex-col px-4 sm:px-8 ${wide ? 'max-w-3xl' : 'max-w-xl'}`}>
        <header className="flex h-20 items-center">
          <Link href="/inner-circle" className="text-[13px] font-semibold tracking-[0.14em] text-[var(--ic-paper)] hover:text-white">
            VISIOWAVE <span className="font-normal text-white/50">/ Inner Circle</span>
          </Link>
        </header>
        <section className={`${styles.card} p-6 sm:p-10`}>
          <p className="text-[11px] uppercase tracking-[0.28em] text-[var(--ic-gold)]">{eyebrow}</p>
          <h1 className="mt-3 text-[28px] font-medium leading-tight tracking-[-0.01em] sm:text-[34px]">{title}</h1>
          <div className="mt-5 space-y-4 text-[15px] leading-relaxed text-[var(--ic-muted)]">{children}</div>
        </section>
        <InnerCircleNotices />
      </div>
    </main>
  );
}

/** Required on every page of this flow (brief, section 12). */
export function InnerCircleNotices() {
  return (
    <footer className="mt-auto space-y-2 border-t border-white/[0.07] py-8 text-[13px] leading-relaxed text-white/55">
      <p>{STATUS_NOTICE}</p>
      <p>{LINK_SAFETY_NOTICE}</p>
      <nav aria-label="Legal" className="flex flex-wrap gap-5 pt-2">
        <Link href="/inner-circle/rules" className="hover:text-white">Referral rules</Link>
        <Link href="/inner-circle/story-builder" className="hover:text-white">Install guide</Link>
        <Link href="/privacy" className="hover:text-white">Privacy</Link>
        <Link href="/terms" className="hover:text-white">Terms</Link>
      </nav>
    </footer>
  );
}
