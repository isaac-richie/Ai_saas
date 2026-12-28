import { NextResponse } from 'next/server';
import { visioGate } from '@/core/services/visio/gate';
import { canUseSpeech, speak } from '@/core/services/speech/speak';
import { liveVoiceDeps, voiceToSpeak } from '@/core/services/speech/my-voices';
import { enforcePromptCompliance } from '@/core/utils/ai/prompt-compliance';
import { namesSomeone, VOICE_SAYS } from '@/core/services/speech/voice-design';
import { voiceTake, previewLine } from '@/core/services/speech/voice-studio';
import { readBoundedBody } from '@/core/utils/security/bounded-body';
import { createClient } from '@/infrastructure/supabase/server';
import { rememberedPronunciations } from '@/core/services/visio/memory-store';
import { sayAsRemembered } from '@/core/services/visio/memory';

export const maxDuration = 200;
export async function POST(request: Request) {
  const denied = await visioGate('narration', 15);
  if (denied) return denied;
  if (!canUseSpeech())
    return NextResponse.json({ error: 'Voice generation is unavailable.' }, { status: 503 });
  const parsed = voiceTake.safeParse(
    await readBoundedBody(request, 12000)
      .then(JSON.parse)
      .catch(() => null)
  );
  if (!parsed.success)
    return NextResponse.json({ error: 'Check the script, voice and speed.' }, { status: 400 });
  const { voice, speed, text, mode, direction } = parsed.data;
  if (direction && namesSomeone(direction))
    return NextResponse.json({ error: 'Describe how to say it, not who to sound like.' }, { status: 422 });
  if (direction && enforcePromptCompliance({ prompt: direction, outputType: 'video' }).blocked)
    return NextResponse.json({ error: 'We can’t use that direction. Try something like “whispering” or “excited”.' }, { status: 422 });
  try {
    const db = await createClient();
    const {
      data: { user },
    } = await db.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 });
    const chosen = await voiceToSpeak(liveVoiceDeps(), user.id, voice);
    if (!chosen) return NextResponse.json({ error: VOICE_SAYS.missing }, { status: 404 });
    const script = sayAsRemembered(text, await rememberedPronunciations(db, user.id));
    const audio = await speak({
      text: mode === 'preview' ? previewLine(script) : script,
      voice: chosen,
      speed,
      direction,
      style: 'narration',
    });
    return new NextResponse(audio, {
      headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, no-store' },
    });
  } catch {
    return NextResponse.json(
      { error: 'Could not make this take. Your previous audio is still available.' },
      { status: 502 }
    );
  }
}
