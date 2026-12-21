'use client';

import { useState, useTransition } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { requestPasswordReset } from '@/core/actions/auth';
import { forgotPasswordSchema, type ForgotPasswordInput } from '@/core/types/auth';
import { Form, FormField } from '@/interface/components/ui/form';
import { humanizeAuthError } from './auth-error-message';
import { AuthHeading, AuthInput, AuthNotice, AuthSwitch, PrimaryButton } from './AuthKit';

export function ForgotPasswordForm() {
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const form = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: '' },
  });

  function onSubmit(data: ForgotPasswordInput) {
    setError(null);
    setSuccess(null);
    startTransition(async () => {
      const result = await requestPasswordReset(data);
      if (result?.error) setError(humanizeAuthError(result.error));
      else if (result?.success) setSuccess(result.message);
    });
  }

  return (
    <>
      <AuthHeading title="Reset your password">
        Enter your email and we’ll send you a link to choose a new one.
      </AuthHeading>
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(onSubmit)}
          noValidate
          aria-busy={isPending}
          className="space-y-5"
        >
          {error && <AuthNotice tone="error">{error}</AuthNotice>}
          {success && <AuthNotice>{success}</AuthNotice>}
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
                disabled={isPending}
              />
            )}
          />
          <PrimaryButton disabled={isPending}>
            {isPending ? 'Sending…' : success ? 'Send it again' : 'Send the link'}
          </PrimaryButton>
        </form>
      </Form>
      <AuthSwitch ask="Remembered it?" href="/login">
        Back to sign in
      </AuthSwitch>
    </>
  );
}
