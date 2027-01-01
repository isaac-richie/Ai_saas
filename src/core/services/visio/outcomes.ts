import type { KieVideoModelFamily } from '@/core/config/kie-video-models';
export type Profile = 'action' | 'realistic';
export type Rating = {
  take: string;
  profile: Profile;
  model: string;
  units: number;
  kept: boolean;
};

export function ratings(raw: unknown): Rating[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw
    .filter((r) => {
      if (
        !r ||
        typeof r.take !== 'string' ||
        !/^[a-f0-9-]{36}$/i.test(r.take) ||
        seen.has(r.take) ||
        !['action', 'realistic'].includes(r.profile) ||
        typeof r.model !== 'string' ||
        !Number.isSafeInteger(r.units) ||
        r.units < 1 ||
        r.units > 20 ||
        typeof r.kept !== 'boolean'
      )
        return false;
      seen.add(r.take);
      return true;
    })
    .slice(0, 100);
}

// Smoothed accepted takes per charged unit. Only depart from the default
// when a compatible model has several observations and a meaningful edge.
export function learnedChoice(
  history: Rating[],
  profile: Profile,
  compatible: KieVideoModelFamily[],
  fallback: string
) {
  const scores = compatible.map((model) => {
    const samples = history.filter((r) => r.model === model.id && r.profile === profile);
    const units = samples.reduce((n, r) => n + r.units, 0);
    const kept = samples.filter((r) => r.kept).length;
    return { model, n: samples.length, score: (1 + kept) / (2 + units) };
  });
  const baseline = scores.find((s) => s.model.id === fallback)?.score ?? 0.5;
  return scores
    .filter((s) => s.n >= 3 && s.score > baseline + 0.1)
    .sort((a, b) => b.score - a.score)[0];
}
