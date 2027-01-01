import { LibraryNav } from '@/interface/components/dashboard/LibraryNav';
import { SIMPLE_STUDIO } from '@/core/config/studio-navigation';
import { getProjects } from "@/core/actions/projects";
import { CreateProjectDialog } from "@/interface/components/dashboard/CreateProjectDialog";
import { ProjectList } from "@/interface/components/dashboard/ProjectList";
import { WorkspaceHeading } from "@/interface/components/layout/WorkspaceHeading";
import { ErrorStatePanel } from "@/interface/components/ui/state-panels";
import { Metadata } from "next";

export const metadata: Metadata = {
    title: "Projects | AI Cinematography Dashboard",
};

export default async function ProjectsPage() {
    const result = await getProjects();
    const projects = result.data || [];

    return (
        <div className="workspace-page workspace-projects">
            <WorkspaceHeading
                label={SIMPLE_STUDIO ? "LIBRARY" : "Projects"}
                title="Your projects"
                description="Open a project to work on its scenes, or start a new one."
                actions={<CreateProjectDialog />}
            />
            <LibraryNav current="projects" />
            <section>
                {result.error ? (
                    <ErrorStatePanel
                        compact
                        title="Projects couldn't load"
                        description="Refresh the page to try again. Your existing projects have not been changed."
                    />
                ) : (
                    <ProjectList projects={projects} />
                )}
            </section>
        </div>
    );
}
