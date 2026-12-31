'use client';
import { useEffect, useState } from 'react';
import type { Project } from '@/core/services/visio/director';
import { directVisio } from '@/core/actions/visio-director';

export function DirectorPanel({
  project,
  premium,
  setPremium,
  select,
  handoff,
  ask,
  hasDraft,
}: {
  project: Project | null;
  premium: boolean;
  setPremium: (value: boolean) => void;
  select: (p: Project | null) => void;
  ask: (message: string) => void;
  hasDraft: boolean;
  handoff: (brief: string) => void;
}) {
  const [items, setItems] = useState<Omit<Project, 'data'>[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    directVisio({ op: 'list' })
      .then((result) => {
        if (!live) return;
        if ('projects' in result) setItems(result.projects);
        if ('error' in result) setStatus(result.error);
      })
      .catch(() => {
        if (live) setStatus('Could not open discussions.');
      });
    return () => {
      live = false;
    };
  }, [project]);
  async function action(op: 'read' | 'delete' | 'check', id?: string) {
    if (op === 'delete' && !window.confirm('Delete this discussion and its saved brief?')) return;
    setBusy(true);
    try {
      const r = await directVisio({ op, id, revision: project?.revision });
      if ('project' in r) select(r.project);
      if ('message' in r && op === 'delete') select(null);
      setStatus('error' in r ? r.error : 'message' in r ? r.message : '');
    } catch {
      setStatus('Connection interrupted. Reopen the discussion.');
    } finally {
      setBusy(false);
    }
  }
  const data = project?.data;
  const review = data?.plan.review;
  return (
    <fieldset
      disabled={busy}
      className="my-2 min-w-0 space-y-2 rounded-xl border border-white/15 p-3 text-xs leading-5 text-white/80"
    >
      <legend className="text-gold-200 px-1">Creative discussion</legend>
      <p>Saved to your account. No media generation.</p>
      {project && review && (
        <section aria-label="Director’s notes" className="space-y-2 break-words">
          <p><strong className="text-gold-200">Keep</strong> · {review.keep}</p>
          <p><strong className="text-gold-200">Watch out for</strong> · {review.risk}</p>
          <p><strong>My pick · {review.pick}</strong> — {review.why}</p>
          {(['A', 'B'] as const).map((label) => {
            const idea = label === 'A' ? review.a : review.b;
            return (
              <details key={project.id + '-' + project.revision + label}
                className="rounded-lg border border-white/15 px-2">
                <summary className="cursor-pointer py-2 text-white">{label} · {idea.title}</summary>
                <p><strong>Opening</strong> · {idea.opening}</p>
                <p className="mt-1"><strong>Payoff</strong> · {idea.payoff}</p>
                <button type="button" disabled={hasDraft}
                  className="py-2 text-gold-200 underline disabled:opacity-40"
                  onClick={() => ask(`I choose concept ${label}. Develop it into a working brief using our agreed constraints.`)}>
                  Develop {label} into a brief
                </button>
              </details>
            );
          })}
        </section>
      )}
      {data && !hasDraft && (
        <button type="button" className="text-gold-200 py-1 underline"
          onClick={() => ask(review
            ? 'Give me two different concepts. Keep the agreed constraints and explain your pick.'
            : 'Challenge my idea. Keep the working brief intact and show me two stronger concepts with your recommendation.')}>
          {review ? 'Explore two more concepts' : 'Challenge my idea'}
        </button>
      )}
      <select
        aria-label="Saved discussions"
        className="w-full min-w-0 rounded-lg bg-black/40 p-2"
        value={project?.id ?? ''}
        onChange={(e) => {
          if (e.target.value) void action('read', e.target.value);
          else select(null);
        }}
      >
        <option value="">New discussion</option>
        {project && !items.some((p) => p.id === project.id) && (
          <option value={project.id}>{project.title}</option>
        )}
        {items.map((p) => (
          <option key={p.id} value={p.id}>
            {p.title}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <label>
          <input type="checkbox" checked={premium} onChange={(e) => setPremium(e.target.checked)} />{' '}
          Astra 6.3 · premium
        </label>
        <button className="py-2 underline" onClick={() => action('check')}>
          Check access
        </button>
      </div>
      {premium && <p>Uses premium OpenAI API calls for each reply.</p>}
      {busy || status ? <p role="status">{busy ? 'Checking…' : status}</p> : null}
      {data && (
        <>
          <details>
            <summary className="cursor-pointer">History · {data.turns.length} replies</summary>
            <div className="max-h-48 overflow-auto break-words">
              {data.turns.map((t, i) => (
                <div className="mb-2" key={i}>
                  <p className="text-gold-200">{t.said}</p>
                  <p>{t.reply}</p>
                </div>
              ))}
            </div>
          </details>
          <details>
            <summary className="cursor-pointer">Brief & decisions</summary>
            {[
              ['Working brief', data.plan.brief],
              ['Agreed', data.plan.decisions],
              ['Avoid', data.plan.avoid],
              ['Open questions', data.plan.open],
            ].map(
              ([k, v]) =>
                v && (
                  <p key={k} className="my-2 break-words whitespace-pre-wrap">
                    <strong>{k}</strong>
                    <br />
                    {v}
                  </p>
                )
            )}
            <p>Last reply · {data.model}</p>
          </details>
          <div className="flex justify-between">
            <button
              disabled={!data.plan.brief}
              className="text-gold-200 py-2 disabled:opacity-40"
              onClick={() => handoff(data.plan.brief)}
            >
              Review brief to create
            </button>
            <button className="py-2" onClick={() => action('delete', project.id)}>
              Delete
            </button>
          </div>
        </>
      )}
    </fieldset>
  );
}
