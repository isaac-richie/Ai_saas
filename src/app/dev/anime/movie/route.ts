import { open } from 'node:fs/promises';
import { join } from 'node:path';
export async function GET(request: Request) {
  if (process.env.NODE_ENV === 'production') return new Response(null, { status: 404 });
  const minute = new URL(request.url).searchParams.get('length') === '60';
  const filename = minute ? 'Platform-Seven-60s.mp4' : 'Platform-Seven-15s.mp4';
  const file = await open(join(process.cwd(), 'reports', 'anime', filename), 'r').catch(() => null);
  if (!file) return new Response(null, { status: 404 });
  try {
    const { size } = await file.stat();
    const range = request.headers.get('range');
    const match = range?.match(/^bytes=(\d+)-(\d*)$/);
    const start = Number(match?.[1] || 0),
      end = Math.min(size - 1, Number(match?.[2] || size - 1), match ? start + 2097151 : size - 1);
    if (range && (!match || start > end))
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    const bytes = new Uint8Array(end - start + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, start);
    if (bytesRead !== bytes.length) return new Response(null, { status: 503 });
    return new Response(bytes, {
      status: range ? 206 : 200,
      headers: {
        'Accept-Ranges': 'bytes',
        'Content-Type': 'video/mp4',
        'Content-Length': String(bytes.length),
        'Cache-Control': 'private, no-store',
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
      },
    });
  } finally {
    await file.close();
  }
}
