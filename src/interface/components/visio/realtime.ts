// Only live captions use WebRTC. MediaRecorder starts immediately, including
// the first syllables before negotiation, and verifies the complete turn.
export function liveCaptions(stream: MediaStream, display: (text: string) => void) {
  const controller = new AbortController();
  let peer: RTCPeerConnection | undefined;
  let text = '';
  let channel: RTCDataChannel | undefined;
  let dirty = false;
  const segments = new Map<string, string>();
  const complete = new Set<string>();
  const close = () => {
    if (controller.signal.aborted) return;
    controller.abort();
    peer?.close();
  };
  void (async () => {
    const track = stream.getAudioTracks()[0];
    if (!track) return;
    const pc = (peer = new RTCPeerConnection());
    pc.addTransceiver(track, { direction: 'sendonly', streams: [stream] });
    const events = channel = pc.createDataChannel('oai-events');
    events.onmessage = ({ data }) => {
      if (controller.signal.aborted) return;
      try {
        const event = JSON.parse(data);
        if (
          event.type === 'error' ||
          event.type === 'conversation.item.input_audio_transcription.failed'
        )
          return close();
        const id = event.item_id ?? 'current';
        if (complete.has(id)) return;
        if (event.type === 'conversation.item.input_audio_transcription.completed' && typeof event.transcript === 'string') {
          segments.set(id, event.transcript);
          complete.add(id);
        } else if (event.type === 'conversation.item.input_audio_transcription.delta' && typeof event.delta === 'string') {
          segments.set(id, (segments.get(id) ?? '') + event.delta);
          dirty = true;
        } else return;
        text = [...segments.values()].join(' ').trim().slice(-1500);
        if (text.trim()) display(text.trim());
      } catch {
        close();
      }
    };
    events.onclose = close;
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') close();
    };
    const offer = await pc.createOffer();
    controller.signal.throwIfAborted();
    await pc.setLocalDescription(offer);
    const result = await fetch('/api/visio/realtime', {
      method: 'POST',
      headers: { 'Content-Type': 'application/sdp' },
      body: offer.sdp,
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]),
    });
    if (!result.ok) return close();
    const sdp = await result.text();
    controller.signal.throwIfAborted();
    await pc.setRemoteDescription({ type: 'answer', sdp });
  })().catch(close);
  // Commit only the caption buffer. The local recorder stays open across pauses.
  const commit = () => {
    if (controller.signal.aborted || channel?.readyState !== 'open' || !dirty) return;
    try {
      channel.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
      dirty = false;
    } catch { close(); }
  };
  return { close, commit, activity: () => {
    if (channel?.readyState === 'open') dirty = true;
  }, showing: () => !!text.trim() && !controller.signal.aborted };
}
