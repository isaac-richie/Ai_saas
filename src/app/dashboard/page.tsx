import Link from 'next/link';
import { ArrowUpRight } from '@/interface/components/ui/icons';
import { getProjects } from '@/core/actions/projects';
import { CreateProjectDialog } from '@/interface/components/dashboard/CreateProjectDialog';
import { ProjectList } from '@/interface/components/dashboard/ProjectList';
import { SIMPLE_STUDIO } from "@/core/config/studio-navigation"
import { StudioHome } from '@/interface/components/dashboard/StudioHome';
import { StartCards } from '@/interface/components/dashboard/StartCards';
import { StartTourButton } from '@/interface/components/onboarding/StartTourButton';
import { WorkspaceHeading } from '@/interface/components/layout/WorkspaceHeading';
import { ErrorStatePanel } from '@/interface/components/ui/state-panels';

export const metadata = { title: 'Home' };

export default async function DashboardPage() {
  const result = await getProjects();
  const projects = result.data || [];

  return (
    <div className={SIMPLE_STUDIO ? "workspace-page !max-w-5xl" : "workspace-page"}>
      {!SIMPLE_STUDIO && <WorkspaceHeading
        label="HOME"
        title="What do you want to make today?"
        description="Start with an idea, or pick a studio."
      />}
      {result.error ? (
        <ErrorStatePanel
          compact
          title="Projects couldn't load"
          description="Refresh the page to try again. Your existing projects have not been changed."
        />
      ) : null}
      {SIMPLE_STUDIO ? <StudioHome /> : <StartCards />}
      {projects.length > 0 ? (
        <section id="projects" className="workspace-section">
          <div className="workspace-section-title">
            <div>
              <h2>Your projects</h2>
            </div>
            <div className="flex items-center gap-3">
              <CreateProjectDialog />
              <Link href="/dashboard/projects" className="workspace-text-link">
                All projects <ArrowUpRight size={16} />
              </Link>
            </div>
          </div>
          <ProjectList projects={projects} limit={6} />
        </section>
      ) : null}
      <section className="workspace-guide">
        <p><span className="text-ink-1">New here?</span> A 30-second tour shows where to create and where your videos land.</p>
        <StartTourButton />
      </section>
    </div>
  );
}
