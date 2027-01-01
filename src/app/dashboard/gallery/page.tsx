import { LibraryNav } from '@/interface/components/dashboard/LibraryNav';
import { SIMPLE_STUDIO } from "@/core/config/studio-navigation"
import { LocalVideoReview } from '@/interface/components/visio/VisualReview';
import Link from 'next/link';
import { ArrowUpRight, Download } from '@/interface/components/ui/icons';
import { MediaGallery } from '@/interface/components/media/MediaGallery';
import { getGalleryAssets } from '@/core/actions/gallery';
import { getProjects } from '@/core/actions/projects';
import { ErrorStatePanel } from '@/interface/components/ui/state-panels';
import { WorkspaceHeading } from '@/interface/components/layout/WorkspaceHeading';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'My videos' };

export default async function GalleryPage({
  searchParams,
}: {
  searchParams?: Promise<{ projectId?: string }>;
}) {
  const params = await searchParams;
  const projectId = params?.projectId;
  const [result, projectsResult] = await Promise.all([getGalleryAssets(projectId), getProjects()]);
  const assets = result.data || [];
  const projectOptions = (projectsResult.data || []).map(({ id, name }) => ({ id, name }));
  const projectLabel = projectId
    ? projectOptions.find((project) => project.id === projectId)?.name || 'Selected project'
    : null;
  return (
    <div className="workspace-page workspace-gallery">
      <WorkspaceHeading
        label={SIMPLE_STUDIO ? "LIBRARY" : "MY VIDEOS"}
        title={SIMPLE_STUDIO ? "My videos" : "Everything you've made."}
        description="Watch, download and share. Your newest work is first."
        actions={
          <>
            {!SIMPLE_STUDIO && <Link href="/dashboard/exports" className="workspace-secondary-link">
              <Download size={16} /> Downloads
            </Link>}
            <Link href="/dashboard/fast-video" className="workspace-primary-link">
              Create a video <ArrowUpRight size={17} />
            </Link>
          </>
        }
      />
      <LibraryNav current="gallery" projectId={projectId} />
      <LocalVideoReview />
      {projectLabel && (
        <p className="text-quiet mb-6 flex flex-wrap items-center gap-x-4 text-[15px]">
          <span>
            From <span className="text-ink-1">{projectLabel}</span>
          </span>
          <Link href="/dashboard/gallery" className="workspace-text-link">
            Show everything
          </Link>
        </p>
      )}
      {typeof result.error === 'string' ? (
        <ErrorStatePanel
          compact
          title="Unable to load gallery"
          description="Refresh the page to try again. Your saved media has not been changed."
        />
      ) : (
        <MediaGallery
          assets={assets}
          projectOptions={projectOptions}
          pendingIds={result.pendingIds || []}
          unsavedIds={result.unsavedIds || []}
          lost={result.lost || []}
        />
      )}
    </div>
  );
}
