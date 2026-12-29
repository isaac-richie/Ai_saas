/** A script read scene by scene, each with its own voice and direction. Safe for the browser. */
import { z } from 'zod';
import { storySchema } from '@/core/services/anime/story';
import { STUDIO_VOICE_IDS } from '@/core/config/voices';

export const MAX_SCENES = 20;
/** For the whole script. */
export const MAX_SCRIPT = 10_000;
/** What one request reads, so a long scene never waits on one slow reply. */
export const MAX_PART = 1500;
export const MAX_DIRECTION = 120;
export const DIRECTIONS = ['whispering', 'excited', 'tired and slow', 'angry', 'sad', 'cheerful', 'out of breath'] as const;

/** Turns in one conversation. */
export const MAX_LINES = 12;
/** Seconds between two people talking. */
export const TALK_GAP = 0.25;

const lineSchema = z.object({
  id: z.string().min(1).max(64),
  text: z.string().max(MAX_SCRIPT),
  voice: z.string().min(1).max(64),
  /** A saved anime character, or null for the narrator. */
  character: z.string().max(64).nullable(),
  /** Who speaks, for someone who isn't saved in My cast. */
  speaker: z.string().max(32).default(''),
  direction: z.string().max(MAX_DIRECTION),
});
export type Line = z.infer<typeof lineSchema>;
const sceneSchema = lineSchema.extend({
  speed: z.number().min(0.7).max(1.2),
  /** Turns of a conversation, two or more. When there are any, they are the scene and its own words are unused. */
  talk: z.array(lineSchema).max(MAX_LINES).default([]),
});
export type Scene = z.infer<typeof sceneSchema>;
export const newLine = (from: Partial<Line> = {}): Line => ({
  id: crypto.randomUUID(), text: '', voice: STUDIO_VOICE_IDS[0], character: null, speaker: '', direction: '', ...from,
});
export const newScene = (from: Partial<Scene> = {}): Scene => ({
  ...newLine(), speed: 1, talk: [], ...from,
});

/** Everyone who speaks in a scene, in order. */
export const linesOf = (s: Scene): Line[] => (s.talk.length ? s.talk : [s]);
const spokenLines = (s: Scene) => linesOf(s).filter((l) => l.text.trim());
export const sceneText = (s: Scene) => spokenLines(s).map((l) => l.text.trim()).join(' / ');
export const sceneLength = (s: Scene) => linesOf(s).reduce((n, l) => n + l.text.length, 0);
/** Whether a scene has something too short to be spoken. */
export const tooShort = (s: Scene) =>
  s.talk.length ? !spokenLines(s).length || spokenLines(s).some((l) => l.text.trim().length < 2) : s.text.trim().length < 3;

/** The scene becomes a conversation: its words are the first turn, and somebody else answers. */
export function startTalk(s: Scene, answer: Partial<Line>): Scene {
  const { text, voice, character, speaker, direction } = s;
  return { ...s, text: '', talk: [newLine({ text, voice, character, speaker, direction }), newLine(answer)] };
}
/** Takes a turn out. One voice left is an ordinary scene again. */
export function dropLine(s: Scene, line: string): Scene {
  const talk = s.talk.filter((l) => l.id !== line);
  return talk.length > 1 ? { ...s, talk } : { ...s, ...talk[0], id: s.id, talk: [] };
}
/** What this browser remembered. Anything unreadable is dropped, never the whole script. */
export function restoreScenes(raw: string | null): Scene[] {
  try {
    const list = JSON.parse(raw ?? '[]');
    return Array.isArray(list) ? list.flatMap((s) => sceneSchema.safeParse(s).data ?? []).slice(0, MAX_SCENES) : [];
  } catch {
    return [];
  }
}

/** The delivery note as the voice reads it. Brackets would end the note early, so they go. */
export const cleanDirection = (s: string) => s.replace(/[[\]<>{}\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_DIRECTION);

/** Cuts a script at sentence ends, then at spaces, into parts no longer than `max`. Loses no words. */
export function splitScript(text: string, max = MAX_PART): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const ends = [...head.matchAll(/[.!?…]["'”’)]*(?=\s)|[。！？]|\n/gu)];
    const end = ends.at(-1);
    let cut = end ? end.index + end[0].length : 0;
    if (cut < max / 4) cut = Math.max(cut, head.search(/\s\S*$/u));
    if (cut <= 0) {
      cut = max;
      // Never through the middle of one character.
      if (/[\uD800-\uDBFF]/.test(rest[cut - 1])) cut--;
    }
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  // A last crumb too short to read alone goes with the part before it.
  if (rest && rest.length < 3 && parts.length) parts[parts.length - 1] += ' ' + rest;
  else if (rest) parts.push(rest);
  return parts;
}

/** Same key, same sound: used to skip scenes that haven't changed. */
export const sceneKey = (s: Scene) => {
  const lines = spokenLines(s).map((l) => [l.voice, s.speed, cleanDirection(l.direction), l.text.trim()]);
  return JSON.stringify(s.talk.length ? lines : [s.voice, s.speed, cleanDirection(s.direction), s.text.trim()]);
};

export type Part = { key: string; line: string; voice: string; direction: string; text: string };
/** What is read, one list per turn, each piece short enough for one request. */
export const sceneTurns = (s: Scene): Part[][] =>
  spokenLines(s).map((l) => {
    const direction = cleanDirection(l.direction);
    // The voice service wants three characters, and "No" or "Hi" is a fair answer.
    const words = l.text.trim().length < 3 ? l.text.trim() + '.' : l.text;
    return splitScript(words).map((text, i) => ({
      key: JSON.stringify([s.id, l.id, i, l.voice, s.speed, direction, text]), line: l.id, voice: l.voice, direction, text,
    }));
  });

const RATES = [44100, 48000, 32000];
const KBPS = [
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
];
/** Reads an MP3 frame header at `at`, or null when there isn't one. */
function frameAt(b: Uint8Array, at: number) {
  if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1] & 0xe6) !== 0xe2) return null;
  const version = (b[at + 1] >> 3) & 3; // 3 = MPEG 1, 2 = MPEG 2, 0 = MPEG 2.5
  const kbps = KBPS[version === 3 ? 0 : 1][b[at + 2] >> 4];
  const base = RATES[(b[at + 2] >> 2) & 3];
  if (version === 1 || !kbps || !base) return null;
  const rate = version === 3 ? base : version === 2 ? base / 2 : base / 4;
  const samples = version === 3 ? 1152 : 576;
  const plain = Math.floor((samples * kbps * 125) / rate);
  return { size: plain + ((b[at + 2] >> 1) & 1), plain, rate, samples, mono: b[at + 3] >> 6 === 3, version };
}
/** The sound frames alone: no title tags, and no index that would report one part's length for the whole. */
function frames(input: ArrayBuffer) {
  let b = new Uint8Array(input);
  if (b.length > 10 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33)
    b = b.subarray(10 + (b[6] << 21) + (b[7] << 14) + (b[8] << 7) + b[9]);
  if (b.length > 128 && b[b.length - 128] === 0x54 && b[b.length - 127] === 0x41 && b[b.length - 126] === 0x47)
    b = b.subarray(0, b.length - 128);
  const at = b.findIndex((_, i) => {
    const f = frameAt(b, i);
    return Boolean(f && (i + f.size >= b.length || frameAt(b, i + f.size)));
  });
  const first = at < 0 ? null : frameAt(b, at);
  if (!first) return null;
  const head = String.fromCharCode(...b.subarray(at, at + Math.min(first.size, 200)));
  const index = /Xing|Info|VBRI/.test(head);
  return { sound: b.subarray(index ? at + first.size : at), header: b.subarray(at, at + 4), ...first };
}
/** Joins MP3s into one, with `gap` seconds of silence between them. Null when they don't match. */
export function joinMp3(list: ArrayBuffer[], gap = 0): Blob | null {
  const read = list.map(frames);
  const first = read[0];
  if (!first || read.some((f) => !f || f.rate !== first.rate || f.version !== first.version || f.mono !== first.mono)) return null;
  // An all-zero frame after a valid header is silence.
  const quiet = new Uint8Array(first.plain);
  quiet.set(first.header);
  quiet[1] |= 1;
  quiet[2] &= 0xfd;
  const count = Math.round((gap * first.rate) / first.samples);
  const pause = new Uint8Array(quiet.length * count);
  for (let i = 0; i < count; i++) pause.set(quiet, i * quiet.length);
  return new Blob(
    read.flatMap((f, i) => (i && count ? [pause, new Uint8Array(f!.sound)] : [new Uint8Array(f!.sound)])),
    { type: 'audio/mpeg' }
  );
}

/** Joins every piece of every turn, with a breath between speakers. Null when they don't match. */
export async function joinTurns(turns: ArrayBuffer[][]): Promise<ArrayBuffer | null> {
  const said: ArrayBuffer[] = [];
  for (const turn of turns) {
    const whole = turn.length === 1 ? turn[0] : await joinMp3(turn)?.arrayBuffer();
    if (!whole) return null;
    said.push(whole);
  }
  return said.length === 1 ? said[0] : ((await joinMp3(said, TALK_GAP)?.arrayBuffer()) ?? null);
}

export type Speaker = { id: string; name: string; voice: string | null };
/** Every spoken line of the anime story in this browser, in order, in each character's own voice. */
export function scenesFromStory(raw: string | null, cast: Speaker[]): Scene[] {
  try {
    const story = storySchema.parse(JSON.parse(raw ?? 'null')?.story);
    return story.shots.flatMap((s) => {
      if (!s.line?.text.trim()) return [];
      const who = story.cast.find((c) => c.id === s.line!.speaker)!;
      const saved = cast.find((c) => c.id === who.pin?.character);
      return [
        newScene({
          text: s.line.text,
          character: saved?.id ?? null,
          speaker: saved ? '' : who.name,
          ...(saved?.voice ? { voice: saved.voice } : {}),
        }),
      ];
    });
  } catch {
    return [];
  }
}
