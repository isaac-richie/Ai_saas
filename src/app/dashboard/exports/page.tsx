import { LibraryNav } from '@/interface/components/dashboard/LibraryNav';
import { SIMPLE_STUDIO } from '@/core/config/studio-navigation';
import { Metadata } from "next"
import Link from "next/link"
import { ArrowUpRight, Images } from "@/interface/components/ui/icons"
import { listExportJobs } from "@/core/actions/exports"
import { ExportJobsPanel } from "@/interface/components/exports/ExportJobsPanel"
import { WorkspaceHeading } from "@/interface/components/layout/WorkspaceHeading"
import { ErrorStatePanel } from "@/interface/components/ui/state-panels"

export const dynamic = "force-dynamic"

export const metadata: Metadata = {
    title: "Downloads",
}

interface ExportsPageProps {
    searchParams?: Promise<{
        projectId?: string
    }>
}

export default async function ExportsPage(props: ExportsPageProps) {
    const searchParams = await props.searchParams
    const projectId = searchParams?.projectId
    const result = await listExportJobs(projectId)
    const jobs = result.data || []

    return (
        <div className="workspace-page workspace-exports">
            <WorkspaceHeading
                label={SIMPLE_STUDIO ? "LIBRARY" : "MY VIDEOS · DOWNLOADS"}
                title="Your finished files."
                description="Films you've put together are prepared here. Download them when they're ready, or try again if one fails."
                actions={
                    <>
                        {!SIMPLE_STUDIO && <Link href="/dashboard/gallery" className="workspace-secondary-link">
                            <Images size={16} /> My videos
                        </Link>}
                        <Link href="/dashboard/fast-video" className="workspace-primary-link">
                            Create a video <ArrowUpRight size={17} />
                        </Link>
                    </>
                }
            />
            <LibraryNav current="exports" projectId={projectId} />
            {projectId && SIMPLE_STUDIO && (
                <p className="mb-4 text-sm text-quiet">Showing one project. <Link href="/dashboard/exports" className="underline">Show all downloads</Link></p>
            )}
            <section className="lux-rise space-y-3">
                {result.error ? (
                    <ErrorStatePanel
                        compact
                        title="Unable to load export jobs"
                        description="Refresh the page to try again. Your renders have not been changed."
                    />
                ) : (
                    <ExportJobsPanel jobs={jobs} />
                )}
            </section>
        </div>
    )
}
