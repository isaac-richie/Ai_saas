import type { Collaboration } from '@/core/services/visio/director';
import { briefChecks } from '@/core/services/visio/production';

export function coachTip(
  draft: string,
  workspace?: Collaboration['workspace'],
  video?: Collaboration['playback']
) {
  const idea = draft.trim();
  if (idea.length >= 12) {
    const warning = briefChecks(idea)[0];
    if (warning) return warning;
    if (
      /\b(ad|ugc|commercial)\b/i.test(idea) &&
      !/\b(hook|first|open|start|begin|show)\b/i.test(idea)
    )
      return 'Open on the result. What can viewers see in the first two seconds?';
    if (/\b(then|after)\b.*\b(then|after)\b/i.test(idea))
      return 'Split these actions across shots and carry one movement across the cut.';
  }
  if (video?.observed && video.dark)
    return 'This moment is very dark. Check the subject against the background before export.';
  if (video?.observed && video.still)
    return 'The frame has held for two seconds. Keep it for emphasis or cut on the next movement.';
  if (workspace?.area === 'editor' && workspace.shots >= 2 && !workspace.captions)
    return 'If this edit has speech, check how the story reads on mute.';
  if (workspace?.area === 'reel' && workspace.stillsNeeded && workspace.shots > 1)
    return 'Approve one character reference before making the remaining stills.';
  return '';
}
