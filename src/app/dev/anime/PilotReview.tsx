'use client';

import SavedPilot from './SavedPilot';
import { useState } from 'react';
import { platformSeven, pilotPolicy } from '@/core/services/anime/platform-seven';
import { FPS, reviewAnime } from '@/core/services/anime/preflight';

const cases = [
  'Original plan',
  'Coat changes',
  'Letter goes blank',
  'Seal returns',
  'Cut overlaps',
  'Budget too low',
];
export default function PilotReview() {
  const [scenario, setScenario] = useState(cases[0]);
  const plan = platformSeven();
  const shots = plan.shots;
  if (scenario === cases[1]) shots[3].references[1].version = 'red-v1';
  if (scenario === cases[2]) delete shots[2].overlay;
  if (scenario === cases[3]) shots[4].before[0].value = 'intact';
  if (scenario === cases[4]) shots[1].start -= 6;
  const cap = scenario === cases[5] ? 40 : pilotPolicy.cap;
  const result = reviewAnime(plan, { ...pilotPolicy, cap });
  return (
    <main className="min-h-screen bg-[#101519] px-5 py-12 text-[#f6f3eb]">
      <div className="mx-auto max-w-4xl">
        <p className="text-xs tracking-[.24em] text-[#d7bd84] uppercase">
          Anime Studio · Offline pilot
        </p>
        <h1 className="mt-4 font-serif text-5xl">Platform Seven</h1>
        <p className="my-4 text-sm text-slate-300">
          15s • 24 fps • 5 shots &nbsp; / &nbsp; Plan checks only. No credits spent.
        </p>
        <div className="mt-8 grid gap-8 md:grid-cols-[1fr_17rem]">
          <aside className="md:order-last">
            <label className="block text-sm" htmlFor="scenario">
              Test a change
            </label>
            <select
              id="scenario"
              value={scenario}
              onChange={(e) => setScenario(e.target.value)}
              className="mt-2 w-full rounded-lg border border-white/20 bg-[#202b30] p-3"
            >
              {cases.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <div role="status" className="my-5 rounded-xl border border-white/10 bg-white/5 p-5">
              <strong className={result.ready ? 'text-teal-200' : 'text-amber-200'}>
                {result.ready ? 'Plan checks passed' : 'Needs revision'}
              </strong>
              {result.issues.map((i) => (
                <p className="mt-2 text-sm" key={i.code + i.shot}>
                  {i.shot && <b>{shots.find((s) => s.id === i.shot)?.description} — </b>}
                  {i.message}
                </p>
              ))}
            </div>
            <p className="text-xs tracking-widest text-slate-400 uppercase">Simulated video cost</p>
            <p className="mt-2 text-2xl">
              {result.quote?.units} / {cap} units
            </p>
            <p className="mt-2 text-sm text-slate-300">
              {result.quote?.sourceSeconds}s of source footage for a 15s cut. Excludes images and
              export.
            </p>
          </aside>
          <ol>
            {shots.map((shot, i) => {
              const failed = result.issues.some((issue) => issue.shot === shot.id);
              return (
                <li key={shot.id} className="flex items-start gap-4 border-t border-white/15 py-5">
                  <span className="font-mono text-sm text-slate-400">0{i + 1}</span>
                  <div>
                    <h2 className="font-medium">{shot.description}</h2>
                    <p className="mt-1 text-xs text-slate-300">
                      {shot.start / FPS}–{shot.end / FPS}s ·{' '}
                      {shot.references.map((r) => r.version.replace('-v1', '')).join(' · ')}
                    </p>
                    {shot.overlay && (
                      <p className="mt-3 font-serif text-[#d7bd84]">{shot.overlay.text}</p>
                    )}
                  </div>
                  <span
                    className={'ml-auto text-xs ' + (failed ? 'text-amber-200' : 'text-teal-200')}
                  >
                    {failed ? 'Review' : 'Pass'}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
        <SavedPilot command={{ op: 'save', plan }} ready={result.ready} />
      </div>
    </main>
  );
}
