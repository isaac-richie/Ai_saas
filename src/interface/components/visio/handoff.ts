import { useEffect } from 'react';
import type { Studio } from '@/core/services/visio/production';
// Transfers require a mounted, editable studio and a user click. No synthetic submit.
const sinks = new Map<Studio, (text: string) => boolean>();
export function useVisioDraft(studio: Studio, apply: (text: string) => boolean) {
  useEffect(() => {
    sinks.set(studio, apply);
    return () => {
      if (sinks.get(studio) === apply) sinks.delete(studio);
    };
  }, [studio, apply]);
}
export function transfer(studio: Studio, text: string) {
  return !!text.trim() && text.length <= 500 && !!sinks.get(studio)?.(text.trim());
}
