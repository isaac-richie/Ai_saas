'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
export function Refresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, 60000);
    return () => clearInterval(timer);
  }, [router]);
  return (
    <button
      className="rounded-xl border border-white/20 px-4 py-2 text-sm"
      onClick={() => router.refresh()}
    >
      Refresh
    </button>
  );
}
