/** Characters a creator keeps: what they look like, their two reference pictures, and their versions. */
import { z } from 'zod';
import { drawingStyle, lookName, sameLook } from './looks';
import { contentProblem, same, type Story } from './story';

export const CHARACTER_BUCKET = 'anime-characters';
export const MAX_ART_BYTES = 15 * 1024 * 1024;

export const characterText = z.strictObject({
  name: z.string().trim().min(1, 'Give your character a name.').max(32),
  look: z.string().trim().min(10, 'Describe how they look in a little more detail.').max(300),
  style: z.string().trim().max(150).default(''),
});
export type CharacterText = z.infer<typeof characterText>;
export type ArtView = 'face' | 'body';
/** The third picture is the creator's own (a side view, an expression); it is never drawn here. */
export type PictureView = ArtView | 'extra';
export const MAX_ROLE = 40;
export const roleText = z.string().trim().max(MAX_ROLE, `Keep the role under ${MAX_ROLE + 1} characters.`);

const row = z.object({
  id: z.uuid(),
  number: z.int().positive(),
  name: z.string(),
  look: z.string(),
  style: z.string(),
  face_path: z.string().nullable(),
  body_path: z.string().nullable(),
  face_style: z.string().nullable(),
  body_style: z.string().nullable(),
  // Missing until 0072 has been run.
  extra_path: z.string().nullish(),
  extra_style: z.string().nullish(),
  approved_at: z.string().nullable(),
});
export const characterRows = z.array(
  z.object({
    id: z.uuid(),
    archived: z.boolean(),
    role: z.string().optional(),
    voice: z.string().nullish(),
    versions: z.array(row).nullable(),
  })
);
/** What the screens see: links instead of storage paths. */
export type CharacterVersion = CharacterText & {
  id: string;
  number: number;
  approved: boolean;
  face: string | null;
  body: string | null;
  /** The style each picture was really drawn in, which can lag behind the words. */
  faceStyle: string | null;
  bodyStyle: string | null;
  extra?: string | null;
  extraStyle?: string | null;
};
export type Character = {
  id: string;
  archived: boolean;
  /** Their part in the story, such as "Main hero". */
  role?: string;
  /** A ready voice, or the id of one the creator made in Voice Studio. */
  voice?: string | null;
  versions: CharacterVersion[];
};

export function characterView(input: unknown, links: Map<string, string>): Character[] {
  const link = (path: string | null) => (path ? (links.get(path) ?? null) : null);
  return characterRows.parse(input).flatMap((c) =>
    c.versions?.length
      ? [
          {
            id: c.id,
            archived: c.archived,
            role: c.role ?? '',
            voice: c.voice ?? null,
            versions: c.versions.map((v) => ({
              id: v.id,
              number: v.number,
              name: v.name,
              look: v.look,
              style: v.style,
              approved: Boolean(v.approved_at),
              face: link(v.face_path),
              body: link(v.body_path),
              faceStyle: v.face_style,
              bodyStyle: v.body_style,
              extra: link(v.extra_path ?? null),
              extraStyle: v.extra_style ?? null,
            })),
          },
        ]
      : []
  );
}
export const draftOf = (c: Character) => c.versions.find((v) => !v.approved) ?? null;
export const approvedOf = (c: Character) => c.versions.findLast((v) => v.approved) ?? null;

export function characterProblem(t: CharacterText) {
  return contentProblem([t.name, t.look, t.style].join('\n'));
}

/** Pictures drawn in one of our looks can't be approved under another. */
export function styleProblem(v: {
  style: string;
  face_style: string | null;
  body_style: string | null;
  extra_style?: string | null;
}) {
  const stale = [v.face_style, v.body_style, v.extra_style ?? null].find((s) => s !== null && !sameLook(s, v.style));
  return stale === undefined || stale === null
    ? null
    : `The pictures were drawn in ${lookName(stale)}. Draw them again in ${lookName(v.style)}, or change the style back.`;
}

const CLEAN =
  'Original character. Plain light grey background, even light, no props. No text, letters, logos or watermarks.';
/** The picture prompt. `from` says which references are attached, in order. */
export function artPrompt(
  t: CharacterText,
  view: ArtView,
  note: string,
  from: { current: boolean; face: boolean; restyle?: boolean }
) {
  const style = t.style ? ` Drawing style: ${drawingStyle(t.style).replace(/\.$/, '')}.` : '';
  const who = `Original Japanese 2D anime model sheet of one person. Preserve age, facial landmarks, iris shape, hair parting, garment seams and accessory placement in every view. ${t.name}: ${t.look}`;
  const change = note.trim().replace(/[.!]+$/, '');
  if (from.restyle && from.current)
    return `Redraw the person in the first reference image in a new drawing style. Keep the same person: face shape, eyes, hair, clothes and proportions, with the same framing. Do not copy the old line work, shading or colours of light.${
      change ? ` Also change this: ${change}.` : ''
    } The character is ${t.look}${style} ${CLEAN}`;
  if (change && from.current)
    return `Edit the first reference image. Change only this: ${change}. Keep the same person, face, hair, clothes, framing and drawing style.${
      from.face ? ' The second reference image is their approved face; keep matching it.' : ''
    } The character is ${t.look}${style} ${CLEAN}`;
  return view === 'face'
    ? `${who} Head and shoulders, facing forward, calm expression, whole face and hair visible. One large front view with smaller matching three-quarter and profile studies beside it, showing determination and surprise.${style} ${CLEAN}`
    : `${who} Full body from head to shoes, standing straight, facing forward, arms relaxed, complete outfit visible. Add matching side and rear views. Keep the same height, costume layers, colour blocks, handedness and weapon dimensions in every view.${
        from.face ? ' Match the reference image exactly: same face, hair and colours.' : ''
      }${style} ${CLEAN}`;
}

/** Ready to use in a story. */
export type SavedCharacter = {
  style: string;
  character: string;
  version: string;
  number: number;
  name: string;
  look: string;
  role?: string;
};
export function savedCharacters(list: Character[]): SavedCharacter[] {
  return list.flatMap((c) => {
    const v = c.archived ? null : approvedOf(c);
    return v
      ? [
          {
            character: c.id,
            version: v.id,
            number: v.number,
            name: v.name,
            look: v.look,
            style: v.style,
            role: c.role ?? '',
          },
        ]
      : [];
  });
}

/** Every approved version, including older ones that films are still pinned to. */
export function everyVersion(rows: unknown): SavedCharacter[] {
  return characterRows
    .parse(rows)
    .flatMap((c) =>
      (c.versions ?? []).flatMap((v) =>
        v.approved_at
          ? [
              {
                character: c.id,
                version: v.id,
                number: v.number,
                name: v.name,
                look: v.look,
                style: v.style,
                role: c.role ?? '',
              },
            ]
          : []
      )
    );
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function rename(text: string, from: string, to: string, max: number) {
  if (!from.trim() || same(from, to)) return text;
  return text
    .replace(
      new RegExp(`(?<![\\p{L}\\p{N}])${escape(from.trim())}(?![\\p{L}\\p{N}])`, 'giu'),
      () => to
    )
    .slice(0, max);
}
/**
 * Puts a saved character in place of a story's cast member, everywhere they are named.
 * Returns why not when that character already plays someone else.
 */
export function castSaved(s: Story, id: string, saved: SavedCharacter): Story | string {
  const now = s.cast.find((c) => c.id === id);
  if (!now) return 'That character isn’t in this story.';
  if (
    s.cast.some(
      (c) => c.id !== id && (c.pin?.character === saved.character || same(c.name, saved.name))
    )
  )
    return `${saved.name} is already in this story.`;
  const swap = (text: string, max: number) => rename(text, now.name, saved.name, max);
  return {
    ...s,
    cast: s.cast.map((c) =>
      c.id === id
        ? {
            id,
            name: saved.name,
            look: saved.look,
            pin: { character: saved.character, version: saved.version, number: saved.number },
          }
        : c
    ),
    facts: s.facts.map((f) => ({ ...f, name: swap(f.name, 32) })),
    shots: s.shots.map((x) => ({
      ...x,
      action: swap(x.action, 300),
      line: x.line && { ...x.line, text: swap(x.line.text, 120) },
      changes: x.changes.map((c) => ({ ...c, how: swap(c.how, 120) })),
    })),
  };
}
/** Lets a story's copy be edited on its own. The saved character is untouched. */
export function unpin(s: Story, id: string): Story {
  return { ...s, cast: s.cast.map((c) => (c.id === id ? { id, name: c.name, look: c.look } : c)) };
}
/** The shots a character is seen or heard in, counted from 1. */
export function shotsWith(s: Story, id: string) {
  return s.shots.flatMap((x, i) => (x.cast.includes(id) || x.line?.speaker === id ? [i + 1] : []));
}
/** Pins every cast member who is a saved character by name, using the saved look. */
export function pinSaved(s: Story, saved: SavedCharacter[]): Story {
  return saved.reduce((story, c) => {
    const member = story.cast.find((m) => same(m.name, c.name));
    const next = member && castSaved(story, member.id, c);
    return next && typeof next !== 'string' ? next : story;
  }, s);
}
/** What the server checks before saving: pinned characters must be the owner's, unaltered. */
export function pinProblem(s: Story, owned: SavedCharacter[]): string | null {
  for (const c of s.cast) {
    if (!c.pin) continue;
    const real = owned.find(
      (o) => o.version === c.pin!.version && o.character === c.pin!.character
    );
    if (!real)
      return `${c.name} is no longer in your cast. Choose another character or edit this one on its own.`;
    if (real.name !== c.name || real.look !== c.look || real.number !== c.pin.number)
      return `${c.name} doesn’t match your saved character. Choose them again.`;
  }
  return null;
}
