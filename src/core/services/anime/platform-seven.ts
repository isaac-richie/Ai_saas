import type { AnimePlan, AnimePolicy } from './preflight';

const message = 'PLATFORM SEVEN. MIDNIGHT.';
const actor = { role: 'courier', version: 'maya-v1' };
const outfit = { role: 'coat', version: 'teal-v1' };
const sealed = { role: 'letter', version: 'sealed-v1' };
const open = { role: 'letter', version: 'open-v1' };
const cafe = { role: 'location', version: 'cafe-v1' };
const station = { role: 'location', version: 'platform-v1' };
const closedState = [
  { key: 'seal', value: 'intact' },
  { key: 'knowledge', value: 'unknown' },
];
const unfolded = [{ key: 'seal', value: 'broken' }, closedState[1]];
const informed = [unfolded[0], { key: 'knowledge', value: 'informed' }];
const beats: AnimePolicy['bible']['beats'] = [
  { shot: 'cup', required: [actor, outfit, sealed, cafe] },
  { shot: 'unfold', required: [outfit, sealed, cafe], event: 'break-seal' },
  { shot: 'insert', required: [open, cafe], event: 'read-letter' },
  { shot: 'reaction', required: [actor, outfit, open, cafe] },
  { shot: 'run', required: [actor, outfit, open, station], event: 'leave' },
];
export const pilotPolicy: AnimePolicy = {
  cap: 50,
  models: [{ id: 'simulation', durations: [5], rate: 2, endFrame: true, maxReferences: 8 }],
  bible: {
    initial: closedState,
    ending: informed,
    laws: [
      { event: 'break-seal', requires: closedState, sets: [unfolded[0]] },
      {
        event: 'read-letter',
        requires: unfolded,
        sets: [informed[1]],
        reveal: { text: message, minFrames: 48 },
      },
      { event: 'leave', requires: informed, sets: [] },
    ],
    assets: [
      ...[actor, outfit, sealed, open, cafe, station, { role: 'coat', version: 'red-v1' }].map(
        (a) => ({ ...a, approved: true })
      ),
      ...beats.map((b) => ({
        role: 'first_' + b.shot,
        version: b.shot + '-start',
        approved: true,
      })),
      { role: 'last_unfold', version: 'unfold-end', approved: true },
    ],
    beats,
  },
};
const actions = [
  'Lift the cup',
  'Break the seal',
  'Read the message',
  'Look toward the clock',
  'Run to platform seven',
];
const states = [closedState, closedState, unfolded, informed, informed, informed];
export function platformSeven(): AnimePlan {
  return {
    seconds: 15,
    shots: beats.map((b, i) => ({
      id: b.shot,
      description: actions[i],
      start: i * 72,
      end: (i + 1) * 72,
      references: b.required.map((r) => ({ ...r })),
      before: states[i].map((f) => ({ ...f })),
      after: states[i + 1].map((f) => ({ ...f })),
      event: b.event,
      overlay: i === 2 ? { start: 144, end: 216, text: message } : undefined,
      video: {
        model: 'simulation',
        seconds: 5,
        first: b.shot + '-start',
        last: i === 1 ? 'unfold-end' : undefined,
        references: [],
      },
    })),
  };
}

export const pilotDesigns = [
  {
    version: 'maya-v1',
    description: 'Adult courier. Short black bob, green eyes, brass pin on her anatomical left.',
  },
  { version: 'teal-v1', description: 'Teal coat with two ivory buttons.' },
  { version: 'sealed-v1', description: 'Folded cream paper with an intact red seal.' },
  {
    version: 'open-v1',
    description: 'Unfolded cream paper, broken red seal. PLATFORM SEVEN. MIDNIGHT.',
  },
];
