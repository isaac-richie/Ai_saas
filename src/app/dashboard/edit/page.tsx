import { EditList } from '@/interface/components/editor/EditList';
import { SIMPLE_STUDIO } from '@/core/config/studio-navigation';
import Link from 'next/link';
import { ArrowRight, Clapperboard } from '@/interface/components/ui/icons';
import { MIMIC_ENABLED } from '@/core/config/feature-flags';
import { listEditableWork } from '@/core/actions/editor-hub';
import { WorkspaceHeading } from '@/interface/components/layout/WorkspaceHeading';
import { ErrorStatePanel } from '@/interface/components/ui/state-panels';
import { StartBlankEdit } from '@/interface/components/editor/StartBlankEdit';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Edit' };

/** The editor's front door: pick something you made, or start from your own videos. */
export default async function EditHubPage() {
  const result = await listEditableWork();
  const work = result.data || [];
  return (
    <div className="workspace-page space-y-8">
      <WorkspaceHeading
        label="EDIT"
        title={SIMPLE_STUDIO ? "What do you want to edit?" : "Cut it together."}
        description={SIMPLE_STUDIO ? "Start with your clips or reopen an edit below." : "Open a film or storyboard you made, or start with videos from your phone or computer. AI can make the first cut for you."}
      />

      <StartBlankEdit />

      {MIMIC_ENABLED && !SIMPLE_STUDIO && (
        <Link href="/dashboard/mimic" className="group flex min-h-14 items-center gap-4 border-y border-white/10 py-3 text-[15px]">
          <span className="shrink-0 font-semibold text-ink-1">Mimic</span>
          <span className="min-w-0 flex-1 text-quiet">Record a performance and change who or what is in it</span>
          <ArrowRight className="size-4 shrink-0 text-quiet transition-colors group-hover:text-gold-400" />
        </Link>
      )}

      {result.error ? (
        <ErrorStatePanel title="Could not load your work" description={result.error} />
      ) : work.length === 0 ? (
        <div className="studio-panel">
          <p className="text-[18px] font-medium text-ink-1">Nothing to edit yet.</p>
          <p className="mt-1 text-[15px] text-quiet">Add videos from your device above, or make your first shots in Create.</p>
          <Link href="/dashboard/fast-video" className="mt-4 inline-flex items-center gap-2 min-h-11 rounded-xl bg-ground-2 px-4 text-[14px] text-ink-1">
            <Clapperboard className="size-4" /> Go to Create
          </Link>
        </div>
      ) : (
        <EditList work={work} />
      )}
    </div>
  );
}
