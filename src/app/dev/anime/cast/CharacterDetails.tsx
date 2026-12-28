'use client';
import { useState } from 'react';
import { VoicePicker } from '@/interface/components/voice/VoicePicker';
import { useMyVoices } from '@/interface/components/voice/use-my-voices';
import { MAX_ROLE, type Character } from '@/core/services/anime/characters';

const TAG_COLOURS = [
  'text-[#f5d39f] border-[#f5d39f]/45',
  'text-teal-200 border-teal-200/45',
  'text-sky-200 border-sky-200/45',
  'text-rose-200 border-rose-200/45',
  'text-violet-200 border-violet-200/45',
];
/** One colour per character, in cast order. The name is always written too. */
export const tagColour = (index: number) => TAG_COLOURS[Math.max(0, index) % TAG_COLOURS.length];

type Change = (command: Record<string, unknown>) => Promise<Character[] | null>;
const field =
  'mt-1.5 w-full min-w-0 rounded-xl border border-white/15 bg-black/30 px-3 py-2.5 text-base text-white placeholder:text-white/40 focus:border-amber-200 focus:outline-none focus:ring-2 focus:ring-amber-200/15 disabled:opacity-60';

/** Their name, their part in the story and how they sound. None of it changes their pictures. */
export default function CharacterDetails({
  character: c,
  name: current,
  disabled,
  onChange,
  onRenamed,
  onDone,
}: {
  character: Character;
  /** Null when the name is edited elsewhere on the screen. */
  name: string | null;
  disabled?: boolean;
  onChange: Change;
  onRenamed?: (from: string, to: string) => void;
  onDone?: () => void;
}) {
  const [name, setName] = useState(current ?? '');
  const [role, setRole] = useState(c.role ?? '');
  const [voice, setVoice] = useState(c.voice ?? '');
  const mine = useMyVoices();
  const renamed = current !== null && name.trim() !== '' && name.trim() !== current;
  const changed = renamed || role.trim() !== (c.role ?? '') || voice !== (c.voice ?? '');

  async function save() {
    // One at a time, so a refused name still keeps the parts that were fine.
    if (role.trim() !== (c.role ?? '') && !(await onChange({ op: 'role', character: c.id, role: role.trim() })))
      return;
    if (voice !== (c.voice ?? '') && !(await onChange({ op: 'voice', character: c.id, voice: voice || null })))
      return;
    if (renamed) {
      if (!(await onChange({ op: 'rename', character: c.id, name: name.trim() }))) return;
      onRenamed?.(current, name.trim());
    }
    onDone?.();
  }

  return (
    <div className="grid gap-3 text-sm sm:grid-cols-2">
      {current !== null && (
        <label className="min-w-0">
          Name
          <input className={field} maxLength={32} disabled={disabled} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <label className="min-w-0">
        Role <span className="text-white/50">(optional)</span>
        <input
          className={field}
          maxLength={MAX_ROLE}
          placeholder="Main hero, rival, little sister…"
          disabled={disabled}
          value={role}
          onChange={(e) => setRole(e.target.value)}
        />
      </label>
      <label className="min-w-0">
        Voice <span className="text-white/50">(for Voice Studio)</span>
        <VoicePicker
          className={field}
          disabled={disabled}
          mine={mine.voices}
          none="No voice yet"
          value={voice}
          onChange={setVoice}
        />
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button
          type="button"
          className="min-h-11 rounded-xl bg-[#f1ce94] px-4 py-2 text-sm font-semibold text-black enabled:hover:bg-[#ffdfaa] disabled:opacity-50"
          disabled={disabled || !changed || (current !== null && !name.trim())}
          onClick={() => void save()}
        >
          {disabled ? 'Saving…' : 'Save details'}
        </button>
        {onDone && (
          <button type="button" className="min-h-11 px-2 text-sm text-white/70 hover:text-white" disabled={disabled} onClick={onDone}>
            Close
          </button>
        )}
        {renamed && <span className="text-xs text-white/60">Films you already planned keep the old name.</span>}
      </div>
    </div>
  );
}
