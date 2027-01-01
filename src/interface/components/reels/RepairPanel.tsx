'use client';
import { useState } from 'react';
import { repairCost, type Repair } from '@/core/services/visio/repair';

export function RepairPanel({
  items,
  unit,
  disabled,
  approve,
}: {
  items: Repair[];
  unit: number;
  disabled: boolean;
  approve: (selected: Repair[], cap: number) => void;
}) {
  const [selected, setSelected] = useState<Repair[]>([]);
  const [cap, setCap] = useState(String(unit * items.length));
  const cost = repairCost(selected, unit, Number(cap));
  if (!items.length) return null;
  return (
    <details className="my-3 rounded-xl border border-white/15 p-3 text-sm">
      <summary className="text-gold-200 cursor-pointer">
        Review suggested repairs · {items.length} shots
      </summary>
      <fieldset disabled={disabled} className="space-y-3 pt-3">
        <p>
          Only likely issues are included. Check the evidence and select the takes to replace. Each
          uses the original still. Failed replacements keep the previous clip.
        </p>
        {items.map((item) => {
          const draft = selected.find((s) => s.index === item.index);
          return (
            <div key={item.index}>
              <label>
                <input
                  type="checkbox"
                  checked={!!draft}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked
                        ? [...selected, item]
                        : selected.filter((s) => s.index !== item.index)
                    )
                  }
                />{' '}
                Shot {item.index + 1} · {unit} units
              </label>
              {item.evidence.map((line, i) => (
                <p key={i} className="text-white/75">
                  {line}
                </p>
              ))}
              {draft ? (
                <textarea
                  aria-label={'Repair for shot ' + (item.index + 1)}
                  className="w-full rounded bg-white/10 p-2"
                  maxLength={400}
                  value={draft.note}
                  onChange={(e) =>
                    setSelected(
                      selected.map((s) => (s === draft ? { ...s, note: e.target.value } : s))
                    )
                  }
                />
              ) : (
                <p>{item.note}</p>
              )}
            </div>
          );
        })}
        <label>
          Maximum video units{' '}
          <input
            className="w-16 rounded bg-white/10 p-2"
            type="number"
            min={1}
            max={20}
            value={cap}
            onChange={(e) => setCap(e.target.value)}
          />
        </label>
        <p>One attempt per selected shot. Stops on failure. Review before exporting.</p>
        <button
          type="button"
          className="rounded bg-white px-3 py-2 text-black disabled:opacity-40"
          disabled={!cost}
          onClick={() => approve(selected, Number(cap))}
        >
          {cost
            ? 'Approve ' + selected.length + ' repairs · ' + cost + ' units'
            : selected.length
              ? 'Check the limit and correction notes'
              : 'Select shots to repair'}
        </button>
      </fieldset>
    </details>
  );
}
