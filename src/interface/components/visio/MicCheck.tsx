'use client';
import { useEffect, useRef, useState } from 'react';

/** Local meter only. No recording, playback capture, storage or network requests. */
export function MicCheck() {
  const [status, setStatus] = useState('');
  const [checking, setChecking] = useState(false);
  const release = useRef<() => void>(() => {});
  useEffect(() => () => release.current(), []);
  async function check() {
    let active = true,
      stream: MediaStream | undefined,
      ctx: AudioContext | undefined;
    let interval: ReturnType<typeof setInterval> | undefined;
    const timeout = setTimeout(
      () => finish('Microphone did not respond. Check site permissions.'),
      12000
    );
    const stop = (release.current = () => {
      active = false;
      clearTimeout(timeout);
      clearInterval(interval);
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close().catch(() => {});
    });
    function finish(message: string) {
      if (!active) return;
      stop();
      setChecking(false);
      setStatus(message);
    }
    setChecking(true);
    setStatus('Allow the microphone, then speak for three seconds.');
    try {
      ctx = new AudioContext();
      await ctx.resume();
      if (!active) return;
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const meter = ctx.createAnalyser();
      ctx.createMediaStreamSource(stream).connect(meter);
      const data = new Float32Array(meter.fftSize);
      let peak = 0,
        frames = 0,
        hot = 0;
      setStatus('Speak now. Checking input level…');
      interval = setInterval(() => {
        meter.getFloatTimeDomainData(data);
        const level = Math.sqrt(data.reduce((s, x) => s + x * x, 0) / data.length);
        peak = Math.max(peak, level);
        if (level > 0.5) hot++;
        if (++frames >= 30)
          finish(
            peak < 0.0001
              ? 'No signal. Check mute and the selected input.'
              : peak < 0.007
                ? 'Very quiet. Move closer or increase sensitivity.'
                : hot > 4
                  ? 'Very loud. Move back from the mic.'
                  : 'Microphone detected sound at a usable level.'
          );
      }, 100);
    } catch (e) {
      finish(
        e instanceof Error && e.name === 'NotAllowedError'
          ? 'Microphone permission denied. Check browser settings.'
          : 'Could not access the input. Check your microphone and other apps.'
      );
    }
  }
  return (
    <div className="my-2 text-xs">
      <button
        type="button"
        className="underline"
        onClick={() => {
          if (checking) {
            release.current();
            setChecking(false);
            setStatus('Check cancelled.');
          } else void check();
        }}
      >
        {checking ? 'Stop check' : 'Test microphone · local only'}
      </button>
      <p role="status">{status}</p>
    </div>
  );
}
