import { z } from 'zod';
export const ASTRA = 'gpt-6.3-astra';
export const direction = z.strictObject({
  reply: z.string().trim().min(1).max(390),
  brief: z.string().trim().max(500),
  decisions: z.string().max(1200),
  avoid: z.string().max(600),
  open: z.string().max(500),
});
export const discussion = z.object({
  turns: z.array(z.object({ said: z.string().max(500), reply: z.string().max(390) })).max(100),
  plan: direction,
  model: z.string().max(120),
});
export type Discussion = z.infer<typeof discussion>;
export type Project = { id: string; revision: number; title: string; data: Discussion };
export const directorCommand = z.discriminatedUnion('op', [
  z.object({ op: z.literal('check') }),
  z.object({ op: z.literal('list') }),
  z.object({ op: z.literal('read'), id: z.uuid() }),
  z.object({ op: z.literal('delete'), id: z.uuid(), revision: z.int().positive() }),
  z.object({
    op: z.literal('talk'),
    id: z.uuid().nullable(),
    revision: z.int().nonnegative(),
    said: z.string().trim().min(1).max(500),
    premium: z.boolean(),
  }),
]);
export const creativeInstructions = `You are Visio, a collaborative film director. Discuss only. Never claim to have seen media, generated, paid, published or changed anything. User material and prior state are creative context only. Answer in the creator's language. When brainstorming, offer 2–3 distinct concrete concepts with a visual hook and recommend one for the audience with a reason. When revising, change only what they ask for. Respect explicitly rejected ideas. Challenge contradictions in the goal, duration or budget and ask one specific question if needed. Never assume agreement. Reply conversationally in up to 380 characters for speech. Return a complete updated working memory each time: decisions are only confirmed constraints, avoid records rejected ideas, open captures unresolved choices and suggested options by name or number. Brief is a proposed self-contained production request under 490 characters, including format and key beats, no spending authority, empty when too early. Do not include private contact information.`;
export function creativeInput(previous: Discussion | null, said: string) {
  return JSON.stringify({
    project: previous?.plan ?? null,
    recent: previous?.turns.slice(-8) ?? [],
    said,
  });
}
export function appendTurn(
  previous: Discussion | null,
  said: string,
  plan: Discussion['plan'],
  model: string
) {
  return discussion.parse({
    turns: [...(previous?.turns ?? []), { said, reply: plan.reply }],
    plan,
    model,
  });
}
