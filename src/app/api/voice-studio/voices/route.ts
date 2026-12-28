import { NextResponse } from 'next/server';
import { visioGate } from '@/core/services/visio/gate';
import { liveVoiceDeps, myVoices, runVoiceCommand } from '@/core/services/speech/my-voices';
import { voiceCommand } from '@/core/services/speech/voice-design';
import { readBoundedBody } from '@/core/utils/security/bounded-body';
import { createClient } from '@/infrastructure/supabase/server';

export const maxDuration = 200;
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
async function owner() {
  const db = await createClient();
  const { data } = await db.auth.getUser();
  return data.user?.id;
}

export async function GET() {
  const denied = await visioGate('voices', 40);
  if (denied) return denied;
  const user = await owner();
  if (!user) return reply({ error: 'Please sign in again.' }, 401);
  try {
    return reply(await myVoices(liveVoiceDeps(), user));
  } catch {
    return reply({ error: 'We could not load your voices. Try again.' }, 502);
  }
}

export async function POST(request: Request) {
  const parsed = voiceCommand.safeParse(
    await readBoundedBody(request, 16000)
      .then(JSON.parse)
      .catch(() => null)
  );
  // Making voices costs money, so it is allowed less often than keeping or renaming them.
  const design = parsed.success && parsed.data.op === 'design';
  const denied = await visioGate(design ? 'design' : 'voices', design ? 4 : 40);
  if (denied) return denied;
  if (!parsed.success) return reply({ error: parsed.error.issues[0]?.message ?? 'Check your voice.' }, 400);
  const user = await owner();
  if (!user) return reply({ error: 'Please sign in again.' }, 401);
  const done = await runVoiceCommand(liveVoiceDeps(), user, parsed.data);
  return 'data' in done ? reply(done.data) : reply({ error: done.problem }, done.status);
}
