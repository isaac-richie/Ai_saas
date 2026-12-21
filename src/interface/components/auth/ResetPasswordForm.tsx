'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { resetPasswordSchema, type ResetPasswordInput } from '@/core/types/auth';
import { createClient } from '@/infrastructure/supabase/client';
import { Form, FormField } from '@/interface/components/ui/form';
import { humanizeAuthError } from './auth-error-message';
import {
  AuthHeading,
  AuthInput,
  AuthNotice,
  AuthSwitch,
  PasswordRules,
  PrimaryButton,
} from './AuthKit';

export function ResetPasswordForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [saving, setSaving] = useState(false);
  /** null while we find out whether the emailed link opened a session. */
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  const form = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: '', confirmPassword: '' },
  });
  const password = useWatch({ control: form.control, name: 'password' });

  useEffect(() => {
    const supabase = createClient();
    supabase.auth
      .getSession()
      .then(({ data }) => setHasSession(Boolean(data.session)))
      .catch(() => setHasSession(false));
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY' || session) setHasSession(Boolean(session));
    });
    return () => data.subscription.unsubscribe();
  }, []);

  async function onSubmit(data: ResetPasswordInput) {
    setError(null);
    setSaving(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password: data.password });
      if (error) {
        setError(humanizeAuthError(error.message));
        return;
      }
      setSuccess(true);
      await supabase.auth.signOut();
      window.setTimeout(() => router.push('/login'), 900);
    } catch {
      setError(humanizeAuthError('fetch failed'));
    } finally {
      setSaving(false);
    }
  }

  if (success)
    return (
      <div role="status">
        <AuthHeading title="Password changed">Taking you to sign in…</AuthHeading>
      </div>
    );
  if (hasSession === false)
    return (
      <>
        <AuthHeading title="This link has expired">
          Reset links work once and only for a short time. Ask for a new one to continue.
        </AuthHeading>
        <PrimaryButton type="button" onClick={() => router.push('/forgot-password')}>
          Get a new link
        </PrimaryButton>
        <AuthSwitch ask="Remembered it?" href="/login">
          Back to sign in
        </AuthSwitch>
      </>
    );

  return (
    <>
      <AuthHeading title="Choose a new password" />
      {hasSession === null ? (
        <AuthNotice>Checking your link…</AuthNotice>
      ) : (
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            noValidate
            aria-busy={saving}
            className="space-y-5"
          >
            {error && <AuthNotice tone="error">{error}</AuthNotice>}
            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <AuthInput
                  {...field}
                  label="New password"
                  type="password"
                  autoComplete="new-password"
                  disabled={saving}
                  help={<PasswordRules value={password} />}
                  onChange={(e) => {
                    field.onChange(e);
                    form.setValue('confirmPassword', e.target.value);
                  }}
                />
              )}
            />
            <PrimaryButton disabled={saving}>{saving ? 'Saving…' : 'Save password'}</PrimaryButton>
          </form>
        </Form>
      )}
    </>
  );
}
