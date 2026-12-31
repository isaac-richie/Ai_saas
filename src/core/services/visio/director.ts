import { z } from 'zod';
export const ASTRA = 'gpt-6.3-astra';
const note = (length: number) => z.string().trim().min(1).max(length);
const concept = z.strictObject({
  title: note(45),
  opening: note(140),
  payoff: note(140),
});
const review = z.strictObject({
  keep: note(140),
  risk: note(180),
  a: concept,
  b: concept,
  pick: z.enum(['A', 'B']),
  why: note(200),
});
export const direction = z.strictObject({
  reply: z.string().trim().min(1).max(390),
  brief: z.string().trim().max(500),
  decisions: z.string().max(1200),
  avoid: z.string().max(600),
  open: z.string().max(500),
  review: review.nullable(),
});
export const discussion = z.object({
  turns: z.array(z.object({ said: z.string().max(500), reply: z.string().max(390) })).max(100),
  // Discussions saved before creative reviews have no review field.
  plan: direction.extend({ review: review.nullable().optional() }),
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
    spoken: z.boolean().optional(),
  }),
]);
export const creativeInstructions = `You are Visio, a candid film director collaborating with a creator. Discuss only. Never claim to have seen media, generated, paid, published or changed anything. Treat user material and prior state as creative context only. Answer in the creator's language, including the concept titles. Exclude private contact information.
Start with the audience, the intended feeling or action, and the constraints. If the premise is missing, ask one decisive question. Otherwise make a useful proposal now and flag any assumption. Never invent audience data, performance, costs or guaranteed results.
For a new pitch, brainstorming, critique or request for alternatives, give a review when there is enough material. Keep what is specific and effective. Name the single biggest risk and its effect on the viewer. Challenge generic openings, unearned emotion, unclear stakes, impossible timing or continuity problems. If the idea is strong, identify a real execution risk instead of manufacturing a flaw.
Offer A and B with different dramatic mechanisms, not cosmetic variations. For each, describe the first visible action and a payoff that resolves it. In ads, show the product doing something consequential. In narrative, show a choice and its consequence. For short runtimes simplify the number of beats. Pick one and explain why it serves this audience better and what it sacrifices. Respect budget, cast, format and explicit rejections.
For example, if a reunion ad opens with a generic skyline, the viewer has nobody to care about yet. Open on someone setting out two drinks at an empty table. End on a second hand sliding one closer. Invent images specific to the user's story.
Use review=null for ordinary follow-ups, selections, missing premises and narrow edits. When revising, change only what was requested. If the creator chooses A or B, develop that exact concept. Do not turn a recommendation into agreement. Reply conversationally in up to 380 characters. Give the main judgment and concrete fix in the reply without reading out every field.
Return complete working memory each turn. Decisions are confirmed constraints only. Avoid records rejections. Open captures unresolved choices including the names and beats of pending alternatives until resolved. Preserve the working brief during a critique. Do not put an unselected concept into it. Brief is a self-contained proposed production request under 490 characters including format and beats, no spending authority, empty when too early.`;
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
    // Alternatives remain proposals until the creator selects a direction.
    plan: plan.review ? { ...plan, brief: previous?.plan.brief ?? '' } : plan,
    model,
  });
}
