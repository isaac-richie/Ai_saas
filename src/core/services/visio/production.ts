import { learnedChoice, type Rating } from './outcomes';
import {
  enabledVideoModels,
  fastTrackUnitsForDuration,
  type VideoModelChoice,
} from '@/core/config/kie-video-models';
import type { ReelShot } from '@/core/services/reels/director';

export const studios = {
  reels: ['Reels', '/dashboard/reels'],
  anime: ['Anime', '/dashboard/anime'],
  ugc: ['Ads & UGC', '/dashboard/fast-video'],
  voice: ['Voice', '/dashboard/voice'],
  editor: ['Editor', '/dashboard/edit'],
} as const;
export type Studio = keyof typeof studios;
export function routeFor(brief: string): Studio[] {
  const start: Studio = /anime|manga|cel.shad/i.test(brief)
    ? 'anime'
    : /\b(ugc|advert|ad|commercial|campaign)\b/i.test(brief)
      ? 'ugc'
      : 'reels';
  return [
    start,
    ...(/\b(voice|voiceover|narrat\w*|dialogue|spoken)\b/i.test(brief) ? ['voice' as const] : []),
    'editor',
  ];
}
export function briefChecks(text: string) {
  const notes: string[] = [];
  if (text.trim().length < 20) notes.push('Define a subject, action and final image.');
  if (
    /\b(same|consistent|identical)\b/i.test(text) &&
    !/(outfit|wears|hair|reference|portrait)/i.test(text)
  )
    notes.push('Lock a portrait and wardrobe before repeating the character.');
  if (/\b(reads?|letter|sign|message|note)\b/i.test(text) && !/[“"].+?[”"]/.test(text))
    notes.push('Specify the visible words on the prop or overlay them in the edit.');
  if (/\b(4k|2160p)\b/i.test(text))
    notes.push('Check native resolution before budgeting for a 4K export.');
  return notes;
}
type Shot = Pick<
  ReelShot,
  'visual' | 'motion' | 'cast' | 'duration_s' | 'prop_text' | 'voiceover' | 'image'
>;
export function shotChecks(shot: Shot, prior?: Shot) {
  const notes: string[] = [];
  if (shot.voiceover.trim().split(/\s+/).length > Math.ceil(shot.duration_s * 2.8))
    notes.push('Shorten narration or extend this shot.');
  if (
    !shot.prop_text &&
    /\b(reads?|opens? (?:a |the )?(?:note|letter)|handwritten|legible)\b/i.test(shot.visual)
  )
    notes.push('Check readable prop text.');
  if (shot.duration_s < 3 && shot.motion.split(/\bthen\b|;|\bafter that\b/i).length > 1)
    notes.push('Split the motion or keep one action.');
  if (
    shot.image === null &&
    !shot.cast.length &&
    /\b(woman|man|girl|boy|hero|soldier|warrior|she|he)\b/i.test(shot.visual)
  )
    notes.push('Link a cast portrait if the character recurs.');
  if (prior && prior.cast.some((name) => shot.cast.includes(name))) {
    const clothes = (s: string) =>
      new Map(
        [
          ...s
            .toLowerCase()
            .matchAll(
              /\b(red|blue|black|green|yellow|gold|silver|white|orange|purple) (coat|shirt|cape|robe|sash|jacket|dress|helmet|armou?r)\b/g
            ),
        ].map((m) => [m[2], m[1]])
      );
    const before = clothes(prior.visual);
    for (const [item, color] of clothes(shot.visual))
      if (before.has(item) && before.get(item) !== color)
        notes.push('Check ' + item + ' colour against the previous shot.');
  }
  return notes;
}
export function routeShot(
  shot: Pick<Shot, 'visual' | 'motion' | 'cast'>,
  choice: VideoModelChoice,
  enabled = enabledVideoModels(),
  history: Rating[] = []
) {
  // Reel renders always animate a locked first frame for five seconds, even if the edit trims it.
  const matches = enabled.filter((m) => m.exactFrame && m.minSeconds <= 5 && m.maxSeconds >= 5);
  const expressive =
    /anime|cel.shad|illustrat|stylis|styliz|cartoon|stop.motion|orbit|whip pan|tracking|rapid|fight|chase/i.test(
      shot.visual + ' ' + shot.motion
    ) || shot.cast.length > 1;
  const preferred = choice === 'auto' ? (expressive ? 'seedance' : 'kling') : choice;
  const profile = expressive ? ('action' as const) : ('realistic' as const);
  const learned =
    choice === 'auto' ? learnedChoice(history, profile, matches, preferred) : undefined;
  const model = learned?.model ?? matches.find((m) => m.id === preferred) ?? matches[0];
  if (!model) return null;
  return {
    model,
    profile,
    units: fastTrackUnitsForDuration(5),
    reason: learned
      ? 'Higher approval per unit across ' + learned.n + ' similar rated takes'
      : model.id !== preferred
        ? 'Available exact-frame alternative'
        : choice !== 'auto'
          ? 'Your selection'
          : expressive
            ? 'Complex movement or stylised cast'
            : 'Short realistic take',
  };
}
export type Lesson = { kind: 'keep' | 'avoid' | 'fix'; text: string };
export function learn(old: Lesson[], item: Lesson) {
  const text = item.text.trim();
  if (!text || text.length > 120 || /@|https?:|www\.|(?:\d[ .()-]?){9}/i.test(text)) return old;
  return [
    { kind: item.kind, text },
    ...old.filter((l) => l.text.toLowerCase() !== text.toLowerCase()),
  ].slice(0, 8);
}

// Prioritise flagged shots, then cover the beginning, middle and end.
export function reviewOrder(risks: number[]) {
  const last = risks.length - 1;
  if (last < 0) return [];
  const flagged = risks
    .map((_, i) => i)
    .filter((i) => risks[i] > 0)
    .sort((a, b) => risks[b] - risks[a]);
  return Array.from(new Set([...flagged, 0, Math.floor(risks.length / 2), last])).slice(0, 3);
}
