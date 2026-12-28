'use server';

import { createHash } from 'crypto';
import { z } from 'zod';
import { createClient } from '@/infrastructure/supabase/server';
import { createAdminClient, hasSupabaseAdminEnv } from '@/infrastructure/supabase/admin';
import { BETA_LOCKED_MESSAGE, hasBetaAccess } from '@/core/services/beta-access';
import { checkRateLimit } from '@/core/utils/security/rate-limit';
import { fetchPublicBytes } from '@/core/utils/security/safe-fetch';
import { REFERENCE_BUCKET } from '@/core/validation/media-reference';
import { contentProblem } from '@/core/services/anime/story';
import { tagOf } from '@/core/services/anime/tags';
import { STUDIO_VOICE_IDS } from '@/core/config/voices';
import { sameLook } from '@/core/services/anime/looks';
import { imageKind } from '@/core/services/visio/memory';
import { pollQuickImage, startQuickImage } from '@/core/actions/quick-image';
import { animeStoriesOn } from '@/core/services/anime/access';
import {
  artPrompt,
  characterProblem,
  characterRows,
  characterText,
  characterView,
  roleText,
  styleProblem,
  CHARACTER_BUCKET,
  MAX_ART_BYTES,
  type Character,
  type PictureView,
} from '@/core/services/anime/characters';

type Failed = { error: string };
type Listed = { characters: Character[] };
const HOUR = 3600;
const NOT_YET = 'This part of My cast isn’t switched on yet. Nothing was changed.';

async function gate() {
  if (!animeStoriesOn()) return { error: 'Anime Studio isn’t open yet.' } as const;
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user) return { error: 'Please sign in to keep characters.' } as const;
  if (!(await hasBetaAccess(user.email))) return { error: BETA_LOCKED_MESSAGE } as const;
  if (!hasSupabaseAdminEnv()) return { error: 'My cast isn’t set up on this server yet.' } as const;
  const admin = createAdminClient();
  const run = async (command: Record<string, unknown>) => {
    const { data, error } = await admin.rpc('anime_character_command', {
      p_owner: user.id,
      p_command: command,
    });
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data;
  };
  return { admin, user, run } as const;
}
type Open = Exclude<Awaited<ReturnType<typeof gate>>, { error: string }>;

const PLAIN: Record<string, string> = {
  'Draft changed': 'This character changed in another tab. The latest version is shown now.',
  'Pictures missing': 'Add a face and a full-body picture first.',
  'Face first': 'Make the face first, so the body can match it.',
  'Character unavailable': 'That character is no longer in your cast.',
  'Character limit reached': 'You can keep up to 50 characters. Delete one you don’t use.',
  'Voice unavailable': 'That voice is no longer in Voice Studio. Choose another.',
  'Version limit reached': 'This character has 50 versions, the most it can keep.',
};
function explain(error: unknown): Failed {
  const e = error as { message?: string; code?: string };
  if (e.code === 'PGRST202') return { error: 'My cast isn’t set up on this server yet.' };
  if (e.message && PLAIN[e.message]) return { error: PLAIN[e.message] };
  console.error('[anime] character change failed', { code: e.code });
  return { error: 'That didn’t work. Nothing was changed; try again.' };
}
/** Runs one change and returns the whole cast as it now is. */
async function change(work: (g: Open) => Promise<Failed | void>): Promise<Listed | Failed> {
  try {
    const g = await gate();
    if ('error' in g) return { error: g.error! };
    const failed = await work(g);
    return failed ?? { characters: await list(g) };
  } catch (error) {
    return explain(error);
  }
}
async function list({ admin, run }: Open): Promise<Character[]> {
  const rows = characterRows.parse(await run({ op: 'list' }));
  const paths = [
    ...new Set(rows.flatMap((c) => c.versions ?? []).flatMap((v) => [v.face_path, v.body_path, v.extra_path])),
  ].filter((p): p is string => Boolean(p));
  const links = new Map<string, string>();
  if (paths.length) {
    const { data } = await admin.storage.from(CHARACTER_BUCKET).createSignedUrls(paths, HOUR);
    for (const d of data ?? []) if (d.path && d.signedUrl) links.set(d.path, d.signedUrl);
  }
  return characterView(rows, links);
}
async function draftRow(g: Open, character: string, version: string) {
  const rows = characterRows.parse(await g.run({ op: 'list' }));
  const draft = rows
    .find((c) => c.id === character)
    ?.versions?.find((v) => v.id === version && !v.approved_at);
  if (!draft) throw new Error('Draft changed');
  return draft;
}

export async function listCharacters() {
  return change(async () => {});
}

const ids = { character: z.uuid(), version: z.uuid() };
const command = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('create'), text: characterText, role: roleText.optional() }),
  z.strictObject({ op: z.literal('edit'), ...ids, text: characterText }),
  z.strictObject({ op: z.literal('draft'), character: z.uuid() }),
  z.strictObject({ op: z.literal('approve'), ...ids }),
  z.strictObject({ op: z.literal('discard'), ...ids }),
  z.strictObject({ op: z.literal('drop-extra'), ...ids }),
  z.strictObject({ op: z.literal('rename'), character: z.uuid(), name: characterText.shape.name }),
  z.strictObject({ op: z.literal('role'), character: z.uuid(), role: roleText }),
  z.strictObject({
    op: z.literal('voice'),
    character: z.uuid(),
    voice: z.union([z.enum(STUDIO_VOICE_IDS), z.uuid()]).nullable(),
  }),
  z.strictObject({ op: z.literal('archive'), character: z.uuid(), archived: z.boolean() }),
  z.strictObject({ op: z.literal('delete'), character: z.uuid() }),
]);
export async function changeCharacter(input: unknown): Promise<Listed | Failed> {
  const parsed = command.safeParse(input);
  if (!parsed.success)
    return { error: parsed.error.issues[0]?.message || 'Check the character’s details.' };
  const c = parsed.data;
  return change(async (g) => {
    const { admin, user, run } = g;
    if (!checkRateLimit(`anime-cast:${user.id}`, { max: 60, windowMs: 60_000 }).allowed)
      return { error: 'Please wait a moment, then try again.' };
    const about = 'role' in c && c.role ? contentProblem(c.role) : null;
    if (about) return { error: about };
    if (c.op === 'rename' || c.op === 'role' || c.op === 'voice') {
      const rows = characterRows.parse(await run({ op: 'list' }));
      // The database update that adds these may not have been run yet.
      if (rows.length && rows[0].role === undefined) return { error: NOT_YET };
      if (c.op === 'rename') {
        const problem = contentProblem(c.name);
        if (problem) return { error: problem };
        const tag = tagOf(c.name)?.toLowerCase();
        if (!tag) return { error: 'Use at least one letter or number in the name.' };
        const taken = rows.some((r) => {
          const v = r.archived || r.id === c.character ? null : r.versions?.findLast((x) => x.approved_at);
          return v && tagOf(v.name)?.toLowerCase() === tag;
        });
        if (taken) return { error: 'That name is already used. Please choose another.' };
      }
    }
    if ('text' in c) {
      const problem = characterProblem(c.text);
      if (problem) return { error: problem };
      const { text, ...rest } = c;
      await run({ ...rest, ...text });
      return;
    }
    if (c.op === 'approve') {
      const wrong = styleProblem(await draftRow(g, c.character, c.version));
      if (wrong) return { error: wrong };
    }
    const done = (await run(c)) as { films?: number; paths?: string[] };
    if (done.films)
      return {
        error: `${done.films === 1 ? 'A saved film uses' : done.films + ' saved films use'} this character, so it can’t be deleted. Hide it instead.`,
      };
    // The record is gone first; a leftover file is private and harmless.
    if (done.paths?.length) await admin.storage.from(CHARACTER_BUCKET).remove(done.paths);
  });
}

const view = z.enum(['face', 'body']);
const start = z.strictObject({ ...ids, view, note: z.string().trim().max(200).default('') });
/** Starts one picture. Uses one image generation, held and refunded like every other image. */
export async function startCharacterArt(
  input: unknown
): Promise<{ taskId: string; ticket: string } | Failed> {
  const parsed = start.safeParse(input);
  if (!parsed.success) return { error: 'Keep the change under 200 characters.' };
  const { character, version, view: which, note } = parsed.data;
  try {
    const g = await gate();
    if ('error' in g) return { error: g.error! };
    const draft = await draftRow(g, character, version);
    const problem = characterProblem({ ...draft, look: draft.look + '\n' + note });
    if (problem) return { error: problem };
    if (which === 'body' && !draft.face_path) return { error: PLAIN['Face first'] };
    if (which === 'body' && draft.face_style !== null && !sameLook(draft.face_style, draft.style))
      return { error: 'Redraw the face in the new style first, so the body can match it.' };
    const current = which === 'face' ? draft.face_path : draft.body_path;
    // Same person, new look: the old face is the reference for who they are.
    const restyle = Boolean(
      which === 'face' &&
      current &&
      draft.face_style !== null &&
      !sameLook(draft.face_style, draft.style)
    );
    const attached = [
      note || restyle ? current : null,
      which === 'body' ? draft.face_path : null,
    ].filter((p): p is string => Boolean(p));
    const references: string[] = [];
    if (attached.length) {
      const { data } = await g.admin.storage
        .from(CHARACTER_BUCKET)
        .createSignedUrls(attached, HOUR);
      for (const d of data ?? []) if (d.signedUrl) references.push(d.signedUrl);
      // A picture made without its reference would be a different person, so stop before spending.
      if (references.length !== attached.length)
        return { error: 'The earlier picture couldn’t be read. Nothing was used; try again.' };
    }
    const started = await startQuickImage({
      prompt: artPrompt(draft, which, note, {
        current: Boolean((note || restyle) && current),
        restyle,
        face: which === 'body',
      }),
      aspectRatio: which === 'face' ? '1:1' : '9:16',
      references,
    });
    return 'error' in started ? { error: started.error } : started.data;
  } catch (error) {
    return explain(error);
  }
}

const finish = z.strictObject({
  ...ids,
  view,
  taskId: z.string().max(120),
  ticket: z.string().max(64),
});
/** Checks a picture and, once it is ready, copies it into the creator's private cast. Safe to repeat. */
export async function finishCharacterArt(
  input: unknown
): Promise<{ waiting: true } | Listed | (Failed & { over?: true })> {
  const parsed = finish.safeParse(input);
  if (!parsed.success) return { error: 'Unknown picture.', over: true };
  const { character, version, view: which, taskId, ticket } = parsed.data;
  try {
    const g = await gate();
    if ('error' in g) return { error: g.error! };
    const status = await pollQuickImage({ taskId, ticket });
    if ('error' in status)
      return { error: status.error, over: status.error === 'Unknown image.' ? true : undefined };
    if (status.data.status === 'processing') return { waiting: true };
    if (status.data.status === 'failed') return { error: status.data.error, over: true };
    const bytes = await fetchPublicBytes(
      status.data.url,
      MAX_ART_BYTES,
      AbortSignal.timeout(20_000)
    );
    const saved = await store(g, {
      character,
      version,
      view: which,
      bytes,
      key: taskId,
      uploaded: false,
    });
    return saved ? { ...saved, over: true } : { characters: await list(g) };
  } catch (error) {
    const known = explain(error);
    return (error as Error)?.message === 'Draft changed' ||
      (error as Error)?.message === 'Character unavailable'
      ? { ...known, over: true }
      : known;
  }
}

async function store(
  g: Open,
  p: {
    character: string;
    version: string;
    view: PictureView;
    bytes: Buffer;
    key: string;
    uploaded: boolean;
  }
): Promise<Failed | void> {
  const draft = await draftRow(g, p.character, p.version);
  if (p.view === 'extra' && draft.extra_path === undefined) return { error: NOT_YET };
  const kind = imageKind(p.bytes);
  if (!kind) return { error: 'That file isn’t a picture we can use. Choose a PNG, JPEG or WebP.' };
  const file = createHash('sha256')
    // The same upload used for two views is one file, so it is never sent to the artist twice.
    .update(
      p.uploaded
        ? `${p.version}:${createHash('sha256').update(p.bytes).digest('hex')}`
        : `${p.version}:${p.view}:${p.key}`
    )
    .digest('hex')
    .slice(0, 32);
  const path = `${g.user.id}/${p.character}/${file}.${kind}`;
  const up = await g.admin.storage.from(CHARACTER_BUCKET).upload(path, p.bytes, {
    contentType: kind === 'jpg' ? 'image/jpeg' : `image/${kind}`,
    upsert: true,
  });
  if (up.error) return { error: 'The picture couldn’t be saved. Try again.' };
  await g.run({
    op: 'art',
    character: p.character,
    version: p.version,
    view: p.view,
    path,
    uploaded: p.uploaded,
  });
}

const upload = z.strictObject({
  ...ids,
  view: z.enum(['face', 'body', 'extra']),
  path: z.string().regex(/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(jpg|png|webp)$/),
  /** The creator ticked that they made this art or may use it. */
  mine: z.literal(true),
});
/** Uses the creator's own picture. The browser uploads to their private folder; this checks and moves it. */
export async function addUploadedArt(input: unknown): Promise<Listed | Failed> {
  const parsed = upload.safeParse(input);
  if (!parsed.success) return { error: 'Confirm that you may use this picture, then try again.' };
  const p = parsed.data;
  return change(async (g) => {
    if (!p.path.startsWith(`${g.user.id}/`))
      return { error: 'That picture isn’t yours. Upload it again.' };
    const { data } = await g.admin.storage.from(REFERENCE_BUCKET).download(p.path);
    if (!data) return { error: 'The upload couldn’t be read. Try again.' };
    if (data.size > MAX_ART_BYTES) return { error: 'Choose a picture under 15 MB.' };
    const failed = await store(g, {
      ...p,
      bytes: Buffer.from(await data.arrayBuffer()),
      key: p.path,
      uploaded: true,
    });
    if (failed) return failed;
    await g.admin.storage.from(REFERENCE_BUCKET).remove([p.path]);
  });
}
