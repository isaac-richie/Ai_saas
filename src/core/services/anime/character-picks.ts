/**
 * Tap-to-build characters. A pick is only a short phrase inside the written look, so the words stay
 * the single source of truth: nothing extra is stored, and typed details are never lost.
 */
export type Pick = { name: string; text: string; swatch?: string };
export type PickGroup = { id: string; name: string; picks: Pick[] };
export type PickTab = { id: string; name: string; groups: PickGroup[] };

const words = (suffix: string, names: string[]): Pick[] =>
  names.map((name) => ({ name, text: `${name.toLowerCase()}${suffix}` }));
const colours = (wrap: (colour: string) => string, list: [string, string][]): Pick[] =>
  list.map(([name, swatch]) => ({ name, swatch, text: wrap(name.toLowerCase()) }));

export const PICK_TABS: PickTab[] = [
  {
    id: 'person',
    name: 'Person',
    groups: [
      {
        id: 'age',
        name: 'Age',
        picks: words('', ['Child', 'Teenager', 'Young adult', 'Adult', 'Older adult']),
      },
      { id: 'gender', name: 'Gender', picks: words('', ['Female', 'Male', 'Androgynous']) },
      {
        id: 'build',
        name: 'Build',
        picks: words(' build', ['Slim', 'Average', 'Athletic', 'Muscular', 'Stocky', 'Heavy']),
      },
    ],
  },
  {
    id: 'face',
    name: 'Face',
    groups: [
      {
        id: 'face',
        name: 'Face shape',
        picks: words(' face', ['Oval', 'Round', 'Heart-shaped', 'Square', 'Angular']),
      },
      {
        id: 'skin',
        name: 'Skin tone',
        picks: colours(
          (c) => `${c} skin`,
          [
            ['Deep brown', '#4a2c20'],
            ['Dark brown', '#6b4230'],
            ['Brown', '#8f5d42'],
            ['Tan', '#bd8a63'],
            ['Light', '#e3b792'],
            ['Pale', '#f4d9c4'],
          ]
        ),
      },
      {
        id: 'eyes',
        name: 'Eye shape',
        picks: words(' eyes', ['Round', 'Almond', 'Narrow', 'Upturned', 'Droopy']),
      },
      {
        id: 'iris',
        name: 'Eye colour',
        picks: colours(
          (c) => `${c} eyes`,
          [
            ['Dark brown', '#4b2e1f'],
            ['Amber', '#d28a26'],
            ['Green', '#4f9a5b'],
            ['Blue', '#4a86cf'],
            ['Grey', '#8d99a3'],
            ['Violet', '#8a5cc7'],
            ['Red', '#c43c3c'],
          ]
        ),
      },
    ],
  },
  {
    id: 'hair',
    name: 'Hair',
    groups: [
      {
        id: 'length',
        name: 'Length',
        picks: words(' hair', [
          'Shaved',
          'Short',
          'Chin-length',
          'Shoulder-length',
          'Waist-length',
        ]),
      },
      {
        id: 'cut',
        name: 'Style',
        picks: [
          ...words(' hair', ['Straight', 'Spiky', 'Messy', 'Curly', 'Braided']),
          { name: 'Afro', text: 'afro' },
          { name: 'Locs', text: 'locs' },
          { name: 'Ponytail', text: 'tied in a ponytail' },
        ],
      },
      {
        id: 'colour',
        name: 'Colour',
        picks: colours(
          (c) => `${c} hair`,
          [
            ['Black', '#17171c'],
            ['Brown', '#5b3a28'],
            ['Auburn', '#8d3b23'],
            ['Blond', '#e4c06a'],
            ['Silver', '#c9ced6'],
            ['Red', '#c8322f'],
            ['Pink', '#ec8fb0'],
            ['Blue', '#3f69c4'],
            ['Teal', '#2f9c98'],
            ['Purple', '#7a4bb0'],
          ]
        ),
      },
    ],
  },
  {
    id: 'outfit',
    name: 'Outfit',
    groups: [
      {
        id: 'clothes',
        name: 'Clothes',
        picks: words('', [
          'Hooded jacket',
          'Long coat',
          'School uniform',
          'Work overalls',
          'Smart suit',
          'Kimono',
          'Martial arts uniform',
          'Light armour',
          'Pilot suit',
        ]),
      },
      {
        id: 'main',
        name: 'Main colour',
        picks: colours(
          (c) => `outfit mostly ${c}`,
          [
            ['Black', '#1b1b20'],
            ['White', '#efece4'],
            ['Crimson', '#a32638'],
            ['Orange', '#dd7a2c'],
            ['Gold', '#cfa647'],
            ['Olive', '#6f7440'],
            ['Teal', '#2b8c8a'],
            ['Navy', '#263a68'],
            ['Violet', '#6d4aa3'],
          ]
        ),
      },
      {
        id: 'detail',
        name: 'One thing people remember',
        picks: [
          { name: 'Scar', text: 'small scar on one cheek' },
          { name: 'Glasses', text: 'round glasses' },
          { name: 'Freckles', text: 'freckles' },
          { name: 'Red scarf', text: 'long red scarf' },
          { name: 'Earring', text: 'single silver earring' },
          { name: 'Headphones', text: 'headphones round the neck' },
          { name: 'Bandaged hand', text: 'one bandaged hand' },
        ],
      },
    ],
  },
];
const GROUPS = PICK_TABS.flatMap((t) => t.groups);
export const MAX_LOOK = 300;

const tidy = (part: string) => part.trim().replace(/\.$/, '').toLowerCase();
const parts = (look: string) =>
  look
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
const inGroup = (group: PickGroup, part: string) => group.picks.find((p) => p.text === tidy(part));

/** Which pick in this group the words already contain. */
export function picked(look: string, group: PickGroup): Pick | null {
  for (const part of parts(look)) {
    const found = inGroup(group, part);
    if (found) return found;
  }
  return null;
}

/** Swaps one group's phrase, keeps everything the creator typed. Null when it would not fit. */
export function withPick(look: string, group: PickGroup, pick: Pick | null): string | null {
  const chosen = GROUPS.flatMap((g) => {
    const p = g.id === group.id ? pick : picked(look, g);
    return p ? [p.text] : [];
  });
  const typed = parts(look).filter((part) => !GROUPS.some((g) => inGroup(g, part)));
  const next = [...chosen, ...typed].join(', ');
  return next.length <= MAX_LOOK ? next : null;
}

/** Hair styles that don't go with a length. People can still choose them; a surprise won't. */
const CLASH: Record<string, string[]> = {
  afro: ['shoulder-length hair', 'waist-length hair'],
  'spiky hair': ['shoulder-length hair', 'waist-length hair'],
  'braided hair': ['short hair'],
  'tied in a ponytail': ['short hair', 'chin-length hair'],
};

/** A whole new person around whatever the creator typed. Always an adult, so it suits any story. */
export function surprise(look: string, random: () => number = Math.random): string {
  let next = look;
  for (const group of GROUPS) {
    const soFar = parts(next).map(tidy);
    const from = group.picks.filter((p) =>
      // A shaved head has no style to wear.
      group.id === 'age'
        ? p.text.includes('adult')
        : p.text !== 'shaved hair' && !CLASH[p.text]?.some((l) => soFar.includes(l))
    );
    next = withPick(next, group, from[Math.floor(random() * from.length)]) ?? next;
  }
  return next;
}
