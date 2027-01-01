// Small local thumbnails only. Never transmit scan probes to the review provider.
export function probeTimes(base: number[]) {
  const start = base[0],
    span = base[base.length - 1] - start;
  const steps = base.length > 10 ? Math.min(300, Math.ceil(span / 85)) : Math.min(180, Math.ceil(span / 250));
  if (steps < base.length) return [];
  return Array.from({ length: steps + 1 }, (_, i) => start + Math.round((i * span) / steps));
}
export type Cut = { before: number; after: number; score: number };
export function difference(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4)
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return sum / ((a.length / 4) * 3);
}

// Retain the ends and fill uncovered stretches. Up to six transition pairs for detailed scans.
export function chooseFrames(base: number[], candidates: Cut[]) {
  const selected = new Set([base[0], base[base.length - 1]]);
  const cuts: Cut[] = [];
  const scores = candidates.map((c) => c.score).sort((a, b) => a - b);
  const threshold = Math.max(
    18,
    (scores.at(-1) ?? 0) * 0.65,
    (scores[Math.floor(scores.length / 2)] ?? 0) * 1.6
  );
  for (const c of [...candidates].sort((a, b) => b.score - a.score)) {
    if (cuts.length >= (base.length > 10 ? 6 : 3) || selected.size + 2 > base.length) break;
    if (
      c.score < threshold ||
      c.before < base[0] ||
      c.after > base[base.length - 1] ||
      c.after <= c.before
    )
      continue;
    if (
      cuts.some(
        (other) =>
          Math.abs(other.after - c.after) < Math.max(750, (base[base.length - 1] - base[0]) / 14)
      )
    )
      continue;
    selected.add(c.before);
    selected.add(c.after);
    cuts.push(c);
  }
  while (selected.size < base.length) {
    const distance = (ms: number) => Math.min(...Array.from(selected, (t) => Math.abs(ms - t)));
    const next = base.filter((t) => !selected.has(t)).sort((a, b) => distance(b) - distance(a))[0];
    if (next === undefined) break;
    selected.add(next);
  }
  return {
    times: [...selected].sort((a, b) => a - b),
    cuts: cuts.sort((a, b) => a.before - b.before),
  };
}

// A flash changes brightness everywhere. Prefer changes in the spatial pattern
// that remain visible after the next couple of probes.
export function transitions(times: number[], images: Uint8ClampedArray[]) {
  const centered = images.map((img) => {
    const mean = [0, 0, 0];
    for (let i = 0; i < img.length; i += 4)
      for (let c = 0; c < 3; c++) mean[c] += img[i + c] / (img.length / 4);
    return img.map((v, i) => (i % 4 === 3 ? 255 : 128 + v - mean[i % 4]));
  });
  const delta = (a: number, b: number) => difference(centered[a], centered[b]);
  const scores: Cut[] = [];
  for (let i = 1; i < images.length; i++) {
    const left = Math.max(0, i - 3),
      right = Math.min(images.length - 1, i + 2);
    const jump = delta(i - 1, i);
    const stable = Math.min(jump, delta(left, right), delta(i - 1, right), delta(left, i));
    const motion = (delta(left, i - 1) + delta(i, right)) / 2;
    scores.push({
      before: times[i - 1],
      after: times[i],
      score: Math.max(0, stable - motion * 0.55),
    });
  }
  return scores;
}
