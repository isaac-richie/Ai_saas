/** Describing a new voice: the words, the limits and what each problem says. Safe for the browser. */
import { z } from 'zod';

export const MIN_DESCRIPTION = 20;
export const MAX_DESCRIPTION = 1000;
export const MAX_VOICE_NAME = 32;
export const MAX_MY_VOICES = 10;

/** A voice the creator made and kept. */
export type MyVoice = { id: string; name: string; description: string };
export type OfferedVoice = { id: string; audio: string; type: string; seconds: number };
export type VoiceDesign = { design: string; text: string; voices: OfferedVoice[] };

export const VOICE_SAYS = {
  length: `Please describe the voice in ${MIN_DESCRIPTION} to ${MAX_DESCRIPTION} characters.`,
  person: 'Please describe a voice by its sound, not a real person or a known character.',
  unsafe: 'We can’t make this voice. Describe a safe, non-sexual voice instead.',
  unchecked: 'We could not check your description. Nothing was made. Try again.',
  refused: 'The voice maker didn’t accept this. Change the description and try again.',
  failed: 'We could not make your voices. You have not been charged. Try again.',
  busy: 'The voice maker is busy or out of credit. You have not been charged. Try again later.',
  off: 'Creating voices isn’t switched on yet. You can still use the ready voices.',
  limit: `You can save up to ${MAX_MY_VOICES} voices. Delete one to add another.`,
  full: 'Visiowave has no room for more saved voices right now. Yours is still here, so try saving again later.',
  saved: 'You already saved this voice.',
  expired: 'This voice is no longer available. Create new voices and save one of those.',
  unsaved: 'We could not save this voice. Try again.',
  missing: 'That voice is no longer in your list.',
} as const;

const description = z.string().trim().min(MIN_DESCRIPTION, VOICE_SAYS.length).max(MAX_DESCRIPTION, VOICE_SAYS.length);
const name = z.string().trim().min(1, 'Give your voice a name.').max(MAX_VOICE_NAME, `Keep the name under ${MAX_VOICE_NAME + 1} characters.`);
export const voiceCommand = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('design'), description, script: z.string().max(1500) }),
  z.strictObject({ op: z.literal('save'), design: z.uuid(), voice: z.string().min(1).max(200), name }),
  z.strictObject({ op: z.literal('rename'), id: z.uuid(), name }),
  z.strictObject({ op: z.literal('delete'), id: z.uuid() }),
]);
export type VoiceCommand = z.infer<typeof voiceCommand>;

const NEUTRAL = 'This is how I sound when I read your story aloud, one line after another, calm and clear.';
const size = (text: string) => Array.from(text).length;
/** What the three voices read: the creator's own opening, 100 to 150 characters, because length is the price. */
export function sampleText(script: string) {
  const own = script.trim().replace(/\s+/g, ' ');
  const letters = Array.from(own);
  if (letters.length > 150) {
    const cut = letters.slice(0, 150).join('');
    const sentence = cut.match(/^.*[.!?。！？](?=\s|$)/u)?.[0] ?? '';
    if (size(sentence) >= 100) return sentence;
    const words = cut.replace(/\s+\S*$/u, '');
    return size(words) >= 100 ? words : cut;
  }
  if (letters.length >= 100) return own;
  const start = own && !/[.!?。！？…]$/u.test(own) ? own + '.' : own;
  const text = [start, NEUTRAL].filter(Boolean).join(' ');
  if (size(text) < 100) return `${text} Listen closely.`;
  return size(text) <= 150 ? text : Array.from(text).slice(0, 150).join('').replace(/\s+\S*$/u, '');
}

/** "Sound like X", "X's voice", "clone": caught at once, before anything is asked of a service. */
export function namesSomeone(text: string) {
  return (
    /\b(?:clone|cloned|cloning|impersonat\w*|imitat\w*|impression of|deep ?fake\w*)\b/i.test(text) ||
    /\b(?:[Ss]ounds?|[Ss]ounding|[Tt]alks?|[Ss]peaks?|[Jj]ust|[Ee]xactly) (?:just |exactly |a lot )?like (?:[Tt]he )?(?:(?:[Aa]ctor|[Aa]ctress|[Ss]inger|[Rr]apper|[Pp]resident) )?\p{Lu}[\p{L}'.-]+ \p{Lu}/u.test(text) ||
    /\b\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+[’']s voice\b/u.test(text)
  );
}

export const VOICE_CHIPS = [
  { label: 'Who', words: ['a woman’s voice', 'a man’s voice'] },
  { label: 'Age', words: ['in their 20s', 'in their 40s', 'in their 70s'] },
  { label: 'Accent', words: ['American accent', 'British accent', 'Nigerian accent', 'Irish accent', 'Australian accent', 'Indian accent'] },
  { label: 'Mood', words: ['warm and friendly', 'serious and dramatic', 'bright and excited', 'soft and soothing', 'dark and mysterious'] },
  { label: 'Pace', words: ['slow and unhurried', 'steady pace', 'quick and lively'] },
  { label: 'Pitch', words: ['deep and low', 'medium pitch', 'high and light'] },
] as const;
const plain = (s: string) => s.replace(/['‘’]/g, "'").toLowerCase();
export const hasWords = (text: string, words: string) => plain(text).includes(plain(words));

/** Adds a chip's words, swaps them for another from its group, or takes them out again. */
export function toggleWords(text: string, words: string) {
  const group = VOICE_CHIPS.find((g) => (g.words as readonly string[]).includes(words));
  const swap = group?.words.find((w) => hasWords(text, w));
  if (swap) {
    const at = plain(text).indexOf(plain(swap));
    const before = text.slice(0, at), after = text.slice(at + swap.length);
    if (swap !== words) return capital(before + words + after);
    const rest = before.trim() ? before.replace(/[,\s]+$/, '') + after : after.replace(/^[,\s]+/, '');
    return capital(rest.trim());
  }
  const base = text.trimEnd();
  if (!base) return capital(words);
  return base + (/[,;:.!?]$/.test(base) ? ' ' : ', ') + (/[.!?]$/.test(base) ? capital(words) : words);
}
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
