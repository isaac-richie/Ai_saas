'use client';
import { STUDIO_VOICES } from '@/core/config/voices';
import type { MyVoice } from '@/core/services/speech/voice-design';

/** The ready voices and the creator's own, in one list. `none` offers no voice at all. */
export function VoicePicker({
  id,
  value,
  mine,
  none,
  disabled,
  className,
  onChange,
}: {
  id?: string;
  value: string;
  mine: MyVoice[];
  none?: string;
  disabled?: boolean;
  className: string;
  onChange: (voice: string) => void;
}) {
  const known = !value || mine.some((v) => v.id === value) || STUDIO_VOICES.some((v) => v.id === value);
  return (
    <select id={id} className={className} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>
      {none !== undefined && <option value="">{none}</option>}
      {/* Still loading, or deleted in Voice Studio since. */}
      {!known && <option value={value}>One of my voices</option>}
      {mine.length > 0 && (
        <optgroup label="My voices">
          {mine.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </optgroup>
      )}
      <optgroup label="Ready voices">
        {STUDIO_VOICES.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label} · {v.hint}
          </option>
        ))}
      </optgroup>
    </select>
  );
}
