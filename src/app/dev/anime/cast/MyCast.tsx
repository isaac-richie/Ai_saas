'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { QUICK_IMAGE_POLL_MS, QUICK_IMAGE_TIME_LIMIT_MS } from '@/core/config/quick-image';
import {
  approvedOf,
  draftOf,
  type ArtView,
  type Character,
  type CharacterText,
  type CharacterVersion,
  type PictureView,
} from '@/core/services/anime/characters';
import { lookName, sameLook } from '@/core/services/anime/looks';
import LookPicker from '../LookPicker';
import CharacterBuilder from './CharacterBuilder';
import CharacterDetails from './CharacterDetails';
import { castApi, type CastApi } from './api';

const PENDING = 'visiowave.anime.art.v1';
const field =
  'mt-2 w-full rounded-xl border border-white/15 bg-black/30 px-4 py-3 text-base text-white placeholder:text-white/40 focus:border-amber-200 focus:ring-2 focus:ring-amber-200/15 focus:outline-none disabled:opacity-70';
const button =
  'min-h-11 rounded-xl border border-white/20 px-4 py-2 text-sm hover:border-amber-100 disabled:opacity-40 disabled:hover:border-white/20';
const primary =
  'min-h-11 rounded-xl bg-[#f1ce94] px-5 py-3 font-semibold text-black enabled:hover:bg-[#ffdfaa] disabled:opacity-50';
const VIEWS: { view: ArtView; label: string }[] = [
  { view: 'face', label: 'Face' },
  { view: 'body', label: 'Full body' },
];

/** A picture being made. Kept in the browser so leaving the page never loses one that was paid for. */
type Job = {
  character: string;
  version: string;
  view: ArtView;
  taskId: string;
  ticket: string;
  at: number;
};
function savedJobs(key: string): Job[] {
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(list)
      ? list.filter((j) => j && typeof j.taskId === 'string' && typeof j.at === 'number')
      : [];
  } catch {
    return [];
  }
}
const blank: CharacterText = { name: '', look: '', style: '' };

export default function MyCast({ api = castApi, owner }: { api?: CastApi; owner?: string }) {
  const pendingKey = owner ? PENDING + '.' + owner : PENDING;
  const [cast, setCast] = useState<Character[] | null>(null);
  const [open, setOpen] = useState<string | 'new' | null>(null);
  const [fresh, setFresh] = useState(blank);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [hidden, setHidden] = useState(false);
  const [visio, setVisio] = useState<{ name: string; look: string }[] | null>(null);
  const checking = useRef(new Set<string>());

  const keep = useCallback(
    (next: (list: Job[]) => Job[]) => {
      setJobs((list) => {
        const out = next(list);
        try {
          localStorage.setItem(pendingKey, JSON.stringify(out));
        } catch {}
        return out;
      });
    },
    [pendingKey]
  );
  useEffect(() => {
    let live = true;
    void api
      .list()
      .catch(() => ({ error: 'Couldn’t load your cast. Check your connection.' }))
      .then((r) => {
        if (!live) return;
        if ('error' in r) setMessage(r.error);
        setCast('error' in r ? [] : r.characters);
        setJobs(savedJobs(pendingKey));
      });
    return () => {
      live = false;
    };
  }, [api, pendingKey]);

  useEffect(() => {
    if (!jobs.length) return;
    async function look() {
      for (const job of jobs) {
        if (checking.current.has(job.taskId)) continue;
        checking.current.add(job.taskId);
        const late = Date.now() - job.at > QUICK_IMAGE_TIME_LIMIT_MS;
        try {
          const r = await api.finish({
            character: job.character,
            version: job.version,
            view: job.view,
            taskId: job.taskId,
            ticket: job.ticket,
          });
          const done = () => keep((list) => list.filter((j) => j.taskId !== job.taskId));
          if ('characters' in r) {
            setCast(r.characters);
            done();
          } else if ('error' in r && r.over) {
            setMessage(r.error);
            done();
          } else if (late) {
            void api.stop({ taskId: job.taskId, ticket: job.ticket }).catch(() => {});
            setMessage('That picture took too long. Try again.');
            done();
          }
        } catch {
          // A dropped connection says nothing about the picture. Ask again on the next round.
        } finally {
          checking.current.delete(job.taskId);
        }
      }
    }
    void look();
    const timer = setInterval(() => void look(), QUICK_IMAGE_POLL_MS);
    return () => clearInterval(timer);
  }, [jobs, api, keep]);

  async function run(work: () => Promise<{ characters: Character[] } | { error: string }>) {
    setBusy(true);
    setMessage('');
    try {
      const r = await work();
      if ('error' in r) {
        setMessage(r.error);
        if (/another tab|no longer/.test(r.error)) {
          const now = await api.list();
          if ('characters' in now) setCast(now.characters);
        }
        return null;
      }
      setCast(r.characters);
      return r.characters;
    } catch {
      setMessage('Connection interrupted. Check your cast before trying again.');
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function create() {
    const before = new Set(cast?.map((c) => c.id));
    const now = await run(() => api.change({ op: 'create', text: fresh }));
    if (!now) return;
    setFresh(blank);
    setOpen(now.find((c) => !before.has(c.id))?.id ?? null);
  }
  async function make(character: string, version: string, view: ArtView, note: string) {
    setBusy(true);
    setMessage('');
    try {
      const r = await api.start({ character, version, view, note });
      if ('error' in r) return setMessage(r.error);
      keep((list) => [
        ...list,
        { character, version, view, taskId: r.taskId, ticket: r.ticket, at: Date.now() },
      ]);
    } catch {
      setMessage(
        'Connection interrupted. The picture may still be on its way; wait a minute before trying again.'
      );
    } finally {
      setBusy(false);
    }
  }

  const shown = (cast ?? []).filter((c) => c.archived === hidden);
  const current = cast?.find((c) => c.id === open) ?? null;
  const someHidden = cast?.some((c) => c.archived);

  return (
    <main className="mx-auto w-full max-w-[1280px] pb-24 text-[#f7f4eb]">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">My cast</h1>
          <p className="mt-2 text-sm text-white/60">
            Design a character once, then use them in any story.
          </p>
        </div>
        <Link
          className={button + ' inline-flex items-center'}
          href={owner ? '/dashboard/anime' : '/dev/anime/stories'}
        >
          Back to my story
        </Link>
      </header>
      {message && (
        <p
          role="alert"
          className="sticky top-20 z-10 mt-5 rounded-xl bg-[#2a1a20] px-4 py-3 text-rose-100"
        >
          {message}
        </p>
      )}
      <div className="mt-8 grid gap-10 md:grid-cols-[260px_minmax(0,1fr)]">
        <aside className={open ? 'hidden md:block' : ''}>
          <button
            className={primary + ' w-full'}
            onClick={() => {
              setOpen('new');
              setMessage('');
            }}
          >
            New character
          </button>
          {cast === null && <p className="py-4 text-sm text-white/60">Loading your cast…</p>}
          {cast !== null && !shown.length && hidden && (
            <p className="py-4 text-sm text-white/60">Nobody is hidden.</p>
          )}
          <ul className="mt-3 divide-y divide-white/10">
            {shown.map((c) => {
              const v = approvedOf(c) ?? c.versions[0];
              return (
                <li key={c.id}>
                  <button
                    aria-pressed={open === c.id}
                    className="flex w-full items-center gap-3 py-3 text-left hover:text-amber-100 aria-pressed:text-amber-200"
                    onClick={() => {
                      setOpen(c.id);
                      setMessage('');
                    }}
                  >
                    <Portrait src={v.face} name={v.name} />
                    <span className="min-w-0">
                      <span className="block truncate">{v.name}</span>
                      {c.role && <span className="block truncate text-xs text-white/75">{c.role}</span>}
                      <span className="block text-xs text-white/60">
                        {jobs.some((j) => j.character === c.id)
                          ? 'Drawing…'
                          : approvedOf(c)
                            ? `Version ${v.number}${draftOf(c) ? ' · draft open' : ''}`
                            : 'Not finished'}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {(someHidden || hidden) && (
            <button
              className="min-h-11 text-sm text-white/60 underline"
              onClick={() => {
                setHidden(!hidden);
                setOpen(null);
              }}
            >
              {hidden ? 'Show my cast' : 'Show hidden characters'}
            </button>
          )}
        </aside>
        <section className={'min-w-0 ' + (open ? '' : 'hidden md:block')}>
          {open && (
            <button
              className="mb-4 min-h-11 text-sm text-white/70 underline md:hidden"
              onClick={() => setOpen(null)}
            >
              All characters
            </button>
          )}
          {open === 'new' && (
            <div className="max-w-2xl space-y-6">
              <TextFields text={fresh} onChange={setFresh} />
              <button className={primary} disabled={busy} onClick={() => void create()}>
                {busy ? 'Saving…' : 'Save and add pictures'}
              </button>
              <p className="text-sm text-white/60">Saving uses no credits.</p>
              {visio === null ? (
                <button
                  className={button}
                  onClick={() =>
                    void api
                      .remembered()
                      .then(setVisio)
                      .catch(() => setVisio([]))
                  }
                >
                  Start from someone Visio remembers
                </button>
              ) : visio.length ? (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Remembered by Visio">
                  {visio.map((v) => (
                    <button
                      key={v.name}
                      className={button}
                      onClick={() =>
                        setFresh({
                          name: v.name.slice(0, 32),
                          look: v.look.slice(0, 300),
                          style: fresh.style,
                        })
                      }
                    >
                      {v.name}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-white/60">Visio doesn’t remember anyone yet.</p>
              )}
            </div>
          )}
          {current && (
            <Editor
              // A different version is a different form.
              key={current.id + (draftOf(current)?.id ?? '')}
              character={current}
              busy={busy}
              drawing={jobs.find((j) => j.character === current.id)?.view ?? null}
              onChange={(command) => run(() => api.change(command))}
              onMake={make}
              onUpload={(input, file) => run(() => api.upload(input, file))}
              onGone={() => setOpen(null)}
            />
          )}
          {!open && cast !== null && (
            <div className={shown.length ? 'hidden md:block' : ''}>
              <div className="grid min-h-[360px] place-content-center justify-items-center rounded-3xl border border-white/10 bg-[#151517] p-8 text-center">
                <div aria-hidden="true" className="flex -space-x-5">
                  {['shojo', 'shonen', 'cyberpunk'].map((look) => (
                    <Image
                      key={look}
                      src={`/anime/${look}.webp`}
                      alt=""
                      width={96}
                      height={96}
                      className="size-20 rounded-full object-cover object-top ring-4 ring-[#151517] sm:size-24"
                    />
                  ))}
                </div>
                <h2 className="mt-6 text-xl font-semibold tracking-tight">
                  {shown.length ? 'Pick a character' : 'Your characters live here'}
                </h2>
                <p className="mt-2 max-w-sm text-sm leading-relaxed text-white/60">
                  {shown.length
                    ? 'Choose someone from the list to see or change them.'
                    : 'They keep the same face and outfit in every story you make.'}
                </p>
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function Portrait({ src, name }: { src: string | null; name: string }) {
  return (
    <span className="relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-full bg-[#1a1b1d]">
      {src ? (
        <Image src={src} alt="" fill unoptimized className="object-cover" />
      ) : (
        Array.from(name)[0]?.toUpperCase()
      )}
    </span>
  );
}

function TextFields({
  text,
  onChange,
  disabled,
  named = true,
}: {
  /** False when the name is edited with their other details. */
  named?: boolean;
  text: CharacterText;
  onChange: (t: CharacterText) => void;
  disabled?: boolean;
}) {
  return (
    <>
      {named && (
        <label className="block">
          Name
          <input
            className={field}
            disabled={disabled}
            maxLength={32}
            value={text.name}
            onChange={(e) => onChange({ ...text, name: e.target.value })}
          />
        </label>
      )}
      {!disabled && (
        <CharacterBuilder look={text.look} onChange={(look) => onChange({ ...text, look })} />
      )}
      <label className="block">
        In words
        <textarea
          className={field}
          disabled={disabled}
          rows={4}
          maxLength={300}
          placeholder="Tap above, or describe them yourself. Add anything we don’t list."
          value={text.look}
          onChange={(e) => onChange({ ...text, look: e.target.value })}
        />
      </label>
      <LookPicker
        value={text.style}
        disabled={disabled}
        empty="Without a style, the pictures choose one for you."
        onChange={(style) => onChange({ ...text, style })}
      />
    </>
  );
}

function Editor({
  character: c,
  busy,
  drawing,
  onChange,
  onMake,
  onUpload,
  onGone,
}: {
  character: Character;
  busy: boolean;
  drawing: ArtView | null;
  onChange: (command: Record<string, unknown>) => Promise<Character[] | null>;
  onMake: (character: string, version: string, view: ArtView, note: string) => Promise<void>;
  onUpload: (
    input: { character: string; version: string; view: PictureView },
    file: File
  ) => Promise<unknown>;
  onGone: () => void;
}) {
  const draft = draftOf(c);
  const approved = approvedOf(c);
  const [older, setOlder] = useState<string | null>(null);
  const v: CharacterVersion = draft ?? c.versions.find((x) => x.id === older) ?? approved!;
  const [text, setText] = useState<CharacterText>({ name: v.name, look: v.look, style: v.style });
  const [notes, setNotes] = useState({ face: '', body: '' });
  const [mine, setMine] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const changed =
    Boolean(draft) && (text.name !== v.name || text.look !== v.look || text.style !== v.style);
  const locked = busy || Boolean(drawing);
  const ids = { character: c.id, version: v.id };
  // Pictures drawn in another look. The face comes first; the body is then drawn to match it.
  const stale = (view: ArtView) => {
    const was = view === 'face' ? v.faceStyle : v.bodyStyle;
    return was !== null && !sameLook(was, draft ? text.style : v.style);
  };
  const staleExtra = Boolean(v.extraStyle != null && !sameLook(v.extraStyle, draft ? text.style : v.style));
  const mismatch = Boolean(draft) && (stale('face') || stale('body') || staleExtra);
  const values = draft ? text : { name: v.name, look: v.look, style: v.style };

  /** Pictures are always drawn from the saved words, so save them first. */
  async function saved() {
    return !changed || Boolean(await onChange({ op: 'edit', ...ids, text }));
  }
  async function draw(view: ArtView) {
    if (!(await saved())) return;
    await onMake(c.id, v.id, view, notes[view]);
    setNotes({ ...notes, [view]: '' });
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold tracking-tight break-words">{v.name}</h2>
        {draft || c.versions.length < 2 ? (
          <span className="text-sm text-white/60">
            {draft ? `Version ${v.number} · draft` : `Version ${v.number}`}
          </span>
        ) : (
          <label className="text-sm text-white/60">
            <span className="sr-only">Version</span>
            <select
              className="min-h-11 rounded-xl border border-white/15 bg-black/30 px-3"
              value={v.id}
              onChange={(e) => setOlder(e.target.value)}
            >
              {[...c.versions].reverse().map((x) => (
                <option key={x.id} value={x.id}>
                  Version {x.number}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="grid grid-cols-[1fr_1fr] gap-4 sm:gap-6">
        {VIEWS.map(({ view, label }) => {
          const src = v[view];
          const waiting = drawing === view;
          return (
            <div key={view} className="min-w-0">
              <div className="relative aspect-[3/4] overflow-hidden rounded-2xl bg-[#1a1b1d]">
                {src && (
                  <Image
                    src={src}
                    alt={`${v.name}, ${label.toLowerCase()}`}
                    fill
                    unoptimized
                    className="object-contain"
                  />
                )}
                {(waiting || !src) && (
                  <p
                    role={waiting ? 'status' : undefined}
                    className={
                      'absolute inset-0 grid place-items-center p-4 text-center text-sm ' +
                      (src ? 'bg-black/60 text-white' : 'text-white/60')
                    }
                  >
                    {waiting
                      ? 'Drawing… usually under a minute.'
                      : view === 'body' && !v.face
                        ? 'Add the face first'
                        : `No ${label.toLowerCase()} yet`}
                  </p>
                )}
              </div>
              <h3 className="mt-3">{label}</h3>
              {draft && (view === 'face' || v.face) && (
                <div className="mt-2 space-y-3">
                  {src && (
                    <input
                      aria-label={`What to change in the ${label.toLowerCase()}`}
                      className={field}
                      maxLength={200}
                      placeholder="Change something…"
                      value={notes[view]}
                      onChange={(e) => setNotes({ ...notes, [view]: e.target.value })}
                    />
                  )}
                  <button
                    className={button + ' w-full'}
                    disabled={locked || (view === 'body' && stale('face'))}
                    onClick={() => void draw(view)}
                  >
                    {!src
                      ? 'Draw it'
                      : stale(view)
                        ? `Redraw in ${lookName(text.style)}`
                        : notes[view].trim()
                          ? 'Make this change'
                          : 'Draw it again'}
                    <span className="block text-xs text-white/60">Uses 1 image generation</span>
                  </button>
                  {mine && (
                    <label
                      className={
                        button +
                        ' grid w-full cursor-pointer place-items-center text-center focus-within:border-amber-200' +
                        (locked ? ' pointer-events-none opacity-40' : '')
                      }
                    >
                      Upload mine
                      <input
                        type="file"
                        className="sr-only"
                        disabled={locked}
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (file)
                            void saved().then((ok) => ok && onUpload({ ...ids, view }, file));
                        }}
                      />
                    </label>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {(v.extra || (draft && mine && v.face)) && (
        <div data-testid="extra-picture" className="flex flex-wrap items-center gap-4">
          <div className="relative h-28 w-21 shrink-0 overflow-hidden rounded-xl bg-[#1a1b1d]">
            {v.extra && (
              <Image src={v.extra} alt={`${v.name}, another view`} fill unoptimized className="object-contain" />
            )}
          </div>
          <div className="min-w-0 flex-1 basis-48">
            <h3>Another view</h3>
            <p className="text-sm text-white/60">
              {staleExtra
                ? 'This was added for another style. Replace it or remove it.'
                : 'Optional. A side view or an expression helps keep them the same.'}
            </p>
            {draft && (
              <div className="mt-2 flex flex-wrap gap-2">
                {mine && (
                  <label
                    className={
                      button +
                      ' grid cursor-pointer place-items-center focus-within:border-amber-200' +
                      (locked ? ' pointer-events-none opacity-40' : '')
                    }
                  >
                    {v.extra ? 'Replace' : 'Upload mine'}
                    <input
                      type="file"
                      className="sr-only"
                      disabled={locked}
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) void saved().then((ok) => ok && onUpload({ ...ids, view: 'extra' }, file));
                      }}
                    />
                  </label>
                )}
                {v.extra && (
                  <button className={button} disabled={locked} onClick={() => void onChange({ op: 'drop-extra', ...ids })}>
                    Remove
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {draft && (
        <>
          <label className="flex min-h-11 items-center gap-3 text-sm text-white/80">
            <input
              type="checkbox"
              className="size-5 accent-amber-200"
              checked={mine}
              onChange={(e) => setMine(e.target.checked)}
            />
            I want to upload my own art. I made it or have permission, and it isn’t a real person.
          </label>
          {v.body && (
            <p className="text-sm text-white/60">
              Changing the face clears the other pictures, so they always match.
            </p>
          )}
        </>
      )}
      <div className="max-w-2xl space-y-6">
        <TextFields
          text={values}
          onChange={setText}
          disabled={!draft || Boolean(drawing)}
          named={Boolean(draft)}
        />
      </div>
      <div className="max-w-2xl border-t border-white/10 pt-5">
        <CharacterDetails
          key={approved?.id ?? 'new'}
          character={c}
          // An open draft already has a name box above.
          name={draft ? null : (approved?.name ?? null)}
          disabled={busy}
          onChange={onChange}
        />
      </div>
      {draft ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            className={primary}
            disabled={locked || !v.face || !v.body || mismatch}
            onClick={async () => {
              if (await saved()) await onChange({ op: 'approve', ...ids });
            }}
          >
            Approve {v.name}
          </button>
          {changed && (
            <button
              className={button}
              disabled={busy}
              onClick={() => void onChange({ op: 'edit', ...ids, text })}
            >
              Save words
            </button>
          )}
          {approved && (
            <button
              className={button}
              disabled={locked}
              onClick={() => void onChange({ op: 'discard', ...ids })}
            >
              Discard this draft
            </button>
          )}
          <p className="w-full text-sm text-white/60">
            {mismatch
              ? staleExtra && !stale('face') && !stale('body')
                ? 'Another view was added for a different style. Replace it or remove it first.'
                : `These pictures were drawn in ${lookName((stale('face') ? v.faceStyle : v.bodyStyle) ?? '')}. Redraw them to match, face first, or change the style back.`
              : v.face && v.body
                ? 'Check that both pictures match the words. An approved version can’t be changed, so your films stay the same.'
                : 'Add both pictures to approve.'}
          </p>
        </div>
      ) : (
        <div>
          <button
            className={primary}
            disabled={busy}
            onClick={() => void onChange({ op: 'draft', character: c.id })}
          >
            Make a new version
          </button>
          <p className="mt-3 text-sm text-white/60">
            Films already using version {approved!.number} won’t change.
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-white/10 pt-5">
        {approved && (
          <button
            className={button}
            disabled={busy}
            onClick={() =>
              void onChange({ op: 'archive', character: c.id, archived: !c.archived }).then(
                (ok) => ok && onGone()
              )
            }
          >
            {c.archived ? 'Put back in my cast' : 'Hide from my cast'}
          </button>
        )}
        {deleting ? (
          <>
            <span className="text-sm">
              Delete {v.name} and every picture? This can’t be undone.
            </span>
            <button
              className={button + ' border-rose-300/60 text-rose-200'}
              disabled={locked}
              onClick={() =>
                void onChange({ op: 'delete', character: c.id }).then((ok) =>
                  ok ? onGone() : setDeleting(false)
                )
              }
            >
              Delete for good
            </button>
            <button className={button} onClick={() => setDeleting(false)}>
              Keep
            </button>
          </>
        ) : (
          <button className={button} disabled={locked} onClick={() => setDeleting(true)}>
            Delete
          </button>
        )}
      </div>
    </div>
  );
}
