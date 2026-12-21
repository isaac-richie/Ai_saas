import { toStory, type StoryDraft } from './story';

/** Platform Seven, written the way the Director writes a story. The sample, and the test baseline. */
export const platformSevenDraft: StoryDraft = {
  title: 'Platform Seven',
  look: 'Fine ink lines, soft cel shading, rainy blue evening with warm lamplight.',
  cast: [
    {
      name: 'Maya',
      look: 'Adult courier, short black bob, green eyes, teal coat with two ivory buttons, small brass pin on her left.',
    },
  ],
  places: [
    {
      name: 'Café',
      look: 'Small corner café at night, rain on the window, one hanging lamp, round wooden table.',
    },
    {
      name: 'Station',
      look: 'Old railway platform in the rain, iron columns, a large clock and warm train lights.',
    },
  ],
  props: [{ name: 'Letter', look: 'Folded cream paper with a round red wax seal.' }],
  facts: [
    { name: 'the seal', about: 'Letter', kind: 'object', start: 'intact', permanent: true },
    {
      name: 'what Maya knows',
      about: 'Maya',
      kind: 'knowledge',
      start: 'nothing yet',
      permanent: true,
    },
  ],
  shots: [
    {
      seconds: 3,
      action: 'Maya lifts her cup and finds a sealed letter underneath.',
      camera: 'Medium shot, slow push in.',
      place: 'Café',
      cast: ['Maya'],
      props: ['Letter'],
      opens: [
        { fact: 'the seal', value: 'intact' },
        { fact: 'what Maya knows', value: 'nothing yet' },
      ],
      changes: [],
      words: '',
      line: null,
    },
    {
      seconds: 3,
      action: 'Her fingers snap the wax seal and unfold the page.',
      camera: 'Close-up on her hands, still.',
      place: 'Café',
      cast: ['Maya'],
      props: ['Letter'],
      opens: [
        { fact: 'the seal', value: 'intact' },
        { fact: 'what Maya knows', value: 'nothing yet' },
      ],
      changes: [{ fact: 'the seal', value: 'broken', how: 'She snaps it open.', needs: [] }],
      words: '',
      line: null,
    },
    {
      seconds: 3,
      action: 'The open page lies flat under the lamp.',
      camera: 'Overhead insert, still.',
      place: 'Café',
      cast: ['Maya'],
      props: ['Letter'],
      opens: [
        { fact: 'the seal', value: 'broken' },
        { fact: 'what Maya knows', value: 'nothing yet' },
      ],
      changes: [
        {
          fact: 'what Maya knows',
          value: 'the platform and the time',
          how: 'She reads the letter.',
          needs: [{ fact: 'the seal', value: 'broken' }],
        },
      ],
      words: 'PLATFORM SEVEN. MIDNIGHT.',
      line: null,
    },
    {
      seconds: 3,
      action: 'Maya looks up at the clock and catches her breath.',
      camera: 'Tight close-up on her eyes.',
      place: 'Café',
      cast: ['Maya'],
      props: ['Letter'],
      opens: [
        { fact: 'the seal', value: 'broken' },
        { fact: 'what Maya knows', value: 'the platform and the time' },
      ],
      changes: [],
      words: '',
      line: { speaker: 'Maya', text: 'I can still make it.' },
    },
    {
      seconds: 3,
      action: 'She sprints along the wet platform toward the waiting train.',
      camera: 'Wide shot, tracking beside her.',
      place: 'Station',
      cast: ['Maya'],
      props: ['Letter'],
      opens: [
        { fact: 'the seal', value: 'broken' },
        { fact: 'what Maya knows', value: 'the platform and the time' },
      ],
      changes: [],
      words: '',
      line: null,
    },
  ],
  notes: [],
};
export const sampleStory = () => toStory(platformSevenDraft).story;
