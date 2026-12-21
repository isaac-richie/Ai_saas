'use client';

import { useTransition } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import Link from 'next/link';
import { login } from '@/core/actions/auth';
import { loginSchema, type LoginInput } from '@/core/types/auth';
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
  PrimaryButton,
  QuietButton,
} from './AuthKit';

export function LoginForm({ nextPath = '/dashboard' }: { nextPath?: string }) {
  const { error, setError, pending, google, code } = useAuthStart('signin', nextPath);
  const [signingIn, startTransition] = useTransition();
  const form = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });
  const busy = signingIn || pending !== null;

  function onSubmit(data: LoginInput) {
    setError(null);
    startTransition(async () => {
      const result = await login(data, nextPath);
      if (result?.error) setError(humanizeAuthError(result.error));
    });
  }

  return (
    <>
      <AuthHeading
        title={
          <>
            Welcome <span className="lux-serif text-gold-300">back</span>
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
                autoComplete="current-password"
                disabled={busy}
                aside={
                  <Link href="/forgot-password" className={authLink + ' -my-2 py-2 text-[14px]'}>
                    Forgot password?
                  </Link>
                }
              />
            )}
          />
          <div className="space-y-3 pt-2">
            <PrimaryButton disabled={busy}>{signingIn ? 'Signing in…' : 'Sign in'}</PrimaryButton>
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
      <AuthSwitch ask="New to Visiowave?" href="/signup">
        Create an account
      </AuthSwitch>
    </>
  );
}
