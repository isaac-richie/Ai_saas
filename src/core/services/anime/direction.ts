import { z } from 'zod';

export const rhythmSchema = z
  .strictObject({
    markers: z
      .array(
        z.strictObject({
          at: z.number().min(0).max(60),
          beat: z.enum(['anticipation', 'contact', 'recoil', 'recovery', 'cut']),
        })
      )
      .max(16)
      .optional(),
    seconds: z.number().positive().max(60),
    beats: z
      .array(
        z.strictObject({
          at: z.number().min(0).max(60),
          motion: z.enum(['hold', 'move', 'burst']),
          direction: z.enum(['left', 'right', 'up', 'down', 'mixed']),
        })
      )
      .min(1)
      .max(120),
  })
  .refine((r) => !r.markers || r.markers.every((m) => m.at < r.seconds))
  .refine((r) => r.beats.every((b, i) => b.at < r.seconds && (!i || b.at > r.beats[i - 1].at)));
export type Rhythm = z.infer<typeof rhythmSchema>;

// Estimate dominant travel in a 32x18 luma grid. Ignore flat areas and ambiguous matches.
export function movement(a: Uint8Array, b: Uint8Array) {
  let delta = 0,
    dx = 0,
    dy = 0,
    count = 0;
  for (let i = 0; i < a.length; i++) delta += Math.abs(a[i] - b[i]);
  for (let y = 4; y < 14; y += 3)
    for (let x = 4; x < 28; x += 3) {
      let best = Infinity,
        next = Infinity,
        h = 0,
        v = 0;
      for (let j = -3; j <= 3; j++)
        for (let i = -3; i <= 3; i++) {
          let cost = 0;
          for (let k = -1; k <= 1; k++)
            for (let m = -1; m <= 1; m++) {
              const n = (y + k) * 32 + x + m;
              cost += Math.abs(a[n] - b[n + j * 32 + i]);
            }
          if (cost < best) {
            next = best;
            best = cost;
            h = i;
            v = j;
          } else next = Math.min(next, cost);
        }
      if (best + 12 < next && best < 135) {
        dx += h;
        dy += v;
        count++;
      }
    }
  const direction: Rhythm['beats'][number]['direction'] =
    count < 3 || Math.max(Math.abs(dx), Math.abs(dy)) < count * 0.4
      ? 'mixed'
      : Math.abs(dx) > Math.abs(dy)
        ? dx > 0
          ? 'right'
          : 'left'
        : dy > 0
          ? 'down'
          : 'up';
  return { energy: delta / a.length, direction };
}

// Use a robust energy measure. A single hard cut shouldn't turn a quiet interval into a burst.
export function classifyMotion(
  samples: { at: number; energy: number; direction: Rhythm['beats'][number]['direction'] }[]
): Rhythm['beats'] {
  const sorted = samples.map((s) => s.energy).sort((a, b) => a - b);
  const burst = Math.max(24, sorted[Math.floor(sorted.length * 0.8)] ?? 24);
  return samples.map(({ at, energy, direction }) => ({
    at,
    direction: energy < 6 ? 'mixed' : direction,
    motion: energy < 6 ? 'hold' : energy < burst ? 'move' : 'burst',
  }));
}

export const cueSchema = z.strictObject({
  frame: z.int().min(0).max(119),
  impact: z.enum(['none', 'ink', 'smear', 'flare']),
  sound: z.enum(['none', 'drum', 'thunder', 'strike', 'silence']),
  level: z.int().min(0).max(100),
  delay: z.int().min(0).max(8),
});
export type Cue = z.infer<typeof cueSchema>;
export const noCue: Cue = { frame: 0, impact: 'none', sound: 'none', level: 65, delay: 0 };
export function validCue(c: Cue, frames: number) {
  return (
    c.frame < frames && (c.sound === 'none' || c.sound === 'silence' || c.frame + c.delay < frames)
  );
}

// One deterministic mono sample bank for browser audition and server export.
export function cueSamples(c: Cue, frames: number) {
  const samples = new Float32Array(frames * 2000);
  if (c.sound === 'none' || c.sound === 'silence') return samples;
  let seed = 73,
    low = 0;
  for (let i = (c.frame + c.delay) * 2000, n = 0; i < samples.length; i++, n++) {
    const t = n / 48000;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    low += 0.022 * (noise - low);
    const wave = (hz: number) => Math.sin(2 * Math.PI * hz * t);
    const drum =
      Math.sin(2 * Math.PI * (78 * t + 2.3 * (1 - Math.exp(-41 * t)))) * 0.68 * Math.exp(-10 * t);
    const value =
      c.sound === 'drum'
        ? drum + wave(175) * 0.23 * Math.exp(-17 * t)
        : c.sound === 'strike'
          ? drum +
            0.36 * noise * Math.exp(-59 * t) +
            (0.22 * wave(1260) + 0.14 * wave(2137)) * Math.exp(-7 * t)
          : (0.9 * low * 4 + 0.21 * wave(42) + 0.14 * wave(50)) * Math.exp(-1.6 * t) +
            0.4 * noise * Math.exp(-40 * t);
    samples[i] =
      ((Math.tanh(value) * c.level) / 100) * Math.min(1, n / 18, (samples.length - i) / 480);
  }
  return samples;
}

// Convert absolute source time once, then assign the marker to exactly one cut.
export function markersForShot(
  reference: Rhythm | undefined,
  shots: { frames: number }[],
  index: number
) {
  if (!reference?.markers || !shots[index]) return [];
  const total = shots.reduce((n, s) => n + s.frames, 0);
  const start = shots.slice(0, index).reduce((n, s) => n + s.frames, 0);
  return reference.markers
    .map((m) => ({
      ...m,
      frame: Math.min(total - 1, Math.round((m.at * total) / reference.seconds)) - start,
    }))
    .filter((m) => m.frame >= 0 && m.frame < shots[index].frames);
}
