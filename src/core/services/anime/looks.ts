/**
 * Our own drawing styles. A story or character stores a look's `text`, so saved work reads the same
 * even if this list changes later. The details are added only when something is planned or drawn.
 * Never name a studio, artist or series here.
 */
const legacy = [
  {
    id: 'ink-rain',
    name: 'Ink & Rain',
    hint: 'Moody night drama',
    text: 'Ink & Rain: brushed black ink lines, deep blue shadows, wet streets, one warm lamp.',
    line: 'brushed black ink outlines that swell and taper, a few dry-brush strokes in the hair',
    shading: 'two flat tones with large solid shadow shapes',
    colour: 'deep navy and slate with a single amber light source',
    background: 'simplified night settings, visible rain, long reflections on wet ground',
    motion: 'slow, held poses and drifting rain; the camera barely moves',
  },
  {
    id: 'sunday-sky',
    name: 'Sunday Sky',
    hint: 'Soft, warm everyday life',
    text: 'Sunday Sky: thin coloured pencil lines, pale washes, open skies, gentle morning light.',
    line: 'thin brown pencil outlines, slightly uneven, never black',
    shading: 'one soft pale shadow tone, no hard edges',
    colour: 'cream, sky blue, leaf green and faded coral',
    background: 'roomy hand-painted skies, laundry, grass and small houses with light detail',
    motion: 'gentle and unhurried: wind in cloth and hair, slow pans',
  },
  {
    id: 'neon-static',
    name: 'Neon Static',
    hint: 'City science fiction',
    text: 'Neon Static: crisp thin lines, near-black city, cyan and magenta edge light, scan lines.',
    line: 'crisp, even, hair-thin outlines with sharp corners',
    shading: 'hard-edged shadows with bright coloured rim light on one side',
    colour: 'near-black violet with cyan and hot magenta accents',
    background:
      'dense vertical city shapes, glowing signs without readable words, faint scan lines',
    motion: 'quick snaps between poses, brief flickers, fast tracking shots',
  },
  {
    id: 'paper-festival',
    name: 'Paper Festival',
    hint: 'Bright folk-tale comedy',
    text: 'Paper Festival: cut-paper shapes, no outlines, bold red, gold and teal, patterned cloth.',
    line: 'no outlines; every form is a clean cut-paper shape with a thin paper edge',
    shading: 'flat layers with small offset shadows, as if stacked by hand',
    colour: 'vermilion, marigold, teal and warm white',
    background: 'layered paper hills, lanterns and simple repeating patterns',
    motion: 'bouncy and playful, moving in small steps like paper puppets',
  },
  {
    id: 'iron-bloom',
    name: 'Iron Bloom',
    hint: 'Bold action',
    text: 'Iron Bloom: thick angular lines, heavy blacks, rust and bone colours, burst of petals.',
    line: 'thick angular outlines with heavy solid blacks and visible hatching',
    shading: 'high-contrast hatching and hard shadow blocks',
    colour: 'rust red, bone, charcoal and one flash of pink',
    background: 'low-detail industrial shapes broken by speed lines and drifting petals',
    motion: 'strong poses, sudden bursts and impact frames with low camera angles',
  },
] as const;
export const LOOKS = [
  {
    id: 'shonen',
    name: 'Shōnen Action',
    hint: 'Impact & speed',
    text: 'Shōnen Action: sharp ink, sculpted cel shadows, explosive poses and clear combat choreography.',
    line: 'tapered brush contours, strong brows and sculpted hair locks',
    shading: 'hard two-step cel shadows and a thin reflected light on the shadow side',
    colour: 'cold steel blue against warm vermilion accents',
    background: 'deep painted perspective, atmospheric layers and surface detail near the ground',
    motion:
      'plant the feet, anticipate, accelerate into a clear key pose, then follow through. On contact only, a brief impact accent and displaced debris. Never obscure the silhouette',
  },
  {
    id: 'seinen',
    name: 'Seinen Drama',
    hint: 'Grounded tension',
    text: 'Seinen Drama: mature proportions, restrained expressions and deep shadows with precise highlights.',
    line: 'fine dry ink, realistic facial planes and subtle age lines',
    shading: 'broad dark planes, small highlights in the eyes and restrained reflected light',
    colour: 'muted slate and amber practical lights',
    background: 'painted architecture with worn surfaces and believable light falloff',
    motion: 'hold the gaze, shift weight naturally, then a slow deliberate push in',
  },
  {
    id: 'shojo',
    name: 'Shōjo Romance',
    hint: 'Intimate emotion',
    text: 'Shōjo Romance: delicate profiles, luminous eyes, fine hair strands and soft backlight.',
    line: 'hairline ink contours, precise lashes and layered flowing hair',
    shading: 'light peach cel shadows with luminous edge bloom',
    colour: 'blush, lilac and rose gold with pearl highlights',
    background: 'watercolour washes with soft depth and glowing out-of-focus lights',
    motion: 'tiny changes of expression, gentle parallax and hair following the breeze',
  },
  {
    id: 'dark-fantasy',
    name: 'Dark Fantasy',
    hint: 'Gothic suspense',
    text: 'Dark Fantasy: etched silhouettes, moonlit metal, deep blacks and ominous scale.',
    line: 'needle-fine ink around fabric folds and intricate material seams',
    shading: 'deep grouped shadows and narrow silver edge highlights',
    colour: 'charcoal, moon silver and a single crimson accent',
    background: 'layered gothic silhouettes and pale mist against distant towers where appropriate',
    motion: 'slow gathering tension, deliberate turns and heavy fabric settling after each gesture',
  },
  {
    id: 'cyberpunk',
    name: 'Cyberpunk',
    hint: 'Neon circuitry',
    text: 'Cyberpunk: precise technical linework, hard rim light and saturated reflections.',
    line: 'clean angular contours and fine mechanical details',
    shading: 'dark cel blocks separated by contrasting luminous rim lights',
    colour: 'blue violet nights with electric cyan and magenta',
    background: 'painted urban depth, haze and coloured reflections with no readable signage',
    motion: 'lateral tracking, foreground occlusion and controlled streaks of reflected light',
  },
  {
    id: 'slice',
    name: 'Slice of Life',
    hint: 'Everyday warmth',
    text: 'Slice of Life: natural expressions, clear summer light and richly painted everyday settings.',
    line: 'fine warm contours and understated facial features',
    shading: 'simple soft-edged cel shadows with bounced skylight',
    colour: 'sky blue, sunlit greens and warm ivory',
    background:
      'observed everyday details with airy painted depth, soft foliage and cloud layers outdoors',
    motion: 'subtle blinking, breathing and cloth movement with a patient observational camera',
  },
  {
    id: 'isekai',
    name: 'Isekai',
    hint: 'Otherworldly wonder',
    text: 'Isekai: intricate costume detail, radiant colour and expansive fantasy vistas.',
    line: 'smooth precise outlines with delicate ornamental detail',
    shading: 'three-tone cel light with restrained golden glints',
    colour: 'emerald, antique gold and clear turquoise',
    background:
      'expansive painted environments with deep aerial perspective and distant silhouettes',
    motion: 'a measured reveal, layered depth and a subtle secondary flutter after the main action',
  },
  {
    id: 'retro',
    name: 'Retro 90s',
    hint: 'Analog cel film',
    text: 'Retro 90s: hand-inked cels, bold silhouettes, painted highlights and subtle film texture.',
    line: 'varied dark ink widths, angular hair clumps and expressive angular eyes',
    shading: 'distinct cel shadow shapes, graphic shine bands and slight optical softness',
    colour: 'warm reds, deep indigo, cream and subtle analog grain',
    background: 'detailed gouache backgrounds with painted light pools and slight film halation',
    motion: 'held key poses with economical in-betweens, short pans and crisp silhouette changes',
  },
] as const;
export type Look = (typeof LOOKS)[number] | (typeof legacy)[number];
export type LookId = Look['id'];

const plain = (s: string) => s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
/** Which of our looks this text is, or null when the creator wrote their own. */
export function lookOf(text: string): Look | null {
  return [...LOOKS, ...legacy].find((l) => plain(l.text) === plain(text)) ?? null;
}
/** Two texts draw alike unless they are different looks. Small edits to someone's own words don't count. */
export function sameLook(a: string, b: string) {
  return lookOf(a)?.id === lookOf(b)?.id;
}
export const lookName = (text: string) => lookOf(text)?.name ?? 'your own style';

/** The full direction for a picture. */
export function drawingStyle(text: string) {
  const l = lookOf(text);
  return l ? `Lines: ${l.line}. Shading: ${l.shading}. Colours: ${l.colour}.` : text.trim();
}
/** What the Director needs to write shots that suit the look. */
export function lookBrief(text: string) {
  const l = lookOf(text);
  return l ? { style: l.text, background: l.background, motion: l.motion } : text.trim() || null;
}
