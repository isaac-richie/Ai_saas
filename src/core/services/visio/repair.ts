import type { Finding } from '@/interface/components/visio/auto-review';
import type { ShotRun } from '@/interface/components/reels/reel-flow';
import { MAX_JOB_UNITS } from './job';

export function repairPlan(results: Finding[], runs: ShotRun[]) {
  return results
    .flatMap((f) => {
      const run = runs[f.index];
      if (
        !run ||
        run.clip.status !== 'ready' ||
        run.clip.url !== f.url ||
        run.still.url !== f.still ||
        (f.previous && runs[f.index - 1]?.clip.url !== f.previous.url)
      )
        return [];
      const findings = f.report.findings.filter((i) => i.confidence === 'Likely');
      if (!findings.length) return [];
      return [
        {
          index: f.index,
          still: f.still,
          url: f.url,
          note: findings
            .map((i) => i.correction)
            .join(' ')
            .slice(0, 400),
          evidence: findings.map((i) => i.evidence),
        },
      ];
    })
    .slice(0, 3);
}
export type Repair = ReturnType<typeof repairPlan>[number];
export function repairCost(items: Repair[], unit: number, limit: number) {
  const cost = items.length * unit;
  return items.length > 0 &&
    items.length <= 3 &&
    new Set(items.map((i) => i.index)).size === items.length &&
    items.every((i) => i.note.trim() && i.note.length <= 400) &&
    Number.isSafeInteger(unit) &&
    unit > 0 &&
    Number.isSafeInteger(limit) &&
    limit <= MAX_JOB_UNITS &&
    cost <= limit
    ? cost
    : null;
}
