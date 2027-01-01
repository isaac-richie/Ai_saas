'use client';
import { sync } from './cloud';
import { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  briefChecks,
  learn,
  routeFor,
  studios,
  type Studio,
  type Lesson,
} from '@/core/services/visio/production';
import type { Project } from '@/core/services/visio/director';
import { transfer } from './handoff';
import type { Playback } from './playback';

const button =
  'aria-pressed:bg-white/15 aria-pressed:text-white rounded-lg border border-white/15 px-2 py-1.5 text-gold-200 disabled:opacity-40';
const field = 'w-full rounded-lg bg-white/10 p-2 text-white';
const key = (user: string) => 'visio.lessons.1.' + user;
export function readLessons(user?: string): Lesson[] {
  if (!user) return [];
  try {
    const data = JSON.parse(localStorage.getItem(key(user)) || '[]');
    if (!Array.isArray(data)) return [];
    return data
      .slice(0, 8)
      .reverse()
      .reduce(
        (all, l) =>
          typeof l?.text === 'string' && ['keep', 'avoid', 'fix'].includes(l.kind)
            ? learn(all, l)
            : all,
        []
      );
  } catch {
    return [];
  }
}

export function DirectorDesk({
  user,
  project,
  watch,
  setWatch,
  playback,
  shareFrames,
  setShareFrames,
  estimate,
}: {
  user: string;
  project: Project | null;
  watch: boolean;
  setWatch: (on: boolean) => void;
  playback?: Playback;
  shareFrames: boolean;
  setShareFrames: (v: boolean) => void;
  estimate?: number;
}) {
  const [limit, setLimit] = useState('');
  const [lessons, setLessons] = useState(() => readLessons(user));
  const [note, setNote] = useState('');
  const [kind, setKind] = useState<Lesson['kind']>('keep');
  const [message, setMessage] = useState('');
  const plan = project?.data.plan;
  const changed = useRef(0);
  useEffect(() => {
    let active = true;
    void sync(user).then((data) => {
      if (active && !changed.current && data?.lessons) {
        setLessons(data.lessons);
        try {
          localStorage.setItem(key(user), JSON.stringify(data.lessons));
        } catch {}
      }
    });
    return () => {
      active = false;
    };
  }, [user]);
  function save(next: Lesson[]) {
    if (next === lessons)
      return setMessage('Enter a short preference without links or contact details.');
    try {
      localStorage.setItem(key(user), JSON.stringify(next));
      setLessons(next);
      setNote('');
      const version = ++changed.current;
      setMessage('Saving…');
      void sync(user, { lessons: next }).then((data) => {
        if (version === changed.current)
          setMessage(
            data ? 'Saved across devices.' : 'Saved on this device only. Check your connection.'
          );
      });
    } catch {
      setMessage('Browser storage unavailable. No changes saved.');
    }
  }
  return (
    <details className="my-2 rounded-xl border border-white/15 px-3 text-xs leading-5 text-white/80">
      <summary className="text-gold-200 cursor-pointer py-2">
        Director’s workspace{watch ? ' · Following playback' : ''}
      </summary>
      <div className="space-y-3 pb-3">
        {plan?.decisions && (
          <p className="break-words">
            <b>Decisions</b> · {plan.decisions}
          </p>
        )}
        {plan?.open && (
          <p className="break-words">
            <b>Open questions</b> · {plan.open}
          </p>
        )}
        {estimate !== undefined && (
          <div>
            <p>Reels · ~{estimate} units of work left</p>
            <label>
              Compare with a target{' '}
              <input
                type="number"
                min={0}
                max={999}
                className={field}
                value={limit}
                onChange={(e) => setLimit(e.target.value)}
              />
            </label>
            {limit && Number(limit) >= 0 && (
              <p>
                {Number(limit) >= estimate
                  ? Number(limit) - estimate + ' units of headroom'
                  : estimate -
                    Number(limit) +
                    ' units over target. Reuse stills or reduce shots.'}{' '}
                This comparison does not approve a job.
              </p>
            )}
          </div>
        )}
        <label className="flex gap-2">
          <input type="checkbox" checked={watch} onChange={(e) => setWatch(e.target.checked)} />
          Follow visible playback
        </label>
        <p>
          Discuss receives timing, possible cuts and dark or held frames. Play a video manually.
          Autoplay is ignored.
        </p>
        {watch && (
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={shareFrames}
              onChange={(e) => setShareFrames(e.target.checked)}
            />
            Include up to four recent frames of the largest visible playing video with each Discuss
            message to OpenAI. AI usage applies. Stops when closed.
          </label>
        )}
        {watch && (
          <p>
            {playback
              ? playback.second +
                's · ' +
                (playback.observed
                  ? [
                      playback.cuts + ' possible cuts',
                      playback.dark ? 'very dark' : '',
                      playback.still ? 'held for 2s+' : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'Timing only. Video restricts frame access.')
              : 'Play a studio video to follow it.'}
          </p>
        )}
        <details>
          <summary className="cursor-pointer">Creative preferences · {lessons.length}/8</summary>
          <p>
            New saves sync across your devices for future discussions. Newest choices replace older
            ones.
          </p>
          {lessons.map((l, i) => (
            <div key={l.text} className="flex gap-2 py-1">
              <span className="min-w-0 flex-1 break-words">
                {l.kind} · {l.text}
              </span>
              <button type="button" onClick={() => save(lessons.filter((_, n) => n !== i))}>
                Forget
              </button>
            </div>
          ))}
          {plan?.review &&
            (['a', 'b'] as const).map((id) => (
              <button
                type="button"
                key={id}
                className={button}
                onClick={() => setNote(plan.review![id].opening.slice(0, 120))}
              >
                Use opening {id.toUpperCase()}
              </button>
            ))}
          <input
            className={field}
            maxLength={120}
            aria-label="Creative preference"
            value={note}
            placeholder="e.g. Keep wardrobe colours stable"
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex gap-2">
            <select
              aria-label="Preference type"
              className={field}
              value={kind}
              onChange={(e) => setKind(e.target.value as Lesson['kind'])}
            >
              <option value="keep">Keep</option>
              <option value="avoid">Avoid</option>
              <option value="fix">Past correction</option>
            </select>
            <button
              type="button"
              className={button}
              onClick={() => save(learn(lessons, { kind, text: note }))}
            >
              Remember
            </button>
          </div>
          <p role="status">{message}</p>
        </details>
        {project && plan?.brief ? (
          <Pipeline key={project.id + plan.brief} user={user} project={project} />
        ) : (
          <p>Develop a brief in Discuss to plan a production.</p>
        )}
      </div>
    </details>
  );
}

// Keep only a content fingerprint alongside cloud progress. Deleting a
// conversation must not leave a second readable copy of its brief.
async function briefKey(brief: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(brief));
  return Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join('');
}

function Pipeline({ user, project }: { user: string; project: Project }) {
  const router = useRouter(),
    path = usePathname();
  const brief = project.data.plan.brief;
  const [drafts, setDrafts] = useState<Partial<Record<Studio, string>>>({});
  const [target, setTarget] = useState<Studio>(() => routeFor(brief)[0]);
  const [message, setMessage] = useState('');
  const storage = 'visio.production.' + user + '.' + project.id;
  const [done, setDone] = useState<Studio[]>(() => {
    try {
      const data = JSON.parse(sessionStorage.getItem(storage) || 'null');
      return data?.brief === brief && Array.isArray(data.done)
        ? (Object.keys(studios).filter((s) => data.done.includes(s)) as Studio[])
        : [];
    } catch {
      return [];
    }
  });
  const edits = useRef(0);
  useEffect(() => {
    let active = true;
    void Promise.all([sync(user), briefKey(brief)])
      .then(([data, key]) => {
        const saved = data?.progress?.find((p) => p.id === project.id);
        if (active && !edits.current && saved) setDone(saved.brief === key ? saved.done : []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user, project.id, brief]);
  const route = routeFor(brief);
  const [name, url] = studios[target];
  const text = drafts[target] ?? brief;
  const here = path === url || (target === 'editor' && path === '/dashboard/editor');
  useEffect(() => {
    try {
      sessionStorage.setItem(storage, JSON.stringify({ brief, done }));
    } catch {
      /* in memory only */
    }
  }, [storage, brief, done]);
  return (
    <section className="space-y-2">
      <p>
        <b>Production</b> · {route.filter((s) => done.includes(s)).length}/{route.length} reviewed
      </p>
      <p>{route.map((s) => studios[s][0]).join(' → ')}</p>
      <div className="flex flex-wrap gap-1">
        {(Object.keys(studios) as Studio[]).map((s) => (
          <button
            type="button"
            key={s}
            className={button}
            aria-pressed={target === s}
            onClick={() => {
              setTarget(s);
              setMessage('');
            }}
          >
            {done.includes(s) ? '✓ ' : ''}
            {studios[s][0]}
          </button>
        ))}
      </div>
      <label className="block">
        {name} draft
        <textarea
          rows={4}
          className={field}
          value={text}
          maxLength={500}
          onChange={(e) => setDrafts({ ...drafts, [target]: e.target.value })}
        />
      </label>
      {briefChecks(text).map((n) => (
        <p key={n}>• {n}</p>
      ))}
      {target === 'editor' && (
        <p>Choose your project and open its AI panel. Write an edit instruction above.</p>
      )}
      {target === 'voice' && <p>Keep only the words to be spoken.</p>}
      <button
        type="button"
        className={button}
        disabled={!text.trim()}
        onClick={() => {
          if (!here) {
            router.push(url);
            setMessage('Review the draft before transferring it.');
            return;
          }
          setMessage(
            transfer(target, text)
              ? 'Draft transferred. Review in ' + name + ' before submitting.'
              : 'Open an empty, editable draft first. Existing work is protected.'
          );
        }}
      >
        {here ? 'Insert in ' + name : 'Open ' + name}
      </button>
      <button
        type="button"
        className={button}
        onClick={() => {
          const next = done.includes(target) ? done.filter((s) => s !== target) : [...done, target];
          setDone(next);
          const version = ++edits.current;
          void briefKey(brief)
            .then((key) =>
              version === edits.current
                ? sync(user, { progress: { id: project.id, brief: key, done: next } })
                : null
            )
            .catch(() => null)
            .then((data) => {
              if (version === edits.current && !data)
                setMessage('Review progress is only saved in this tab.');
            });
          const todo = route.find((s) => !next.includes(s));
          if (todo) setTarget(todo);
          setMessage('');
        }}
      >
        {done.includes(target) ? 'Reopen step' : 'Mark reviewed'}
      </button>
      <p role="status">{message}</p>
    </section>
  );
}
