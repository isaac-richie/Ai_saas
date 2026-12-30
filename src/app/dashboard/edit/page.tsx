import Link from 'next/link';
import { ArrowRight, Clapperboard, Film, LayoutGrid, Scissors } from '@/interface/components/ui/icons';
import { MIMIC_ENABLED } from '@/core/config/feature-flags';
import { listEditableWork, type EditableWork } from '@/core/actions/editor-hub';
import { WorkspaceHeading } from '@/interface/components/layout/WorkspaceHeading';
import { ErrorStatePanel } from '@/interface/components/ui/state-panels';
import { StartBlankEdit } from '@/interface/components/editor/StartBlankEdit';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Edit' };

const KIND = {
  film: { label: 'Film', icon: Film },
  storyboard: { label: 'Storyboard', icon: LayoutGrid },
  edit: { label: 'Edit', icon: Scissors },
} as const;

/** The editor's front door: pick something you made, or start from your own videos. */
export default async function EditHubPage() {
  const result = await listEditableWork();
  const work = result.data || [];
  return (
    <div className="workspace-page space-y-8">
      <WorkspaceHeading
        label="EDIT"
        title="Cut it together."
        description="Open a film or storyboard you made, or start with videos from your phone or computer. AI can make the first cut for you."
      />

      <StartBlankEdit />

      {MIMIC_ENABLED && (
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
        <section aria-label="My edits" className="space-y-5 pt-4">
          <h2 className="text-[22px] text-ink-1">My edits</h2>
          <ul className="grid grid-cols-1 gap-x-4 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
            {work.map((item) => <WorkCard key={item.projectId} item={item} />)}
          </ul>
        </section>
      )}
    </div>
  );
}

function WorkCard({ item }: { item: EditableWork }) {
  const kind = KIND[item.kind];
  const Icon = kind.icon;
  return (
    <li className="min-w-0">
      <Link href={`/dashboard/editor?project=${item.projectId}`} className="group block">
        <div className="relative aspect-video overflow-hidden rounded-xl bg-ground-1 transition-colors group-hover:bg-ground-2">
          {item.previewUrl ? (
            <video src={`${item.previewUrl}#t=0.5`} muted playsInline preload="metadata" className="size-full object-cover" />
          ) : (
            <div className="grid size-full place-items-center text-faint"><Icon className="size-8" strokeWidth={1.4} /></div>
          )}
        </div>
        <div className="pt-3">
          <p className="truncate text-[15px] font-semibold text-ink-1">{item.title}</p>
          <p className="mt-0.5 text-[14px] text-quiet">
            {kind.label}{item.clipCount ? ` · ${item.clipCount} finished shot${item.clipCount === 1 ? '' : 's'}` : ''}
          </p>
        </div>
      </Link>
    </li>
  );
}
