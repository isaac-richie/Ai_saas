import { createClient } from '@/infrastructure/supabase/client';
import { REFERENCE_BUCKET } from '@/core/validation/media-reference';
import { abandonQuickImage } from '@/core/actions/quick-image';
import { getCreativeMemory } from '@/core/actions/creative-memory';
import {
  addUploadedArt,
  changeCharacter,
  finishCharacterArt,
  listCharacters,
  startCharacterArt,
} from '@/core/actions/anime-characters';
import type { PictureView } from '@/core/services/anime/characters';
import { normalizeReferenceImage } from '@/interface/components/fast-video/normalize-image';

const TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** Everything My cast asks the server for, in one place so the screen can be tried without one. */
export const castApi = {
  list: listCharacters,
  change: changeCharacter,
  start: startCharacterArt,
  finish: finishCharacterArt,
  stop: abandonQuickImage,
  async remembered() {
    const got = await getCreativeMemory();
    return (got.data?.cast ?? []).map((c) => ({ name: c.name, look: c.look }));
  },
  async upload(input: { character: string; version: string; view: PictureView }, picked: File) {
    const file = await normalizeReferenceImage(picked);
    const ext = TYPES[file.type];
    if (!ext) return { error: 'Choose a PNG, JPEG or WebP picture.' };
    if (!file.size || file.size > 15 * 1024 * 1024)
      return { error: 'Choose a picture under 15 MB.' };
    const db = createClient();
    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user) return { error: 'Please sign in to upload.' };
    const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
    const { error } = await db.storage
      .from(REFERENCE_BUCKET)
      .upload(path, file, { contentType: file.type });
    if (error) return { error: 'The upload didn’t finish. Try again.' };
    return addUploadedArt({ ...input, path, mine: true });
  },
};
export type CastApi = typeof castApi;
