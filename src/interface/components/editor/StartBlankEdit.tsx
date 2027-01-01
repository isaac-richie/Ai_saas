'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Loader2, Upload } from '@/interface/components/ui/icons';
import { startBlankEdit } from '@/core/actions/editor-hub';

/** Starts an empty edit and opens it, where the creator adds videos from their own device. */
export function StartBlankEdit() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    const result = await startBlankEdit().catch(() => ({
      projectId: undefined,
      error: 'Check your connection and try again.',
    }));
    if (!result.projectId) {
      setBusy(false);
      toast.error("Couldn't start a new edit", { description: result.error });
      return;
    }
    router.push(`/dashboard/editor?project=${result.projectId}`);
  };
  return (
    <button
      type="button"
      onClick={start}
      disabled={busy}
      className="group flex w-full items-center gap-4 rounded-[20px] bg-ground-1 p-5 text-left transition-colors hover:bg-ground-2 disabled:opacity-60"
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-gold-400 text-on-gold">
        {busy ? <Loader2 className="size-5 animate-spin" /> : <Upload className="size-5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-medium text-ink-1">Edit my own videos</span>
        <span className="block text-[14px] text-quiet">Start a new edit with clips from your phone or computer (MP4, MOV or WebM).</span>
      </span>
    </button>
  );
}
