'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Input } from '@/interface/components/ui/input';
import { createClient } from '@/infrastructure/supabase/client';
import { humanizeAuthError } from './auth-error-message';
import {
  AuthHeading,
  AuthNotice,
  AuthSwitch,
  authField,
  PrimaryButton,
  QuietButton,
} from './AuthKit';

type VerifyOtpFormProps = {
  email: string;
  nextPath: string;
  mode: 'signin' | 'signup';
};

export function VerifyOtpForm({ email, nextPath, mode }: VerifyOtpFormProps) {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [pending, setPending] = useState<'check' | 'resend' | null>(null);
  const address = email.trim().toLowerCase();

  async function onVerify(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSuccess(null);
    if (!/^\d{6,8}$/.test(code)) {
      setError('Enter the whole code from your email.');
      return;
    }
    setError(null);
    setPending('check');
    try {
      const { error } = await createClient().auth.verifyOtp({
        email: address,
        token: code,
        type: 'email',
      });
      if (error) {
        setError(humanizeAuthError(error.message));
        return;
      }
      setSuccess('You’re in. Opening your studio…');
      router.replace(nextPath);
    } catch {
      setError(humanizeAuthError('fetch failed'));
    } finally {
      setPending(null);
    }
  }

  async function onResend() {
    setError(null);
    setSuccess(null);
    setPending('resend');
    try {
      const { error } = await createClient().auth.signInWithOtp({
        email: address,
        options: { shouldCreateUser: mode === 'signup' },
      });
      if (error) setError(humanizeAuthError(error.message));
      else setSuccess('We sent you a new code.');
    } catch {
      setError(humanizeAuthError('fetch failed'));
    } finally {
      setPending(null);
    }
  }

  return (
    <>
      <AuthHeading title="Enter your code">
        We sent it to <span className="text-white">{address}</span>.
      </AuthHeading>
      <form onSubmit={onVerify} noValidate aria-busy={pending !== null} className="space-y-5">
        {error && <AuthNotice tone="error">{error}</AuthNotice>}
        {success && <AuthNotice>{success}</AuthNotice>}
        <label className="block space-y-2">
          <span className="block text-[14px] text-white/75">Code</span>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8))}
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            aria-invalid={Boolean(error)}
            className={
              authField +
              ' h-16 text-center text-[26px] tracking-[0.3em] tabular-nums md:text-[26px]'
            }
          />
        </label>
        <div className="space-y-3 pt-2">
          <PrimaryButton disabled={pending !== null}>
            {pending === 'check' ? 'Checking…' : 'Continue'}
          </PrimaryButton>
          <QuietButton
            disabled={pending !== null}
            className="border-transparent text-white/70"
            onClick={() => void onResend()}
          >
            {pending === 'resend' ? 'Sending…' : 'Send a new code'}
          </QuietButton>
        </div>
      </form>
      <AuthSwitch ask="Wrong email?" href={mode === 'signup' ? '/signup' : '/login'}>
        Go back
      </AuthSwitch>
    </>
  );
}
