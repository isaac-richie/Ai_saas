'use client';

import { useState, useTransition } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import Link from 'next/link';
import { signup } from '@/core/actions/auth';
import { signupSchema, type SignupInput } from '@/core/types/auth';
import { Form, FormField } from '@/interface/components/ui/form';
import { humanizeAuthError } from './auth-error-message';
import { useAuthStart } from './use-auth-start';
import {
  AuthHeading,
  AuthInput,
  AuthNotice,
  AuthSwitch,
  authLink,
  GoogleButton,
  OrDivider,
  PasswordRules,
  PrimaryButton,
  QuietButton,
} from './AuthKit';

export function SignupForm() {
  const { error, setError, pending, google, code } = useAuthStart('signup', '/dashboard');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [creating, startTransition] = useTransition();
  const form = useForm<SignupInput>({
    resolver: zodResolver(signupSchema),
    defaultValues: { email: '', password: '', confirmPassword: '' },
  });
  const password = useWatch({ control: form.control, name: 'password' });
  const busy = creating || pending !== null;

  function onSubmit(data: SignupInput) {
    setError(null);
    startTransition(async () => {
      try {
        const result = await signup(data);
        if (result?.error) setError(humanizeAuthError(result.error));
        else if (result?.success) setSentTo(data.email);
      } catch {
        setError(humanizeAuthError('fetch failed'));
      }
    });
  }

  if (sentTo)
    return (
      <div role="status">
        <AuthHeading title="Check your inbox">
          We sent a link to <span className="text-white">{sentTo}</span>. Open it to confirm your
          account.
        </AuthHeading>
        <Link href="/login" className={authLink + ' inline-block py-2 text-[15px]'}>
          Back to sign in
        </Link>
      </div>
    );

  return (
    <>
      <AuthHeading
        title={
          <>
            Create your <span className="lux-serif text-gold-300">studio</span>
          </>
        }
      />
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(onSubmit)}
          noValidate
          aria-busy={busy}
          className="space-y-5"
        >
          <GoogleButton
            pending={pending === 'google'}
            disabled={busy}
            onClick={() => void google()}
          />
          <OrDivider />
          {error && <AuthNotice tone="error">{error}</AuthNotice>}
          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <AuthInput
                {...field}
                label="Email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                disabled={busy}
              />
            )}
          />
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <AuthInput
                {...field}
                label="Password"
                type="password"
                autoComplete="new-password"
                disabled={busy}
                help={<PasswordRules value={password} />}
                onChange={(e) => {
                  field.onChange(e);
                  // One field with a show button replaces typing it twice; the account rules still expect both.
                  form.setValue('confirmPassword', e.target.value);
                }}
              />
            )}
          />
          <div className="space-y-3 pt-2">
            <PrimaryButton disabled={busy}>
              {creating ? 'Creating your account…' : 'Create account'}
            </PrimaryButton>
            <QuietButton
              disabled={busy}
              className="border-transparent text-white/70"
              onClick={() => {
                // Only the email matters for a code, so drop any complaint about the password.
                form.clearErrors();
                void code(form.getValues('email'));
              }}
            >
              {pending === 'code' ? 'Sending your code…' : 'Email me a code instead'}
            </QuietButton>
          </div>
        </form>
      </Form>
      <AuthSwitch ask="Already have an account?" href="/login">
        Sign in
      </AuthSwitch>
    </>
  );
}
