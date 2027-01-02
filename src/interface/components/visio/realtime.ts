import type { VoiceSample } from '@/core/services/health/voice';

// The recorder owns the track and verifies the full request, including anything
// said before negotiation. Caption commits never end the user's turn.
export function liveCaptions(stream: MediaStream, display: (text: string) => void) {
  const controller = new AbortController();
  const started = performance.now();
  let peer: RTCPeerConnection | undefined;
  let channel: RTCDataChannel | undefined;
  let state: VoiceSample['rtc'] = 'Setup';
  let opened: number | undefined, first: number | undefined;
  let text = '';
  let dirty = false, pending = false, retried = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const segments = new Map<string, string>();
  const complete = new Set<string>();
  const elapsed = () => Math.round(performance.now() - started);
  const close = () => {
    if (controller.signal.aborted) return;
    clearTimeout(timer);
    controller.abort();
    peer?.close();
  };
  const fail = (reason: VoiceSample['rtc']) => {
    if (controller.signal.aborted) return;
    state = reason;
    close();
  };

  // Speech and even a pause can precede the data channel. Keep the request
  // queued until it opens and has had time to receive audio packets.
  function flush() {
    if (!pending || controller.signal.aborted || channel?.readyState !== 'open') return;
    const wait = opened == null ? 0 : opened + 300 - elapsed();
    if (wait > 0) {
      clearTimeout(timer);
      timer = setTimeout(flush, wait);
      return;
    }
    try {
      channel.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
      pending = dirty = false;
      state = 'Committed';
    } catch { fail('Channel failed'); }
  }

  void (async () => {
    const track = stream.getAudioTracks()[0];
    if (!track || typeof RTCPeerConnection === 'undefined') return fail('Unsupported');
    const pc = (peer = new RTCPeerConnection());
    pc.addTransceiver(track, { direction: 'sendonly', streams: [stream] });
    const events = channel = pc.createDataChannel('oai-events');
    events.onopen = () => {
      if (controller.signal.aborted) return;
      opened = elapsed();
      state = 'Open';
      flush();
    };
    events.onmessage = ({ data }) => {
      if (controller.signal.aborted) return;
      try {
        const event = JSON.parse(data);
        if (event.type === 'error') {
          if (event.error?.code === 'input_audio_buffer_commit_empty' && !retried && !dirty) {
            retried = pending = true;
            timer = setTimeout(flush, 350);
            return;
          }
          return fail('Session error');
        }
        if (event.type === 'conversation.item.input_audio_transcription.failed')
          return fail('Transcription error');
        const id = event.item_id ?? 'current';
        if (event.type === 'input_audio_buffer.committed') {
          if (!segments.has(id)) segments.set(id, '');
          return;
        }
        if (complete.has(id)) return;
        if (event.type === 'conversation.item.input_audio_transcription.completed' && typeof event.transcript === 'string') {
          segments.set(id, event.transcript);
          complete.add(id);
          state = 'Final';
        } else if (event.type === 'conversation.item.input_audio_transcription.delta' && typeof event.delta === 'string') {
          segments.set(id, (segments.get(id) ?? '') + event.delta);
          if (state !== 'Committed') dirty = true;
          state = 'Streaming';
        } else return;
        const next = [...segments.values()].join(' ').trim().slice(-1500);
        if (!next || next === text) return;
        first ??= elapsed();
        text = next;
        display(text);
      } catch { fail('Session error'); }
    };
    events.onerror = events.onclose = () => fail('Channel failed');
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') fail('Connection failed');
    };
    const offer = await pc.createOffer();
    controller.signal.throwIfAborted();
    await pc.setLocalDescription(offer);
    state = 'Signalling';
    const result = await fetch('/api/visio/realtime', {
      method: 'POST',
      headers: { 'Content-Type': 'application/sdp' },
      body: pc.localDescription?.sdp ?? offer.sdp,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]),
    });
    if (!result.ok) return fail('Offer rejected');
    const sdp = await result.text();
    controller.signal.throwIfAborted();
    state = 'Connecting';
    await pc.setRemoteDescription({ type: 'answer', sdp });
  })().catch(() => fail(state === 'Signalling' ? 'Signalling failed' : 'Connection failed'));
  return {
    close,
    commit() {
      if (!dirty || controller.signal.aborted) return;
      pending = true;
      flush();
    },
    activity() {
      // Never send a queued commit for a pause the speaker has ended.
      if (pending) clearTimeout(timer);
      pending = false;
      dirty = true;
    },
    showing: () => !!text && !controller.signal.aborted,
    diagnostics: () => ({ rtc: state, rtcOpen: opened, rtcFirst: first }),
  };
}
