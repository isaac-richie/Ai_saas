import Link from 'next/link';
import { ArrowUpRight } from '@/interface/components/ui/icons';
import { getProjects } from '@/core/actions/projects';
import { CreateProjectDialog } from '@/interface/components/dashboard/CreateProjectDialog';
import { ProjectList } from '@/interface/components/dashboard/ProjectList';
import { StartCards } from '@/interface/components/dashboard/StartCards';
import { StartTourButton } from '@/interface/components/onboarding/StartTourButton';
import { WorkspaceHeading } from '@/interface/components/layout/WorkspaceHeading';
import { ErrorStatePanel } from '@/interface/components/ui/state-panels';

export const metadata = { title: 'Home' };

export default async function DashboardPage() {
  const result = await getProjects();
  const projects = result.data || [];

  return (
    <div className="workspace-page">
      <WorkspaceHeading
        label="HOME"
        title="What do you want to make today?"
        description="Pick a starting point. You can switch any time."
      />
      {result.error ? (
        <ErrorStatePanel
          compact
          title="Projects couldn't load"
          description="Refresh the page to try again. Your existing projects have not been changed."
        />
      ) : null}
      <StartCards />
      {process.env.NEXT_PUBLIC_ANIME_STUDIO === 'true' && (
        <Link className="workspace-text-link inline-flex items-center gap-2 py-3" href="/dashboard/anime">
          Anime Studio · Create an animated short <ArrowUpRight size={16} />
        </Link>
      )}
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
      <section className="workspace-guide workspace-guide--slim">
        <p><span className="text-[#ece6d6]">New here?</span> A 30-second tour shows where to create and where your videos land.</p>
        <StartTourButton />
      </section>
    </div>
  );
}
