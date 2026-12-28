'use client';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import { VoiceStudio } from '@/interface/components/voice/VoiceStudio';
import { namesSomeone, sampleText, VOICE_SAYS, voiceCommand, type MyVoice } from '@/core/services/speech/voice-design';

/** A short tone as a WAV, so the players have something to play. */
function tone(hz: number) {
  const rate = 8000, count = rate * 2, view = new DataView(new ArrayBuffer(44 + count));
  const put = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  put(0, 'RIFF'); view.setUint32(4, 36 + count, true); put(8, 'WAVEfmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true); view.setUint32(28, rate, true);
  view.setUint16(32, 1, true); view.setUint16(34, 8, true); put(36, 'data'); view.setUint32(40, count, true);
  for (let i = 0; i < count; i++) view.setUint8(44 + i, 128 + 40 * Math.sin((2 * Math.PI * hz * i) / rate));
  return new Uint8Array(view.buffer);
}

/**
 * Voice Studio with a stand-in voice service: free, and nothing leaves the page.
 * ?off=1 creating is not switched on; ?full=1 no room to save; ?fail=1 making voices fails.
 */
function StandIn() {
  useState(() => {
    const w = window as unknown as { voiceStandIn?: boolean };
    if (w.voiceStandIn) return true;
    w.voiceStandIn = true;
    const flags = new URLSearchParams(location.search);
    const real = window.fetch.bind(window);
    let voices: MyVoice[] = [];
    let words = '';
    const json = (body: unknown, status = 200) => Response.json(body, { status });
    window.fetch = async (input, init) => {
      const path = String(input instanceof Request ? input.url : input);
      if (!path.startsWith('/api/voice-studio')) return real(input, init);
      await new Promise((r) => setTimeout(r, 400));
      if (!path.endsWith('/voices')) return new Response(tone(220), { headers: { 'Content-Type': 'audio/wav' } });
      if (!init?.method) return json({ voices, canCreate: !flags.has('off') });
      const parsed = voiceCommand.safeParse(JSON.parse(String(init.body)));
      if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
      const c = parsed.data;
      if (c.op === 'design') {
        if (namesSomeone(c.description)) return json({ error: VOICE_SAYS.person }, 422);
        if (flags.has('fail')) return json({ error: VOICE_SAYS.failed }, 502);
        words = c.description;
        return json({
          design: crypto.randomUUID(),
          text: sampleText(c.script),
          voices: [220, 330, 440].map((hz) => ({ id: crypto.randomUUID(), audio: btoa(String.fromCharCode(...tone(hz))), type: 'audio/wav', seconds: 2 })),
        });
      }
      if (c.op === 'save') {
        if (flags.has('full')) return json({ error: VOICE_SAYS.full }, 409);
        const made = { id: crypto.randomUUID(), name: c.name, description: words };
        voices = [made, ...voices];
        return json(made);
      }
      const found = voices.find((v) => v.id === c.id);
      if (!found) return json({ error: VOICE_SAYS.missing }, 404);
      voices = c.op === 'delete' ? voices.filter((v) => v !== found) : voices.map((v) => (v === found ? { ...v, name: c.name } : v));
      return json(c.op === 'delete' ? { id: c.id } : { ...found, name: c.name });
    };
    return true;
  });
  return <VoiceStudio />;
}

export const DevVoice = dynamic(() => Promise.resolve(StandIn), { ssr: false });
