// Only live captions use WebRTC. MediaRecorder starts immediately, including
// the first syllables before negotiation, and verifies the complete turn.
export function liveCaptions(stream: MediaStream, display: (text: string) => void) {
  const controller = new AbortController();
  let peer: RTCPeerConnection | undefined;
  let text = '';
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
    const events = pc.createDataChannel('oai-events');
    events.onmessage = ({ data }) => {
      if (controller.signal.aborted) return;
      try {
        const event = JSON.parse(data);
        if (
          event.type === 'error' ||
          event.type === 'conversation.item.input_audio_transcription.failed'
        )
          return close();
        if (
          event.type !== 'conversation.item.input_audio_transcription.delta' ||
          typeof event.delta !== 'string'
        )
          return;
        text = (text + event.delta).slice(-1500);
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
  return { close, showing: () => !!text.trim() && !controller.signal.aborted };
}
