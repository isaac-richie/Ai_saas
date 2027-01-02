/** Little-endian mono PCM, 24 kHz. Network chunks may divide a sample. */
export function pcmDecoder() {
  let odd: number | undefined;
  return (chunk: Uint8Array, end = false) => {
    const n = chunk.length + (odd == null ? 0 : 1);
    const result = new Float32Array(Math.floor(n / 2));
    let i = 0;
    for (let j = 0; j < result.length; j++) {
      const lo = odd ?? chunk[i++];
      odd = undefined;
      const value = lo | (chunk[i++] << 8);
      result[j] = ((value << 16) >> 16) / 32768;
    }
    if (i < chunk.length) odd = chunk[i];
    if (end && odd != null) throw Error('Truncated voice');
    return result;
  };
}

function requestAudio(text: string, voice: string, signal: AbortSignal) {
  return fetch('/api/visio/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'audio/pcm' },
      body: JSON.stringify({ text, voice }),
      signal,
    });
}

// A single turn owns the stream. Never play it until the actual form has
// produced the identical confirmation, including warnings and reference details.
export function prepareAudio(text: string, voice: string) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const result = requestAudio(text, voice, AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]))
    .catch(() => null);
  let claimed = false;
  return {
    cancel,
    take(actual: string, selected: string, signal: AbortSignal) {
      if (claimed || controller.signal.aborted) return null;
      if (text !== actual || voice !== selected || signal.aborted) {
        cancel();
        return null;
      }
      claimed = true;
      signal.addEventListener('abort', cancel, { once: true });
      return result;
    },
  };
}
export type PreparedAudio = ReturnType<typeof prepareAudio>;

export async function playStream(
  ctx: AudioContext,
  output: AudioNode,
  text: string,
  voice: string,
  signal: AbortSignal,
  started: (provider?: string | null) => void,
  prepared?: PreparedAudio,
  refuseRetry?: () => void
) {
  const sources = new Set<AudioBufferSourceNode>();
  let next = 0;
  const decode = pcmDecoder();
  let finish!: () => void;
  const drained = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let ended = false;
  const stop = () => {
    for (const node of sources) {
      try {
        node.stop();
        node.disconnect();
      } catch {}
    }
    sources.clear();
    finish();
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const response = await (prepared?.take(text, voice, signal) ?? requestAudio(text, voice, signal));
    if (signal.aborted) return false;
    if (response && response.status >= 400 && response.status < 500) {
      refuseRetry?.();
      return false;
    }
    if (
      !response?.ok ||
      !response.body ||
      !response.headers.get('content-type')?.startsWith('audio/pcm')
    )
      return false;
    const reader = response.body.getReader();
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      const floats = decode(value ?? new Uint8Array(), done);
      if (done) break;
      if (!floats.length || signal.aborted) continue;
      const buffer = ctx.createBuffer(1, floats.length, 24000);
      buffer.getChannelData(0).set(floats);
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(output);
      node.onended = () => {
        node.disconnect();
        sources.delete(node);
        if (ended && !sources.size) finish();
      };
      sources.add(node);
      const first = next === 0;
      next = Math.max(next, ctx.currentTime + 0.035);
      node.start(next);
      next += buffer.duration;
      if (first && ctx.state === 'running') started(response.headers.get('X-Visio-Voice'));
    }
    ended = true;
    if (sources.size) await drained;
    return !signal.aborted && next > 0;
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}
