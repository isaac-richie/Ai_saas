import { notFound } from 'next/navigation';
import sharp from 'sharp';
import { frame } from '../../../../scripts/anime-scene.mjs';
import AnimeWorkspace from './AnimeWorkspace';
export const metadata = { title: 'Anime Studio · Platform Seven' };
export default async function Page() {
  if (process.env.NODE_ENV === 'production') notFound();
  const stills = await Promise.all(
    [34, 112, 182, 258, 320].map(
      async (i) =>
        'data:image/webp;base64,' +
        (await sharp(frame(i)).webp({ quality: 90 }).toBuffer()).toString('base64')
    )
  );
  return <AnimeWorkspace stills={stills} />;
}
