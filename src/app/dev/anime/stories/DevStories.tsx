'use client';
import dynamic from 'next/dynamic';
import { sampleStory } from '@/core/services/anime/sample-story';
import { castSaved, savedCharacters, type Character } from '@/core/services/anime/characters';
import type { StoryApi } from './StoryStudio';

/** Stand-in for the server (/dev/anime/stories?fake=1): the cast lives in this tab. A picture with "fail" in its name fails. */
let cast: Character[] = [];
const id = () => crypto.randomUUID();
const wait = () => new Promise((r) => setTimeout(r, 150));
const listed = () => ({ characters: structuredClone(cast) });
const api = {
  cast: async () => listed(),
  change: async (c: Record<string, unknown> & { op: string }) => {
    await wait();
    const who = cast.find((x) => x.id === c.character);
    const text = c.text as { name: string; look: string; style: string };
    if (c.op === 'create')
      cast = [
        {
          id: id(),
          archived: false,
          role: String(c.role ?? ''),
          voice: null,
          versions: [
            {
              ...text,
              id: id(),
              number: 1,
              approved: false,
              face: null,
              body: null,
              faceStyle: null,
              bodyStyle: null,
            },
          ],
        },
        ...cast,
      ];
    if (c.op === 'role') who!.role = String(c.role);
    if (c.op === 'voice') who!.voice = c.voice as string | null;
    if (c.op === 'rename') {
      const last = who!.versions.at(-1)!;
      if (String(c.name).toLowerCase() === 'taken') return { error: 'That name is already used. Please choose another.' };
      who!.versions.push({ ...last, id: id(), number: last.number + 1, name: String(c.name) });
    }
    if (c.op === 'delete') cast = cast.filter((x) => x !== who);
    if (c.op === 'approve' && who) {
      if (!who.versions[0].body) return { error: 'Add a face and a full-body picture first.' };
      who.versions[0].approved = true;
    }
    return listed();
  },
  upload: async (p: { character: string; view: 'face' | 'body' | 'extra' }, file: File) => {
    await wait();
    if (file.name.includes('fail')) return { error: 'The upload didn’t finish. Try again.' };
    const v = cast.find((x) => x.id === p.character)!.versions[0];
    v[p.view] = URL.createObjectURL(file);
    return listed();
  },
  plan: async (input: { idea: string; saved: string[] }) => {
    await wait();
    if (input.idea.startsWith('[offline]')) return { error: 'Planning unavailable. Your draft is unchanged.' };
    const who = savedCharacters(cast).filter((c) => input.saved.includes(c.version));
    let story = sampleStory();
    // Enough roles for everyone chosen.
    while (story.cast.length < who.length)
      story.cast.push({ id: 'c_extra' + story.cast.length, name: 'Extra ' + story.cast.length, look: 'Someone else in the story.' });
    for (const [i, c] of who.entries()) {
      const next = story.cast[i] && castSaved(story, story.cast[i].id, c);
      if (next && typeof next !== 'string') story = next;
    }
    return { story: { ...story, notes: ['Idea received: ' + input.idea.slice(0, 180)] } };
  },
} as unknown as StoryApi;

const StoryStudio = dynamic(() => import('./StoryStudio'), { ssr: false });
export default function DevStories() {
  return <StoryStudio savedJobs={false} api={api} />;
}
