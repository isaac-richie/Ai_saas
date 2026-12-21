import Link from 'next/link';
import { AuthFrame } from '@/interface/components/auth/AuthFrame';
import { AuthHeading, authLink } from '@/interface/components/auth/AuthKit';

export const metadata = { title: 'Sign in again' };

export default function AuthCodeErrorPage() {
  return (
    <AuthFrame>
      <AuthHeading title="That link didn’t work">
        It may have expired or been used already. Sign in again and we’ll send you a new one.
      </AuthHeading>
      <div className="flex flex-wrap items-center gap-6 text-[15px]">
        <Link
          href="/login"
          className="flex min-h-[52px] items-center rounded-2xl bg-gold-300 px-6 font-medium text-[#1a160e] transition-colors hover:bg-gold-200"
        >
          Sign in
        </Link>
        <Link href="/signup" className={authLink + ' py-2'}>
          Create an account
        </Link>
      </div>
    </AuthFrame>
  );
}
