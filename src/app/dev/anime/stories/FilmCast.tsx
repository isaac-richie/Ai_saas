'use client';
import { useEffect, useRef, useState } from 'react';
import { PencilSimple, Plus, X } from '@phosphor-icons/react';
import {
  approvedOf,
  MAX_ROLE,
  type Character,
  type CharacterVersion,
  type SavedCharacter,
} from '@/core/services/anime/characters';
import { lookName, sameLook } from '@/core/services/anime/looks';
import { lookFromPicture, nextName, tagOf } from '@/core/services/anime/tags';
import { MAX_CAST } from '@/core/services/anime/story';
import CharacterDetails, { tagColour } from '../cast/CharacterDetails';
import type { castApi } from '../cast/api';

export const MAX_FILM_CAST = MAX_CAST;
/** The face, the full body and one more view. */
const PICTURES = ['Main', 'Full body', 'Another view'] as const;
export type FilmCastApi = { change: typeof castApi.change; upload: typeof castApi.upload };

const field =
  'mt-1.5 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2.5 text-base text-white placeholder:text-white/40 focus:border-amber-200 focus:outline-none focus:ring-2 focus:ring-amber-200/15';
const button =
  'min-h-11 rounded-xl border border-white/20 px-4 py-2 text-sm hover:border-amber-100 disabled:opacity-40 disabled:hover:border-white/20';

/** Who is in this film: chosen characters with their tags, the rest of the cast, and a way to add one from a picture. */
export default function FilmCast({
  mine,
  usable,
  picked,
  look,
  disabled,
  api,
  onChoose,
  onTag,
  onAdded,
  onChanged,
  onRenamed,
}: {
  mine: Character[];
  usable: SavedCharacter[];
  picked: SavedCharacter[];
  look: string;
  disabled: boolean;
  api: FilmCastApi;
  onChoose: (characters: string[]) => void;
  onTag: (tag: string) => void;
  onAdded: (characters: Character[], added: string) => void;
  onChanged: (characters: Character[]) => void;
  onRenamed: (from: string, to: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const [adding, setAdding] = useState(false);
  const full = picked.length >= MAX_FILM_CAST;
  const ids = picked.map((c) => c.character);
  const others = usable.filter((c) => !ids.includes(c.character));
  const face = (id: string) => {
    const c = mine.find((m) => m.id === id);
    return c ? (approvedOf(c)?.face ?? null) : null;
  };
  async function change(command: Record<string, unknown>) {
    setSaving(true);
    setProblem('');
    try {
      const r = await api.change(command);
      if ('error' in r) {
        setProblem(r.error);
        return null;
      }
      onChanged(r.characters);
      return r.characters;
    } catch {
      setProblem('Couldn’t reach your cast. Try again.');
      return null;
    } finally {
      setSaving(false);
    }
  }
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend>
        Characters{' '}
        <span className="text-white/50">(optional, up to {MAX_FILM_CAST} from pictures)</span>
      </legend>
      {picked.length > 0 && (
        <ul className="mt-2 divide-y divide-white/10">
          {picked.map((c, i) => {
            const tag = tagOf(c.name) ?? '@Image' + (i + 1);
            const who = mine.find((m) => m.id === c.character);
            const clash = look.trim() !== '' && !sameLook(c.style, look);
            return (
              <li
                key={c.character}
                data-film-cast={c.name}
                className="flex flex-wrap items-center gap-3 py-2.5"
              >
                <Face src={face(c.character)} name={c.name} />
                <span className="min-w-0 flex-1">
                  <button
                    type="button"
                    className={'min-h-8 max-w-full truncate rounded-lg border px-2 text-left text-sm font-medium hover:bg-white/5 ' +
                      tagColour(i)
                    }
                    title="Put this tag in your idea"
                    onClick={() => onTag(tag)}
                  >
                    {tag}
                  </button>
                  <span className="block truncate text-xs text-white/55">
                    Image {i + 1} · {c.role ? c.role + ' · ' : ''}
                    {c.look}
                  </span>
                  {clash && (
                    <span className="block text-xs text-amber-100">
                      Their pictures were made for {lookName(c.style)}. This film is{' '}
                      {lookName(look)}, so they’ll need new pictures.
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  aria-label={`Name, role and voice for ${c.name}`}
                  aria-expanded={editing === c.character}
                  className="grid size-11 shrink-0 place-items-center text-white/60 hover:text-white"
                  onClick={() => {
                    setProblem('');
                    setEditing(editing === c.character ? null : c.character);
                  }}
                >
                  <PencilSimple size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label={`Take ${c.name} out of this film`}
                  className="grid size-11 shrink-0 place-items-center text-white/60 hover:text-white"
                  onClick={() => onChoose(ids.filter((x) => x !== c.character))}
                >
                  <X size={16} aria-hidden />
                </button>
                {editing === c.character && who && (
                  <div data-testid="character-details" className="w-full pb-2">
                    <CharacterDetails
                      character={who}
                      name={c.name}
                      disabled={saving}
                      onChange={change}
                      onRenamed={onRenamed}
                      onDone={() => setEditing(null)}
                    />
                    {problem && (
                      <p role="alert" className="mt-2 text-sm text-rose-200">
                        {problem}
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {others.length > 0 && !full && (
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="From my cast">
          {others.map((c) => (
            <button
              type="button"
              key={c.character}
              className={button + ' inline-flex items-center gap-2 !px-3'}
              onClick={() => onChoose([...ids, c.character])}
            >
              <Plus size={14} aria-hidden />
              {c.name}
            </button>
          ))}
        </div>
      )}
      {adding ? (
        <NewCharacter
          api={api}
          look={look}
          known={mine}
          onCancel={() => setAdding(false)}
          onAdded={(list, id) => {
            setAdding(false);
            onAdded(list, id);
          }}
        />
      ) : full ? (
        <p className="mt-2 text-xs text-white/55">
          A film can have {MAX_FILM_CAST} characters. Take one out to add another.
        </p>
      ) : (
        <button
          type="button"
          className={button + ' mt-2 inline-flex items-center gap-2'}
          onClick={() => setAdding(true)}
        >
          <Plus size={16} aria-hidden />
          Add a character from a picture
        </button>
      )}
    </fieldset>
  );
}

function Face({ src, name }: { src: string | null; name: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return src && failed !== src ? (
    // Signed private links must not pass through the image optimizer.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={name}
      onError={() => setFailed(src)}
      className="size-14 shrink-0 rounded-lg object-cover object-top"
    />
  ) : (
    <span
      aria-hidden
      className="grid size-14 shrink-0 place-items-center rounded-lg bg-white/10 text-lg text-white/60"
    >
      {name.slice(0, 1)}
    </span>
  );
}

type Picked = { file: File; preview: string };
function NewCharacter({
  api,
  look,
  known,
  onCancel,
  onAdded,
}: {
  api: FilmCastApi;
  look: string;
  known: Character[];
  onCancel: () => void;
  onAdded: (characters: Character[], added: string) => void;
}) {
  const [name, setName] = useState('');
  const [details, setDetails] = useState('');
  const [role, setRole] = useState('');
  const [pictures, setPictures] = useState<Picked[]>([]);
  const [mine, setMine] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const open = useRef<Picked[]>([]);
  useEffect(() => {
    open.current = pictures;
  }, [pictures]);
  useEffect(() => () => open.current.forEach((p) => URL.revokeObjectURL(p.preview)), []);

  function add(files: File[]) {
    const fit = files.slice(0, PICTURES.length - pictures.length);
    setError(
      files.length > fit.length ? 'Three pictures are enough: the face, the full body, then one more view.' : ''
    );
    setPictures([
      ...pictures,
      ...fit.map((file) => ({ file, preview: URL.createObjectURL(file) })),
    ]);
  }
  function remove(at: number) {
    URL.revokeObjectURL(pictures[at].preview);
    setPictures(pictures.filter((_, i) => i !== at));
  }

  async function save() {
    const called = name.trim() || nextName(known.flatMap((c) => c.versions.map((v) => v.name)));
    if (!tagOf(called)) return setError('Use at least one letter or number in the name.');
    // Only names that can be chosen can clash; a hidden or unfinished character is out of the way.
    if (
      known.some((c) => {
        const v = c.archived ? null : approvedOf(c);
        return v && tagOf(v.name)?.toLowerCase() === tagOf(called)?.toLowerCase();
      })
    )
      return setError('That name is already used. Please choose another.');
    if (!mine) return setError('Please confirm you may use these pictures.');
    setError('');
    let character = '';
    try {
      setBusy('Saving…');
      const before = new Set(known.map((c) => c.id));
      const made = await api.change({
        op: 'create',
        text: { name: called, look: lookFromPicture(details), style: look },
        ...(role.trim() ? { role: role.trim() } : {}),
      });
      if ('error' in made) return setError(made.error);
      // Newest first, so this is the one just made even if another tab added some.
      const draft = made.characters.find((c) => !before.has(c.id) && isDraft(c, called));
      if (!draft) return setError('That didn’t save. Try again.');
      character = draft.id;
      const version = draft.versions[0].id;
      const views = (['face', 'body', 'extra'] as const).slice(0, Math.max(2, pictures.length));
      for (const [i, view] of views.entries()) {
        setBusy(pictures.length > 1 ? `Uploading picture ${i + 1} of ${pictures.length}…` : 'Uploading…');
        // One picture stands for both views.
        const sent = await api.upload(
          { character, version, view },
          (pictures[i] ?? pictures[0]).file
        );
        if ('error' in sent) throw new Error(sent.error);
      }
      setBusy('Finishing…');
      const done = await api.change({ op: 'approve', character, version });
      if ('error' in done) throw new Error(done.error);
      onAdded(done.characters, character);
    } catch (e) {
      // Nothing half-made is left in the cast. What was typed stays here for another try.
      if (character) await api.change({ op: 'delete', character }).catch(() => {});
      setError(
        e instanceof Error && e.message ? e.message : 'The upload didn’t finish. Try again.'
      );
    } finally {
      setBusy('');
    }
  }

  return (
    <div
      data-testid="new-character"
      className="mt-3 border-l border-amber-200/40 pl-4"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (!busy) add([...e.dataTransfer.files]);
      }}
    >
      <div className="flex flex-wrap items-start gap-3">
        {pictures.map((p, i) => (
          <div key={p.preview} className="relative w-20">
            <Face src={p.preview} name={PICTURES[i]} />
            <span className="mt-1 block text-xs text-white/55">{PICTURES[i]}</span>
            <button
              type="button"
              disabled={Boolean(busy)}
              aria-label={`Remove picture ${i + 1}`}
              className="absolute -top-3 left-9 grid size-8 place-items-center"
              onClick={() => remove(i)}
            >
              <span className="grid size-5 place-items-center rounded-full bg-black ring-1 ring-white/30">
                <X size={11} aria-hidden />
              </span>
            </button>
          </div>
        ))}
        {pictures.length < PICTURES.length && (
          <button
            type="button"
            disabled={Boolean(busy)}
            className={button + ' border-dashed'}
            onClick={() => input.current?.click()}
          >
            {['Choose or drop a picture', 'Add a full-body picture', 'Add one more view'][pictures.length]}
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept="image/*,.heic,.heif"
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            add(files);
          }}
        />
      </div>
      <label className="mt-3 block text-sm">
        Name <span className="text-white/50">(optional)</span>
        <input
          className={field}
          maxLength={32}
          placeholder="Mika"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="mt-3 block text-sm">
        Role <span className="text-white/50">(optional)</span>
        <input
          className={field}
          maxLength={MAX_ROLE}
          placeholder="Main hero"
          value={role}
          onChange={(e) => setRole(e.target.value)}
        />
      </label>
      <label className="mt-3 block text-sm">
        Details <span className="text-white/50">(optional)</span>
        <textarea
          className={field}
          rows={2}
          maxLength={240}
          placeholder="Short silver hair, red scarf…"
          value={details}
          onChange={(e) => setDetails(e.target.value)}
        />
      </label>
      <label className="mt-2 flex min-h-11 items-center gap-3 text-sm text-white/80">
        <input
          type="checkbox"
          className="size-5 shrink-0 accent-amber-200"
          checked={mine}
          onChange={(e) => {
            setMine(e.target.checked);
            setError('');
          }}
        />
        I made this art or have permission to use it, and it isn’t a real person.
      </label>
      {error && (
        <p role="alert" className="mt-2 text-sm text-rose-200">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="min-h-11 rounded-xl bg-[#f1ce94] px-4 py-2 text-sm font-semibold text-black enabled:hover:bg-[#ffdfaa] disabled:opacity-50"
          disabled={Boolean(busy) || !pictures.length}
          onClick={() => void save()}
        >
          {busy || 'Add character'}
        </button>
        <button type="button" className={button} disabled={Boolean(busy)} onClick={onCancel}>
          Cancel
        </button>
        <span className="text-xs text-white/50">Private to you · free</span>
      </div>
    </div>
  );
}
const isDraft = (c: Character, name: string) =>
  c.versions.length === 1 && isNew(c.versions[0]) && c.versions[0].name === name;
const isNew = (v: CharacterVersion) => !v.approved && !v.face;
