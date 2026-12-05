'use client';

import { useEffect, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { DOWNLOAD_THANKS, LATEST_KIT_PATH, STORY_BUILDER_KIT, VISIOWAVE_SOCIALS } from '@/core/config/story-builder';
import { InnerCircleShell } from '@/interface/components/landing/InnerCircleShell';
import styles from '@/app/inner-circle/inner-circle.module.css';

/** Remembers a started download in this tab, so a refresh keeps the thank-you instead of asking again. */
const STARTED_KEY = 'story-kit-download-started';

/**
 * Only a signed link to our own private kit file is followed, so this page can't be used to send
 * someone elsewhere under a "thank you" message.
 */
export function kitFileUrl(hash: string, supabaseUrl: string | undefined): string | null {
  if (!hash || !supabaseUrl) return null;
  try {
    const url = new URL(decodeURIComponent(hash.replace(/^#/, '')));
    const own = new URL(supabaseUrl);
    if (url.protocol !== 'https:' || url.origin !== own.origin) return null;
    if (!url.pathname.startsWith(`/storage/v1/object/sign/${STORY_BUILDER_KIT.storageBucket}/`)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Whether this tab started a real download: a valid file link now, or one started before a refresh. */
function readStarted(): boolean {
  if (kitFileUrl(window.location.hash, process.env.NEXT_PUBLIC_SUPABASE_URL)) return true;
  try {
    return window.sessionStorage.getItem(STARTED_KEY) === '1';
  } catch {
    return false;
  }
}

const noSubscribe = () => () => {};

export function DownloadStarted() {
  // null on the server and during hydration; then whether a real download was started.
  const started = useSyncExternalStore(noSubscribe, readStarted, () => null);

  useEffect(() => {
    const file = kitFileUrl(window.location.hash, process.env.NEXT_PUBLIC_SUPABASE_URL);
    if (!file) return;
    try { window.sessionStorage.setItem(STARTED_KEY, '1'); } catch { /* storage blocked */ }
    // The signed link lasts a minute: take it out of the address so a refresh never retries a dead one.
    window.history.replaceState(null, '', window.location.pathname);
    // The file is sent as an attachment, so the browser saves it and this page stays.
    window.location.assign(file);
  }, []);

  if (started === null) {
    return <InnerCircleShell eyebrow="Story Builder download" title="Preparing your download…"><p>One moment.</p></InnerCircleShell>;
  }

  if (!started) {
    return (
      <InnerCircleShell eyebrow="Story Builder download" title="Your download didn't start.">
        <p>Use the button below to try again.</p>
        <p>
          <a href={LATEST_KIT_PATH} className={`${styles.cta} inline-flex min-h-[50px] items-center justify-center px-6 text-[13px]`}>
            TRY AGAIN
          </a>
        </p>
      </InnerCircleShell>
    );
  }

  return (
    <InnerCircleShell eyebrow={`Story Builder v${STORY_BUILDER_KIT.version}`} title={DOWNLOAD_THANKS[0]}>
      <p className="text-[var(--ic-paper)]">{DOWNLOAD_THANKS[1]}</p>
      {VISIOWAVE_SOCIALS.length ? (
        <div className="flex flex-wrap gap-2">
          {VISIOWAVE_SOCIALS.map((social) => (
            <a key={social.href} href={social.href} target="_blank" rel="noopener noreferrer" className={styles.chip}>{social.label}</a>
          ))}
        </div>
      ) : null}
      <p>
        Your file is <span className="text-[var(--ic-paper)]">{STORY_BUILDER_KIT.fileName}</span>.{' '}
        <Link href="/inner-circle/story-builder" className="text-[var(--ic-gold-soft)] underline underline-offset-4">View install guide</Link>
      </p>
      <p className="text-[13px] text-white/55">
        Nothing saved?{' '}
        <a href={LATEST_KIT_PATH} className="underline underline-offset-2 hover:text-white">Download it again</a>
      </p>
    </InnerCircleShell>
  );
}
