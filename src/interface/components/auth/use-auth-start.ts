'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/infrastructure/supabase/client';
import { humanizeAuthError } from './auth-error-message';

/** Signing in with Google or an emailed code works the same on both pages; only new accounts differ. */
export function useAuthStart(mode: 'signin' | 'signup', nextPath: string) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<'google' | 'code' | null>(null);

  async function google() {
    setError(null);
    setPending('google');
    try {
      const { error } = await createClient().auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
        },
      });
      if (error) setError(humanizeAuthError(error.message));
    } catch {
      setError(humanizeAuthError('fetch failed'));
    } finally {
      setPending(null);
    }
  }

  async function code(typed: string) {
    const email = typed.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError('Enter your email first, then ask for a code.');
      return;
    }
    setError(null);
    setPending('code');
    try {
      const { error } = await createClient().auth.signInWithOtp({
        email,
        options: { shouldCreateUser: mode === 'signup' },
      });
      if (error) {
        setError(humanizeAuthError(error.message));
        return;
      }
      router.push(
        `/verify?email=${encodeURIComponent(email)}&next=${encodeURIComponent(nextPath)}&mode=${mode}`
      );
    } catch {
      setError(humanizeAuthError('fetch failed'));
    } finally {
      setPending(null);
    }
  }

  return { error, setError, pending, google, code };
}
