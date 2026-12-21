import { z } from 'zod';
import { animePlanSchema, reviewAnime, type AnimePlan, type AnimePolicy } from './preflight';
import type { Story } from './story';

const take = z.object({
  id: z.uuid(),
  revision: z.int().positive(),
  shot: z.string(),
  attempt: z.int().positive(),
  units: z.int().positive(),
  status: z.enum(['held', 'submitting', 'running', 'ready', 'failed', 'cancelled']),
  task: z.string().nullable(),
  result: z.string().nullable(),
  approved: z.boolean(),
});
export type AnimeTake = z.infer<typeof take>;
const reply = z.object({ take, claimed: z.boolean() });
const design = z.strictObject({
  version: z.string().min(1).max(64),
  description: z.string().trim().min(1).max(500),
});
export type Design = z.infer<typeof design>;
type Snapshot = {
  provider: 'simulation';
  plan: AnimePlan;
  policy: AnimePolicy;
  designs: Design[];
  prices: Record<string, number>;
  cap: number;
  /** The creator's own story, when the plan was compiled from one. */
  story?: Story;
};
type Project = {
  balance: { held: number; spent: number; available: number };
  revision: number;
  snapshot: Snapshot;
  takes: AnimeTake[];
};
export type Command = (command: Record<string, unknown>) => Promise<unknown>;

// Provider acceptance and lookup must use the same durable operation ID.
// Unknown acceptance is never permission to buy another take.
export interface PilotProvider {
  submit(operation: string): Promise<string>;
  lookup(operation: string): Promise<string | null>;
  inspect(
    task: string
  ): Promise<{ outcome: 'pending' | 'failed' } | { outcome: 'ready'; result: string }>;
}

export function animeProject(command: Command) {
  const run = async (op: string, revision: number, args: Record<string, unknown>) =>
    reply.parse(await command({ op, revision, ...args }));
  async function load(revision?: number): Promise<Project> {
    const data = (await command({ op: 'load', revision })) as Project;
    const takes = z.array(take).parse(data.takes);
    const held = takes
      .filter((t) => ['held', 'submitting', 'running'].includes(t.status))
      .reduce((sum, t) => sum + t.units, 0);
    const spent = takes.filter((t) => t.status === 'ready').reduce((sum, t) => sum + t.units, 0);
    return {
      ...data,
      takes,
      balance: { held, spent, available: data.snapshot.cap - held - spent },
    };
  }
  async function save(
    revision: number,
    input: AnimePlan,
    policy: AnimePolicy,
    memory: Design[],
    story?: Story
  ) {
    const plan = animePlanSchema.parse(input);
    const check = reviewAnime(plan, policy);
    if (!check.ready) throw Error(check.issues[0].message);
    const designs = z.array(design).max(128).parse(memory);
    if (
      new Set(designs.map((d) => d.version)).size !== designs.length ||
      designs.some((d) => !policy.bible.assets.some((a) => a.version === d.version && a.approved))
    )
      throw Error('Use unique approved designs.');
    const prices: Record<string, number> = {};
    for (const shot of plan.shots) {
      if (shot.video.model !== 'simulation') throw Error('Simulation only.');
      prices[shot.id] =
        shot.video.seconds * policy.models.find((m) => m.id === shot.video.model)!.rate;
    }
    const snapshot: Snapshot = {
      provider: 'simulation',
      plan,
      policy,
      designs,
      prices,
      cap: policy.cap,
      ...(story ? { story } : {}),
    };
    return z
      .object({ revision: z.int().positive() })
      .parse(await command({ op: 'save', revision, snapshot }));
  }
  async function advance(revision: number, id: string, provider: PilotProvider) {
    // Claim happens before the network call. On restart only reconcile an existing submission.
    const { take: current, claimed } = await run('claim', revision, { id });
    if (current.status === 'submitting') {
      const task = claimed ? await provider.submit(id) : await provider.lookup(id);
      if (!task) return current;
      return (await run('attach', revision, { id, task })).take;
    }
    if (current.status !== 'running' || !current.task) return current;
    const result = await provider.inspect(current.task);
    if (result.outcome === 'pending') return current;
    return (await run('finish', revision, { id, task: current.task, ...result })).take;
  }
  return {
    save,
    load,
    advance,
    reserve: async (revision: number, shot: string, attempt = 1) =>
      (await run('reserve', revision, { shot, attempt })).take,
    cancel: async (revision: number, id: string) => (await run('cancel', revision, { id })).take,
    approve: async (revision: number, id: string) => (await run('approve', revision, { id })).take,
  };
}
