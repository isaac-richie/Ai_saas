'use client';

import { useState, type ComponentProps, type ReactNode } from 'react';
import Link from 'next/link';
import { Eye, EyeOff } from '@/interface/components/ui/icons';
import { Input } from '@/interface/components/ui/input';
import { FormControl, FormItem, FormLabel, FormMessage } from '@/interface/components/ui/form';
import { cn } from '@/core/utils';

/** The pieces every sign-in page shares, so all six read as one calm place. */

export const authField =
  'h-[52px] rounded-2xl border-white/10 bg-white/[0.035] px-4 text-base text-[#f3efe6] shadow-none transition-colors placeholder:text-white/35 hover:border-white/20 focus-visible:border-gold-400/70 focus-visible:ring-[3px] focus-visible:ring-gold-400/15 aria-invalid:border-[#f3b7a9]/60 autofill:shadow-[inset_0_0_0_1000px_#141514] autofill:[-webkit-text-fill-color:#f3efe6] md:text-base';

export const authLink =
  'rounded text-gold-200 underline decoration-gold-400/40 underline-offset-4 transition-colors hover:text-gold-100 hover:decoration-gold-300';

const base =
  'flex min-h-[52px] w-full items-center justify-center gap-2.5 rounded-2xl px-5 text-[15px] font-medium transition-colors duration-200 disabled:cursor-wait disabled:opacity-55';

export function AuthHeading({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-8">
      <h1 className="text-[34px] leading-[1.1] font-light tracking-[-0.035em] text-balance text-[#f6f1e5] sm:text-[40px]">
        {title}
      </h1>
      {children && (
        <p className="mt-3 text-[15px] leading-relaxed text-pretty break-words text-white/60">
          {children}
        </p>
      )}
    </div>
  );
}

export function AuthNotice({
  tone = 'info',
  children,
}: {
  tone?: 'error' | 'info';
  children: ReactNode;
}) {
  return (
    <p
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'rounded-2xl px-4 py-3 text-[14px] leading-relaxed',
        tone === 'error' ? 'bg-[#f3b7a9]/10 text-[#f6c8bd]' : 'bg-gold-400/10 text-gold-100'
      )}
    >
      {children}
    </p>
  );
}

export function PrimaryButton({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="submit"
      {...props}
      className={cn(base, 'bg-gold-300 enabled:hover:bg-gold-200 text-[#1a160e]', className)}
    />
  );
}

export function QuietButton({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        base,
        'border border-white/12 text-[#f3efe6] enabled:hover:border-white/25 enabled:hover:bg-white/[0.04]',
        className
      )}
    />
  );
}

export function GoogleButton({
  pending,
  ...props
}: ComponentProps<'button'> & { pending: boolean }) {
  return (
    <QuietButton {...props}>
      <svg viewBox="0 0 24 24" className="size-[18px]" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M23.5 12.3c0-.9-.1-1.5-.2-2.2H12v4.1h6.6a5.700 5.700 0 0 1-2.500 3.700v3h4c2.300-2.200 3.400-5.300 3.400-8.600z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.200 0 6-1.100 8-2.900l-4-3a7.200 7.200 0 0 1-10.700-3.800H1.200v3.100A12 12 0 0 0 12 24z"
        />
        <path
          fill="#FBBC05"
          d="M5.300 14.300a7.300 7.300 0 0 1 0-4.600V6.600H1.200a12 12 0 0 0 0 10.800z"
        />
        <path
          fill="#EA4335"
          d="M12 4.800c1.800 0 3 .8 3.700 1.400l3.500-3.400A12 12 0 0 0 1.200 6.600l4.100 3.100A7.200 7.200 0 0 1 12 4.800z"
        />
      </svg>
      {pending ? 'Opening Google…' : 'Continue with Google'}
    </QuietButton>
  );
}

export function OrDivider() {
  return (
    <div className="flex items-center gap-4 text-[13px] text-white/45">
      <span className="h-px flex-1 bg-white/10" />
      or
      <span className="h-px flex-1 bg-white/10" />
    </div>
  );
}

/** A labelled field for use inside a FormField's render. */
export function AuthInput({
  label,
  aside,
  help,
  ...props
}: ComponentProps<typeof Input> & { label: string; aside?: ReactNode; help?: ReactNode }) {
  const secret = props.type === 'password';
  const [shown, setShown] = useState(false);
  return (
    <FormItem className="gap-2">
      <div className="flex min-h-6 items-center justify-between gap-4">
        <FormLabel className="text-[14px] font-normal text-white/75 data-[error=true]:text-white/75">
          {label}
        </FormLabel>
        {aside}
      </div>
      <div className="relative">
        <FormControl>
          <Input
            {...props}
            type={secret && shown ? 'text' : props.type}
            className={cn(authField, secret && 'pr-14')}
          />
        </FormControl>
        {secret && (
          <button
            type="button"
            aria-label={shown ? 'Hide password' : 'Show password'}
            aria-pressed={shown}
            onClick={() => setShown(!shown)}
            className="hover:text-gold-200 absolute inset-y-1 right-1 grid w-11 place-items-center rounded-xl text-white/50 transition-colors"
          >
            {shown ? <EyeOff size={19} /> : <Eye size={19} />}
          </button>
        )}
      </div>
      {help}
      <FormMessage className="text-[13px] text-[#f6c8bd]" />
    </FormItem>
  );
}

const RULES: [string, (p: string) => boolean][] = [
  ['8 characters', (p) => p.length >= 8],
  ['A capital', (p) => /[A-Z]/.test(p)],
  ['A small letter', (p) => /[a-z]/.test(p)],
  ['A number', (p) => /[0-9]/.test(p)],
];

/** The password rules, each ticking off as it is met. */
export function PasswordRules({ value }: { value: string }) {
  return (
    <ul
      className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5 text-[13px]"
      aria-label="Your password needs"
    >
      {RULES.map(([name, met]) => {
        const ok = met(value);
        return (
          <li
            key={name}
            className={cn('transition-colors', ok ? 'text-gold-200' : 'text-white/50')}
          >
            <span aria-hidden="true">{ok ? '✓' : '·'}</span> {name}
            {ok && <span className="sr-only"> (done)</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function AuthSwitch({
  ask,
  href,
  children,
}: {
  ask: string;
  href: string;
  children: ReactNode;
}) {
  return (
    <p className="mt-8 text-[15px] text-white/60">
      {ask}{' '}
      <Link href={href} className={cn(authLink, 'inline-block py-2')}>
        {children}
      </Link>
    </p>
  );
}
