'use client';
import { useState } from 'react';
import {
  MAX_LOOK,
  PICK_TABS,
  picked,
  surprise,
  withPick,
} from '@/core/services/anime/character-picks';

/** Build someone by tapping. Every tap edits the words below it, so both always say the same thing. */
export default function CharacterBuilder({
  look,
  onChange,
}: {
  look: string;
  onChange: (look: string) => void;
}) {
  const [tab, setTab] = useState(PICK_TABS[0].id);
  const [full, setFull] = useState(false);
  const open = PICK_TABS.find((t) => t.id === tab)!;
  function set(next: string | null) {
    setFull(next === null);
    if (next !== null) onChange(next);
  }
  return (
    <div className="rounded-3xl border border-white/10 bg-[#151517] p-4 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold">Build your character</h3>
        <button
          type="button"
          className="min-h-11 rounded-xl border border-white/20 px-4 text-sm hover:border-amber-100"
          onClick={() => set(surprise(look))}
        >
          Surprise me
        </button>
      </div>
      <div
        className="mt-4 grid grid-cols-4 gap-1 rounded-2xl bg-black/30 p-1"
        role="group"
        aria-label="Part to build"
      >
        {PICK_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={t.id === tab}
            className="min-h-11 rounded-xl text-sm text-white/65 transition-colors hover:text-white aria-pressed:bg-white/10 aria-pressed:font-medium aria-pressed:text-amber-100"
            onClick={() => setTab(t.id)}
          >
            {t.name}
          </button>
        ))}
      </div>
      <div className="mt-6 space-y-6">
        {open.groups.map((group) => {
          const now = picked(look, group);
          return (
            <fieldset key={group.id}>
              <legend className="text-sm text-white/65">
                {group.name}
                {now?.swatch && <span className="text-white"> · {now.name}</span>}
              </legend>
              <div className={'mt-3 flex flex-wrap ' + (group.picks[0].swatch ? 'gap-3' : 'gap-2')}>
                {group.picks.map((pick) => {
                  const on = now?.text === pick.text;
                  const common = {
                    type: 'button' as const,
                    'aria-pressed': on,
                    // Tapping the same one again leaves it open.
                    onClick: () => set(withPick(look, group, on ? null : pick)),
                  };
                  return pick.swatch ? (
                    <button
                      key={pick.text}
                      {...common}
                      aria-label={pick.name}
                      title={pick.name}
                      style={{ backgroundColor: pick.swatch }}
                      className="size-11 rounded-full border border-white/25 transition-shadow aria-pressed:ring-2 aria-pressed:ring-amber-200 aria-pressed:ring-offset-4 aria-pressed:ring-offset-[#151517]"
                    />
                  ) : (
                    <button
                      key={pick.text}
                      {...common}
                      className="min-h-11 rounded-xl border border-white/15 px-4 text-sm text-white/80 transition-colors hover:border-amber-100/60 aria-pressed:border-amber-200 aria-pressed:bg-amber-200/10 aria-pressed:text-amber-100"
                    >
                      {pick.name}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
      </div>
      {full && (
        <p role="alert" className="mt-5 text-sm text-rose-200">
          That goes past {MAX_LOOK} characters. Shorten your own words below, then try again.
        </p>
      )}
    </div>
  );
}
