import { SIMPLE_STUDIO } from '@/core/config/studio-navigation';
import Link from 'next/link';
import { ArrowUpRight } from '@/interface/components/ui/icons';
import { FastVideoStudio } from '@/interface/components/fast-video/FastVideoStudio';
import { createClient } from '@/infrastructure/supabase/server';
import { WorkspaceHeading } from '@/interface/components/layout/WorkspaceHeading';
import { ProductionDesk } from '@/interface/components/fast-video/ProductionDesk';
import { CreateModeSwitch } from '@/interface/components/fast-video/CreateModeSwitch';

export const metadata = { title: 'Create' };

export default async function FastVideoPage({ searchParams }: { searchParams?: Promise<{ mode?: string }> }) {
  const params = await searchParams;
  // The picker needs names only. Avoid thumbnail history, shot counts and one round trip per project.
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  const { data, error } = user ? await db.from('projects')
    .select('id,name,scenes(id,name)')
    .eq('user_id', user.id)
    .order('updated_at', { ascending: false })
    .order('sequence_order', { referencedTable: 'scenes', ascending: true })
    : { data: [], error: null };
  if (error) console.error('Create picker unavailable', error.code);
  const projectsWithScenes = data ?? [];
  return (
    <div className="workspace-page workspace-fast">
      {SIMPLE_STUDIO ? <h1 className="sr-only">Create</h1> : <WorkspaceHeading
        label="CREATE"
        title="What will you make today?"
        description="Describe it in a sentence. We'll turn it into a cinematic video."
        actions={
          <Link href="/dashboard/gallery" className="workspace-secondary-link max-md:!hidden">
            My videos <ArrowUpRight size={16} />
          </Link>
        }
      />}
      <CreateModeSwitch
        initialMode={params?.mode === 'film' ? 'film' : 'quick'}
        quick={<FastVideoStudio projects={projectsWithScenes} />}
        film={<ProductionDesk key={user?.id} owner={user?.id} />}
      />
    </div>
  );
}
