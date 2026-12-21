'use server';

import { z } from 'zod';
import { createClient } from '@/infrastructure/supabase/server';
import { createAdminClient } from '@/infrastructure/supabase/admin';
import { hasBetaAccess } from '@/core/services/beta-access';
import { animeProject, type PilotProvider } from '@/core/services/anime/projects';
import { animePlanSchema } from '@/core/services/anime/preflight';
import { pilotPolicy, pilotDesigns } from '@/core/services/anime/platform-seven';
import { checkStory, storySchema } from '@/core/services/anime/story';
import { everyVersion, pinProblem } from '@/core/services/anime/characters';
import { compileStory } from '@/core/services/anime/compile';

// No paid provider, external media, client-supplied pricing or production entry point.
const simulated: PilotProvider = {
  async submit(id) {
    return 'pilot-' + id;
  },
  async lookup(id) {
    return 'pilot-' + id;
  },
  async inspect(task) {
    return { outcome: 'ready', result: 'simulation:' + task };
  },
};
const revision = z.int().positive();
const request = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('load'), revision: revision.optional() }),
  z.strictObject({ op: z.literal('save'), revision: z.int().nonnegative(), plan: animePlanSchema }),
  // A custom story is compiled and checked again here; the browser never sends its rules or prices.
  z.strictObject({
    op: z.literal('save-story'),
    revision: z.int().nonnegative(),
    story: storySchema,
  }),
  z.strictObject({
    op: z.literal('reserve'),
    revision,
    shot: z.string().min(1).max(64),
    attempt: z.int().positive(),
  }),
  ...(['advance', 'approve', 'cancel'] as const).map((op) =>
    z.strictObject({ op: z.literal(op), revision, id: z.uuid() })
  ),
]);

export async function pilotOperation(projectId: string, input: unknown) {
  if (process.env.NODE_ENV === 'production') return { error: 'Pilot disabled.' };
  const parsed = request.safeParse(input);
  if (!z.uuid().safeParse(projectId).success || !parsed.success)
    return { error: 'Invalid pilot request.' };
  try {
    const db = await createClient();
    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user || !(await hasBetaAccess(user.email))) return { error: 'Sign in with beta access.' };
    const req = parsed.data;
    const admin = createAdminClient();
    const project = animeProject(async (command) => {
      const { data, error } = await admin.rpc('anime_pilot_command', {
        p_owner: user.id,
        p_project: projectId,
        p_command: command,
      });
      if (error) throw Error(error.message);
      return data;
    });
    switch (req.op) {
      case 'load':
        return { saved: await project.load(req.revision) };
      case 'save':
        return { data: await project.save(req.revision, req.plan, pilotPolicy, pilotDesigns) };
      case 'save-story': {
        const issue = checkStory(req.story)[0];
        if (issue) return { error: issue.message };
        if (req.story.cast.some((c) => c.pin)) {
          const owned = await admin.rpc('anime_character_command', {
            p_owner: user.id,
            p_command: { op: 'list' },
          });
          if (owned.error)
            return { error: 'Your saved characters couldn’t be checked. Try again.' };
          const wrong = pinProblem(req.story, everyVersion(owned.data));
          if (wrong) return { error: wrong };
        }
        const { plan, policy, designs } = compileStory(req.story);
        return { data: await project.save(req.revision, plan, policy, designs, req.story) };
      }
      case 'reserve':
        return { data: await project.reserve(req.revision, req.shot, req.attempt) };
      case 'advance':
        return { data: await project.advance(req.revision, req.id, simulated) };
      case 'approve':
        return { data: await project.approve(req.revision, req.id) };
      case 'cancel':
        return { data: await project.cancel(req.revision, req.id) };
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : '';
    if (message === 'Revision unavailable' && parsed.data.op === 'load' && !parsed.data.revision)
      return { empty: true };
    return {
      error: [
        'Budget exceeded',
        'Revision changed',
        'Take not ready',
        'Shot already in progress',
      ].includes(message)
        ? message
        : 'Pilot operation unavailable. Reload the project and check the local database setup.',
    };
  }
}

export async function pilotProjects() {
  if (process.env.NODE_ENV === 'production') return { error: 'Pilot disabled.' };
  try {
    const db = await createClient();
    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user || !(await hasBetaAccess(user.email)))
      return { error: 'Sign in with beta access to load saved projects.' };
    const { data, error } = await db
      .from('projects')
      .select('id,name')
      .eq('user_id', user.id)
      .limit(100);
    if (error || !data) return { error: 'Could not load projects.' };
    return { projects: data.map((p) => ({ id: String(p.id), name: String(p.name) })) };
  } catch {
    return { error: 'The local database connection is unavailable.' };
  }
}
