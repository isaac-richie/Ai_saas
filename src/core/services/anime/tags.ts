/**
 * Characters named with @ in an idea. A tag is the character's own name without spaces, so there is
 * nothing extra to store. The Director reads plain names; tags never reach it.
 */
import type { SavedCharacter } from './characters';

const plain = (s: string) => s.normalize('NFKC').toLowerCase();
const bare = (name: string) => name.normalize('NFKC').replace(/[^\p{L}\p{N}_]+/gu, '');
/** Null for a name with no letters or numbers in it, which can't be typed as a tag. */
export const tagOf = (name: string) => (bare(name) ? '@' + bare(name) : null);

/** Swaps one tag for another wherever it was typed, so a rename never leaves an old tag behind. */
export function retag(idea: string, from: string, to: string) {
  const was = tagOf(from);
  const now = tagOf(to);
  if (!was || !now) return idea;
  return idea.replace(/(?<![\p{L}\p{N}_.])@[\p{L}\p{N}_]+/gu, (tag) =>
    plain(tag) === plain(was) ? now : tag
  );
}

export type TagRead = {
  /** The idea with every tag replaced by the character's name. */
  text: string;
  /** Everyone tagged, in order, without repeats. */
  used: SavedCharacter[];
  problem: string | null;
};

/**
 * `film` is who was chosen for this film, in order; `everyone` is the whole cast. "@Image2" and
 * "image 2" both mean the second chosen character. A tag may name anyone in the cast.
 */
export function readTags(
  idea: string,
  film: SavedCharacter[],
  everyone: SavedCharacter[]
): TagRead {
  const used: SavedCharacter[] = [];
  let problem: string | null = null;
  const use = (c: SavedCharacter) => {
    if (!used.some((u) => u.character === c.character)) used.push(c);
    return c.name;
  };
  const text = idea
    // An @ inside a word, as in an email address, is not a tag.
    .replace(/(?<![\p{L}\p{N}_.])@([\p{L}\p{N}_]+)/gu, (tag, word: string) => {
      const match = (list: SavedCharacter[]) =>
        list.filter((c) => plain(bare(c.name)) === plain(word));
      const chosen = match(film);
      const found = chosen.length ? chosen : match(everyone);
      if (found.length === 1) return use(found[0]);
      if (found.length > 1) {
        problem ??= `Two of your characters answer to ${tag}. Choose the one you mean below.`;
        return tag;
      }
      const n = /^image([1-9]\d?)$/i.exec(word);
      const numbered = n && film[Number(n[1]) - 1];
      if (numbered) return use(numbered);
      problem ??= `${tag} doesn’t match a character. Add them below, or change the tag.`;
      return tag;
    })
    .replace(/(?<![\p{L}\p{N}_@])image ([1-9]\d?)(?![\p{L}\p{N}_])/giu, (words, n: string) => {
      const c = film[Number(n) - 1];
      return c ? use(c) : words;
    });
  return { text, used, problem };
}

/** Chosen characters the idea never names, so the creator can be told before planning. */
export function unnamed(idea: string, film: SavedCharacter[], everyone: SavedCharacter[]) {
  const { text, used } = readTags(idea, film, everyone);
  return film.filter(
    (c) =>
      !used.some((u) => u.character === c.character) && !plain(text).includes(plain(c.name.trim()))
  );
}

export const FROM_PICTURE = 'Exactly as shown in their reference pictures';
/** Details are optional: the pictures already show who they are. */
export function lookFromPicture(details: string) {
  const typed = details.trim().replace(/[.\s]+$/, '');
  if (!typed) return FROM_PICTURE;
  return typed.length >= 10 ? typed : `${typed}. ${FROM_PICTURE}`;
}
/** "Character 1", or the next number nobody uses. */
export function nextName(taken: string[]) {
  const names = new Set(taken.map((n) => plain(bare(n))));
  for (let n = 1; ; n++) if (!names.has('character' + n)) return 'Character ' + n;
}
