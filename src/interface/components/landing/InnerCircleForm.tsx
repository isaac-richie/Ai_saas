'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, Copy, Download, Loader2, Mail, X } from '@/interface/components/ui/icons';
import styles from '@/app/inner-circle/inner-circle.module.css';
import { AI_TOOLS, FOLLOW_PROMPT, STORY_BUILDER_KIT, VISIOWAVE_SOCIALS } from '@/core/config/story-builder';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const COMMON_DOMAINS = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'live.com', 'aol.com', 'proton.me'];
/** The sign-up message survives a refresh in this tab until the person closes it. */
const JOINED_KEY = 'inner-circle-joined';

/** Catches "gmial.com" and "gmail.co" before they cost us a lead. */
function suggestEmail(value: string): string | null {
  const [local, domain] = value.trim().toLowerCase().split('@');
  if (!local || !domain || COMMON_DOMAINS.includes(domain)) return null;
  let best: string | null = null;
  let bestDistance = 3;
  for (const candidate of COMMON_DOMAINS) {
    const distance = editDistance(domain, candidate);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best && bestDistance <= 2 ? `${local}@${best}` : null;
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}

export type Joined =
  | { isNew: true; referralUrl: string | null; downloadUrl: string | null; emailSent: boolean }
  | { isNew: false; message: string };

function readJoined(): Joined | null {
  try {
    const raw = window.sessionStorage.getItem(JOINED_KEY);
    return raw ? (JSON.parse(raw) as Joined) : null;
  } catch {
    return null;
  }
}

export function InnerCircleForm({ referredByCode }: { referredByCode: string | null }) {
  const [firstName, setFirstName] = useState('');
  const [email, setEmail] = useState('');
  const [aiTool, setAiTool] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [acceptLicence, setAcceptLicence] = useState(false);
  const [newsletter, setNewsletter] = useState(false);
  const [betaInterest, setBetaInterest] = useState(false);
  const [website, setWebsite] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [joined, setJoined] = useState<Joined | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailTouched, setEmailTouched] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  const suggestion = useMemo(() => (emailTouched ? suggestEmail(email) : null), [email, emailTouched]);

  useEffect(() => {
    // Restore an open sign-up message after a refresh (sessionStorage is per tab).
    const saved = readJoined();
    if (saved) setJoined(saved);
    else if (window.matchMedia('(pointer: fine)').matches) nameRef.current?.focus({ preventScroll: true });
  }, []);

  function close() {
    try {
      window.sessionStorage.removeItem(JOINED_KEY);
    } catch { /* storage blocked */ }
    setJoined(null);
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    if (!firstName.trim()) {
      setError('Enter your first name.');
      nameRef.current?.focus();
      return;
    }
    if (!EMAIL_PATTERN.test(email.trim())) {
      setError('Enter a valid email address.');
      emailRef.current?.focus();
      return;
    }
    if (!acceptTerms || !acceptLicence) {
      setError(!acceptTerms ? 'Please accept the Terms and Privacy Policy.' : 'Please accept the Story Builder licence.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch('/api/inner-circle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: firstName.trim(), email: email.trim(), aiTool: aiTool || null,
          acceptTerms, acceptLicence, newsletter, betaInterest, referredByCode, website,
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { ok: true; isNew: boolean; referralUrl?: string | null; downloadUrl?: string | null; emailSent?: boolean; message?: string }
        | { error?: string }
        | null;
      if (!response.ok || !payload || !('ok' in payload)) {
        setError(payload && 'error' in payload && payload.error ? payload.error : 'Something went wrong. Please try again.');
        return;
      }
      const next: Joined = payload.isNew
        ? { isNew: true, referralUrl: payload.referralUrl ?? null, downloadUrl: payload.downloadUrl ?? null, emailSent: Boolean(payload.emailSent) }
        : { isNew: false, message: payload.message || "You're already signed up. We've emailed your links to that address." };
      try {
        window.sessionStorage.setItem(JOINED_KEY, JSON.stringify(next));
      } catch { /* storage blocked: the message still shows until closed */ }
      setJoined(next);
    } catch {
      setError('We could not reach Visiowave. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  if (joined) return <SignedUp joined={joined} onClose={close} />;

  return (
    <div className="space-y-4">
      <form onSubmit={onSubmit} noValidate className={`${styles.card} p-5 sm:p-8`} aria-labelledby="inner-circle-form-title">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="inner-circle-form-title" className="text-[22px] font-medium tracking-[-0.01em]">
            Get the free starter kit
          </h2>
          <span className="text-[12px] text-white/55">About 30 seconds</span>
        </div>

        <div className="mt-6 space-y-2">
          <label htmlFor="inner-circle-name" className="block text-[13px] text-[var(--ic-paper)]">First name</label>
          <input
            id="inner-circle-name"
            ref={nameRef}
            type="text"
            autoComplete="given-name"
            required
            value={firstName}
            onChange={(event) => {
              setFirstName(event.target.value);
              if (error) setError(null);
            }}
            maxLength={80}
            className={`${styles.field} h-[52px] px-4`}
          />
        </div>

        <div className="mt-5 space-y-2">
          <label htmlFor="inner-circle-email" className="block text-[13px] text-[var(--ic-paper)]">Email address</label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-white/40" aria-hidden="true" />
            <input
              id="inner-circle-email"
              ref={emailRef}
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (error) setError(null);
              }}
              onBlur={() => setEmailTouched(true)}
              maxLength={160}
              autoCapitalize="none"
              spellCheck={false}
              placeholder="you@example.com"
              className={`${styles.field} h-[52px] pl-11 pr-4`}
            />
          </div>
          {suggestion ? (
            <button
              type="button"
              onClick={() => {
                setEmail(suggestion);
                setEmailTouched(false);
              }}
              className="text-[13px] text-[var(--ic-gold-soft)] underline decoration-[var(--ic-line)] underline-offset-4 hover:decoration-[var(--ic-gold)]"
            >
              Did you mean <strong className="font-medium">{suggestion}</strong>?
            </button>
          ) : null}
        </div>

        <div className="mt-5 space-y-2">
          <label htmlFor="inner-circle-tool" className="flex items-baseline justify-between text-[13px] text-[var(--ic-paper)]">
            Which AI tool will you use the kit with? <span className="text-[12px] text-white/50">Optional</span>
          </label>
          <select
            id="inner-circle-tool"
            value={aiTool}
            onChange={(event) => setAiTool(event.target.value)}
            className={`${styles.field} h-[52px] px-4`}
          >
            <option value="">Choose one</option>
            {AI_TOOLS.map((tool) => <option key={tool.id} value={tool.id}>{tool.label}</option>)}
          </select>
        </div>

        {/* Hidden from people; bots fill it in. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <label htmlFor="inner-circle-website">Website</label>
          <input id="inner-circle-website" type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} />
        </div>

        <fieldset className="mt-6 space-y-3 text-[14px] leading-snug text-[var(--ic-muted)]">
          <legend className="sr-only">Agreements</legend>
          <Tick checked={acceptTerms} onChange={setAcceptTerms} id="accept-terms" required>
            I agree to the <Link href="/terms" target="_blank" className="text-[var(--ic-paper)] underline underline-offset-2">Terms</Link> and{' '}
            <Link href="/privacy" target="_blank" className="text-[var(--ic-paper)] underline underline-offset-2">Privacy Policy</Link>.
          </Tick>
          <Tick checked={acceptLicence} onChange={setAcceptLicence} id="accept-licence" required>
            I accept the Story Builder licence: the kit is for my own use, and I won&apos;t resell or republish it.
          </Tick>
          <Tick checked={newsletter} onChange={setNewsletter} id="newsletter">
            Add me to the Visiowave mailing list for news and new kit versions. Optional, and separate from beta access. Unsubscribe at any time.
          </Tick>
          <Tick checked={betaInterest} onChange={setBetaInterest} id="beta-interest">
            I&apos;d also like to be considered for beta access. Optional. Places are limited, so this doesn&apos;t guarantee one.
          </Tick>
        </fieldset>

        <div aria-live="polite">
          {error ? (
            <p id="inner-circle-error" role="alert" className="mt-4 rounded-xl border border-red-300/25 bg-red-400/[0.07] px-4 py-3 text-[14px] text-red-200">
              {error}
            </p>
          ) : null}
        </div>

        <button
          type="submit"
          disabled={submitting}
          aria-busy={submitting}
          className={`${styles.cta} mt-6 inline-flex min-h-[54px] w-full items-center justify-center gap-2.5 px-6 text-[13px]`}
        >
          {submitting ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
          {submitting ? 'SIGNING YOU UP…' : 'GET THE STARTER KIT'}
        </button>
        <p className="mt-4 text-center text-[13px] leading-relaxed text-white/60">
          The kit is free. On its own it isn&apos;t beta access, and it does not make video by itself.
        </p>
      </form>

      <FindMyLink />
    </div>
  );
}

function Tick({ id, checked, onChange, required = false, children }: {
  id: string; checked: boolean; onChange: (value: boolean) => void; required?: boolean; children: React.ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        required={required}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-[18px] shrink-0 accent-[var(--ic-gold)]"
      />
      <label htmlFor={id}>
        {children}
        {required ? <span className="sr-only"> (required)</span> : null}
      </label>
    </div>
  );
}

/** Emails a lost referral link; the answer is the same whether or not the address is signed up. */
function FindMyLink() {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [state, setState] = useState<{ kind: 'idle' | 'sending' } | { kind: 'done' | 'error'; text: string }>({ kind: 'idle' });

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- opened by a link to #find-my-link.
    if (window.location.hash === '#find-my-link') setOpen(true);
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!EMAIL_PATTERN.test(email.trim())) {
      setState({ kind: 'error', text: 'Enter a valid email address.' });
      return;
    }
    setState({ kind: 'sending' });
    try {
      const response = await fetch('/api/inner-circle/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      const payload = (await response.json().catch(() => null)) as { message?: string; error?: string } | null;
      setState(response.ok
        ? { kind: 'done', text: payload?.message || "If that email is signed up, we've sent its referral link." }
        : { kind: 'error', text: payload?.error || 'Something went wrong. Please try again.' });
    } catch {
      setState({ kind: 'error', text: 'We could not reach Visiowave. Check your connection and try again.' });
    }
  }

  return (
    <div id="find-my-link" className="rounded-2xl border border-white/10 bg-black/30 p-4 text-[14px] text-[var(--ic-muted)]">
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="w-full text-left text-[var(--ic-paper)] underline decoration-[var(--ic-line)] underline-offset-4">
          Already signed up? Find my referral link
        </button>
      ) : state.kind === 'done' ? (
        <p role="status">{state.text}</p>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-3">
          <label htmlFor="find-link-email" className="block text-[13px] text-[var(--ic-paper)]">
            Enter the email you signed up with. We&apos;ll email your link to it.
          </label>
          <div className="flex gap-2">
            <input
              id="find-link-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              maxLength={160}
              autoCapitalize="none"
              spellCheck={false}
              className={`${styles.field} h-11 min-w-0 flex-1 px-3`}
            />
            <button type="submit" disabled={state.kind === 'sending'} className={`${styles.cta} h-11 shrink-0 px-4 text-[12px]`}>
              {state.kind === 'sending' ? 'SENDING…' : 'EMAIL IT'}
            </button>
          </div>
          {state.kind === 'error' ? <p role="alert" className="text-red-200">{state.text}</p> : null}
        </form>
      )}
    </div>
  );
}

/** The sign-up message: stays until closed, with the referral link, the follow prompt and the download. */
export function SignedUp({ joined, onClose }: { joined: Joined; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const [followed, setFollowed] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, []);

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* Clipboard blocked; the link is on screen as plain text to copy by hand. */
    }
  }

  return (
    <div role="status" className={`${styles.card} relative p-6 sm:p-9`}>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close this message"
        className="absolute right-4 top-4 grid size-9 place-items-center rounded-full border border-white/10 text-white/60 transition hover:border-[var(--ic-gold)] hover:text-white"
      >
        <X className="size-4" aria-hidden="true" />
      </button>

      <p className="text-[11px] uppercase tracking-[0.28em] text-[var(--ic-gold)]">
        {joined.isNew ? 'You are signed up' : 'Already signed up'}
      </p>
      <h2 ref={headingRef} tabIndex={-1} className="mt-3 pr-10 text-[26px] font-medium leading-tight tracking-[-0.01em] outline-none sm:text-[30px]">
        {joined.isNew ? 'Thank you for signing up.' : 'Check your inbox.'}
      </h2>

      {!joined.isNew ? (
        <p className="mt-4 text-[15px] leading-relaxed text-[var(--ic-muted)]">{joined.message}</p>
      ) : (
        <>
          <p className="mt-4 text-[15px] leading-relaxed text-[var(--ic-muted)]">
            {joined.emailSent
              ? "We've emailed you a link to confirm your address. Please confirm it so your sign-up counts."
              : 'Please confirm your email from the message we send you, so your sign-up counts.'}
          </p>

          {joined.referralUrl ? (
            <div className="mt-6 rounded-2xl border border-[var(--ic-line)] bg-black/30 p-4">
              <p className="text-[15px] font-medium text-[var(--ic-paper)]">Your referral link</p>
              <p className="mt-1 text-[14px] leading-relaxed text-[var(--ic-muted)]">
                Copy this link and share it with friends. Every person who joins through it and confirms their email moves you up our referral leaderboard.
                The person with the most referrals will be given beta access.{' '}
                <Link href="/inner-circle/rules" className="text-[var(--ic-gold-soft)] underline underline-offset-2">Rules</Link>
              </p>
              <div className="mt-3 flex items-center gap-2">
                <code className="min-w-0 flex-1 select-all break-all rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-[13px] leading-snug text-[var(--ic-gold-soft)]">
                  {joined.referralUrl}
                </code>
                <button
                  type="button"
                  onClick={() => copy(joined.referralUrl!)}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ic-line)] px-3 text-[13px] text-[var(--ic-paper)] transition hover:border-[var(--ic-gold)]"
                >
                  {copied ? <Check className="size-4 text-[var(--ic-gold)]" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          ) : null}

          {VISIOWAVE_SOCIALS.length ? (
            <div className="mt-5 rounded-2xl border border-white/10 bg-white/[0.02] p-4 text-[14px] text-[var(--ic-muted)]">
              <p>{FOLLOW_PROMPT}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {VISIOWAVE_SOCIALS.map((social) => (
                  <a key={social.href} href={social.href} target="_blank" rel="noopener noreferrer" className={styles.chip}>{social.label}</a>
                ))}
              </div>
              <label className="mt-3 flex items-center gap-2.5">
                <input type="checkbox" checked={followed} onChange={(event) => setFollowed(event.target.checked)} className="size-4 accent-[var(--ic-gold)]" />
                I&apos;m following Visiowave Studios
              </label>
            </div>
          ) : null}

          {joined.downloadUrl ? (
            <a
              href={joined.downloadUrl}
              className={`${styles.cta} mt-6 inline-flex min-h-[54px] w-full items-center justify-center gap-2.5 px-6 text-[13px]`}
            >
              <Download className="size-4" aria-hidden="true" /> DOWNLOAD STORY BUILDER v{STORY_BUILDER_KIT.version}
            </a>
          ) : (
            <p className="mt-6 rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3 text-[14px] text-[var(--ic-muted)]">
              The kit download isn&apos;t live yet. Once it is, use &ldquo;Find my referral link&rdquo; on this page and we&apos;ll email you a download link.
            </p>
          )}
          <p className="mt-3 text-center text-[13px] text-white/55">
            <Link href="/inner-circle/story-builder" className="underline underline-offset-2 hover:text-white">How to install the kit</Link>
          </p>
        </>
      )}
    </div>
  );
}
