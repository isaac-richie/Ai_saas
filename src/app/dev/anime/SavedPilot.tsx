'use client';

import { useState, useTransition } from 'react';
import { pilotProjects, pilotOperation } from '@/core/actions/anime-pilot';
import type { animeProject } from '@/core/services/anime/projects';
import { storySchema, type Story } from '@/core/services/anime/story';

type Saved = Awaited<ReturnType<ReturnType<typeof animeProject>['load']>>;
const button =
  'rounded-lg border border-white/20 px-3 py-2 text-sm hover:bg-white/10 disabled:opacity-50';

export default function SavedPilot({
  command,
  ready,
  onOpen,
}: {
  /** What Save sends: the pilot's plan, or a creator's own story. */
  command: Record<string, unknown>;
  ready: boolean;
  onOpen?: (story: Story) => void;
}) {
  function openStory() {
    const story = storySchema.safeParse(record?.snapshot.story);
    if (story.success) onOpen?.(story.data);
    else setMessage('This version can’t be opened here.');
  }
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [id, setId] = useState('');
  const [record, setRecord] = useState<Saved | null>(null);
  const [empty, setEmpty] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, start] = useTransition();
  function run(work: () => Promise<void>) {
    setMessage('');
    start(async () => {
      try {
        await work();
      } catch {
        setMessage('Connection interrupted. Reload the saved project before retrying.');
      }
    });
  }
  function connect() {
    run(async () => {
      const res = await pilotProjects();
      if (!res.projects?.length) {
        setMessage(res.error ?? 'Create a project first.');
        return;
      }
      setProjects(res.projects);
    });
  }
  function update(project: string, command?: Record<string, unknown>) {
    run(async () => {
      if (command) {
        const result = await pilotOperation(project, command);
        if (result.error) {
          setMessage(result.error);
          return;
        }
      }
      const res = await pilotOperation(project, { op: 'load' });
      if (res.error) {
        setMessage(res.error);
        return;
      }
      setEmpty(Boolean(res.empty));
      setRecord(res.saved ?? null);
    });
  }
  return (
    <section className="mt-8 border-t border-white/15 pt-6">
      <h2 className="font-serif text-2xl">Saved pilot</h2>
      <p className="my-3 text-sm text-slate-300">
        Save a version to an existing project and simulate video jobs. No videos or real charges are
        created.
      </p>
      <fieldset disabled={busy} className="flex flex-wrap gap-3">
        {!projects.length ? (
          <button className={button} onClick={connect}>
            Find my projects
          </button>
        ) : (
          <select
            className="rounded-lg bg-[#202b30] p-2"
            aria-label="Pilot project"
            value={id}
            onChange={(e) => {
              const value = e.target.value;
              setId(value);
              setEmpty(false);
              setRecord(null);
              if (value) update(value);
            }}
          >
            <option value="">Select a project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        {id && (
          <button className={button} onClick={() => update(id)}>
            Reload saved pilot
          </button>
        )}
        {(empty || record) && (
          <button
            className={button}
            disabled={!ready}
            onClick={() => update(id, { ...command, revision: record?.revision ?? 0 })}
          >
            {empty ? 'Save first version' : 'Save new version'}
          </button>
        )}
        {onOpen && record?.snapshot.story && (
          <button className={button} onClick={openStory}>
            Open this version
          </button>
        )}
        {record && (
          <div className="w-full">
            <p className="my-3 text-sm text-teal-200">
              Version {record.revision} · {record.balance.held} held · {record.balance.spent} used ·{' '}
              {record.balance.available} available
            </p>
            {record.snapshot.plan.shots.map((shot) => {
              const takes = record.takes.filter((t) => t.shot === shot.id);
              const t = takes.at(-1);
              const active = t && ['held', 'submitting', 'running'].includes(t.status);
              const action = (op: string) =>
                update(id, { op, revision: record.revision, id: t?.id });
              return (
                <div
                  key={shot.id}
                  className="flex flex-wrap items-center gap-2 border-t border-white/10 py-3"
                >
                  <span className="mr-auto">
                    {shot.description} · {t?.status ?? 'idle'}
                    {t?.approved ? ' · approved' : ''}
                  </span>
                  {active ? (
                    <button className={button} onClick={() => action('advance')}>
                      {t.status === 'held' ? 'Start simulation' : 'Check result'}
                    </button>
                  ) : (
                    <button
                      className={button}
                      onClick={() =>
                        update(id, {
                          op: 'reserve',
                          revision: record.revision,
                          shot: shot.id,
                          attempt: (t?.attempt ?? 0) + 1,
                        })
                      }
                    >
                      Reserve take
                    </button>
                  )}
                  {t?.status === 'held' && (
                    <button className={button} onClick={() => action('cancel')}>
                      Cancel
                    </button>
                  )}
                  {t?.status === 'ready' && !t.approved && (
                    <button className={button} onClick={() => action('approve')}>
                      Approve
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </fieldset>
      <p role="status" className="mt-3 text-sm text-amber-200">
        {busy ? 'Checking project…' : message}
      </p>
    </section>
  );
}
