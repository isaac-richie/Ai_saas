import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { Clapperboard, Film, MessageSquareQuote, Sparkles } from '@/interface/components/ui/icons';
import { AnimatedBrandMark } from '@/interface/components/branding/AnimatedBrandMark';
import { InnerCircleForm, type Joined } from '@/interface/components/landing/InnerCircleForm';
import { InnerCircleShowcase } from '@/interface/components/landing/InnerCircleShowcase';
import { InnerCircleNotices } from '@/interface/components/landing/InnerCircleShell';
import { createAdminClient, hasSupabaseAdminEnv } from '@/infrastructure/supabase/admin';
import { getAppBaseUrl } from '@/core/utils/app-url';
import { innerCircleLinks, normalizeReferralCode } from '@/core/services/story-builder';
import { hasBetaInterest, INNER_CIRCLE_SESSION_COOKIE, sessionSignup } from '@/core/services/inner-circle-session';
import { LATEST_KIT_PATH, WELCOME_BACK_MESSAGE } from '@/core/config/story-builder';
import styles from './inner-circle.module.css';

export const dynamic = 'force-dynamic';

const TITLE = 'Free Story Builder starter kit';
const DESCRIPTION =
  'Turn an idea into a story, one locked visual style, character sheets and a video prompt for every shot. Free from the Visiowave Inner Circle.';

export const metadata: Metadata = {
  metadataBase: new URL(getAppBaseUrl()),
  title: { absolute: `${TITLE} · Visiowave Studios` },
  description: DESCRIPTION,
  alternates: { canonical: '/inner-circle' },
  openGraph: {
    type: 'website',
    siteName: 'Visiowave Studios',
    title: TITLE,
    description: DESCRIPTION,
    url: '/inner-circle',
  },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION },
  robots: { index: false, follow: false },
};

/** The list size is shown only once it reads as momentum, never as a small number. */
const SHOW_COUNT_FROM = 100;

async function waitlistSize(): Promise<number | null> {
  if (!hasSupabaseAdminEnv()) return null;
  try {
    const { count } = await createAdminClient()
      .from('inner_circle_waitlist')
      .select('id', { count: 'exact', head: true });
    return count ?? null;
  } catch {
    return null;
  }
}

/**
 * The browser a person signed up in gets its success message back on any visit: their referral link
 * and a download that always fetches the latest kit (change request, sections 03 and 05).
 */
async function restoredSignup(): Promise<Joined | null> {
  if (!hasSupabaseAdminEnv()) return null;
  try {
    const db = createAdminClient();
    const person = await sessionSignup(db, (await cookies()).get(INNER_CIRCLE_SESSION_COOKIE)?.value);
    if (!person) return null;
    return {
      isNew: false,
      authorised: true,
      message: WELCOME_BACK_MESSAGE,
      referralUrl: innerCircleLinks(getAppBaseUrl(), { referralCode: person.referral_code }).referral,
      downloadUrl: LATEST_KIT_PATH,
      betaInterest: await hasBetaInterest(db, person.id),
    };
  } catch {
    return null;
  }
}

const PERKS = [
  {
    icon: Clapperboard,
    title: 'Works with the AI you already use',
    body: 'Install it in ChatGPT or Claude and plan a whole film, shot by shot.',
  },
  {
    icon: Film,
    title: 'The same look in every shot',
    body: 'One locked visual style and character sheets keep your story consistent.',
  },
  {
    icon: MessageSquareQuote,
    title: 'Refer friends, win beta access',
    body: 'The person with the most confirmed referrals will be given beta access to Visiowave.',
  },
];

export default async function InnerCirclePage({ searchParams }: { searchParams: Promise<{ ref?: string; next?: string }> }) {
  const params = await searchParams;
  const referredByCode = normalizeReferralCode(params.ref);
  const [size, restored] = await Promise.all([waitlistSize(), restoredSignup()]);
  const showSize = size !== null && size >= SHOW_COUNT_FROM;

  return (
    <main className={styles.page}>
      <div className={styles.backdrop} aria-hidden="true">
        <div className={styles.plate} />
        <div className={styles.shade} />
        <div className={styles.grain} />
      </div>

      <div className="relative z-10 mx-auto flex min-h-svh w-full max-w-6xl flex-col px-4 sm:px-8">
        <header className={`${styles.rise} flex h-20 items-center justify-between gap-4 sm:h-24`} style={{ ['--i' as string]: 0 }}>
          {/* Private beta: no way from here into the rest of the site. */}
          <div className="inline-flex items-center gap-3" aria-label="Visiowave Studios">
            <AnimatedBrandMark />
            <span className="text-[13px] font-semibold leading-tight tracking-[0.14em] text-[var(--ic-paper)]">
              VISIOWAVE
              <small className="block text-[11px] font-normal tracking-[0.46em] text-white/60">STUDIOS</small>
            </span>
          </div>
          <span className="inline-flex items-center gap-2.5 rounded-full border border-[var(--ic-line)] bg-black/30 px-3.5 py-2 text-[11px] uppercase tracking-[0.16em] text-[var(--ic-gold-soft)] backdrop-blur">
            <span className={styles.live} aria-hidden="true" />
            Free starter kit
          </span>
        </header>

        <div className="grid flex-1 items-center gap-10 py-6 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16 lg:py-12">
          <section className="min-w-0 max-w-xl">
            <p className={`${styles.rise} text-[11px] uppercase tracking-[0.28em] text-[var(--ic-gold)]`} style={{ ['--i' as string]: 1 }}>
              Visiowave Inner Circle
            </p>
            <h1
              className={`${styles.rise} mt-4 text-[44px] font-medium leading-[0.98] tracking-[-0.02em] sm:text-6xl lg:text-7xl`}
              style={{ ['--i' as string]: 2 }}
            >
              Free Story Builder
              <span className={`${styles.serif} mt-1 block text-[var(--ic-gold-soft)]`}>starter kit.</span>
            </h1>
            <p className={`${styles.rise} mt-6 max-w-md text-[16px] leading-relaxed text-[var(--ic-muted)] sm:text-[17px]`} style={{ ['--i' as string]: 3 }}>
              {DESCRIPTION}
            </p>

            {referredByCode || showSize ? (
              <div className={`${styles.rise} mt-6 flex flex-wrap gap-2`} style={{ ['--i' as string]: 4 }}>
                {referredByCode ? (
                  <span className="inline-flex items-center gap-2 rounded-full border border-[var(--ic-line)] bg-[color-mix(in_srgb,var(--gold-400)_8%,transparent)] px-3.5 py-2 text-[13px] text-[var(--ic-gold-soft)]">
                    <Sparkles className="size-3.5" aria-hidden="true" /> You were invited by a member
                  </span>
                ) : null}
                {showSize ? (
                  <span className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-2 text-[13px] text-[var(--ic-muted)]">
                    {(Math.floor(size! / 10) * 10).toLocaleString('en')}+ creators on the list
                  </span>
                ) : null}
              </div>
            ) : null}

            <ul className="mt-10 hidden space-y-6 lg:block">
              {PERKS.map(({ icon: Icon, title, body }, index) => (
                <Perk key={title} icon={<Icon className="size-4" />} title={title} body={body} index={index} />
              ))}
            </ul>
          </section>

          {/* min-w-0: a long invite link must truncate instead of widening the column past the screen. */}
          <div id="get-kit" className={`${styles.rise} min-w-0 scroll-mt-6`} style={{ ['--i' as string]: 4 }}>
            <InnerCircleForm referredByCode={referredByCode} restored={restored} autoDownload={params.next === 'download'} />
          </div>
        </div>

        <ul className="space-y-6 pb-4 pt-4 lg:hidden">
          {PERKS.map(({ icon: Icon, title, body }, index) => (
            <Perk key={title} icon={<Icon className="size-4" />} title={title} body={body} index={index} />
          ))}
        </ul>

        <InnerCircleShowcase />

        <InnerCircleNotices />
      </div>
    </main>
  );
}

function Perk({ icon, title, body, index }: { icon: React.ReactNode; title: string; body: string; index: number }) {
  return (
    <li className={`${styles.rise} flex gap-4`} style={{ ['--i' as string]: 5 + index }}>
      <span className="grid size-9 shrink-0 place-items-center rounded-full border border-[var(--ic-line)] bg-[color-mix(in_srgb,var(--gold-400)_6%,transparent)] text-[var(--ic-gold)]">
        {icon}
      </span>
      <span>
        <span className="block text-[15px] font-medium text-[var(--ic-paper)]">{title}</span>
        <span className="mt-1 block text-[14px] leading-relaxed text-[var(--ic-muted)]">{body}</span>
      </span>
    </li>
  );
}
