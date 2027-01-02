import type { VoiceSample } from '@/core/services/health/voice';

// Only bounded categories leave the browser. Provider messages can contain user input.
function classifyIssue(error?: { code?: string; type?: string }): NonNullable<VoiceSample['rtcIssue']> {
  switch (error?.code) {
    case 'input_audio_buffer_commit_empty': return 'Empty audio';
    case 'invalid_event':
    case 'invalid_value':
    case 'invalid_json': return 'Invalid event';
    case 'invalid_session':
    case 'session_expired': return 'Invalid session';
    case 'unsupported_model':
    case 'model_not_found': return 'Model unavailable';
    case 'invalid_api_key':
    case 'permission_denied': return 'Access denied';
    case 'rate_limit_exceeded': return 'Rate limited';
    case 'insufficient_quota':
    case 'credit_balance_exhausted': return 'Quota';
    default: return error?.type === 'server_error' ? 'Provider error' : 'Unknown error';
  }
}

// The recorder owns the track and verifies the full request, including anything
// said before negotiation. Caption commits never end the user's turn.
export function liveCaptions(stream: MediaStream, display: (text: string) => void) {
  const controller = new AbortController();
  const started = performance.now();
  let peer: RTCPeerConnection | undefined;
  let channel: RTCDataChannel | undefined;
  let state: VoiceSample['rtc'] = 'Setup';
  let issue: VoiceSample['rtcIssue'];
  let serverTurns = false;
  let outstanding = false;
  let opened: number | undefined, first: number | undefined;
  let text = '';
  let dirty = false, pending = false;
  let empty = false;
  let sender: RTCRtpSender | undefined;
  let checking = false;
  let packets = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const segments = new Map<string, string>();
  const complete = new Set<string>();
  const committed = new Set<string>();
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
  async function flush() {
    if (serverTurns || outstanding || !pending || controller.signal.aborted || channel?.readyState !== 'open') return;
    const wait = opened == null ? 0 : opened + 300 - elapsed();
    if (wait > 0) {
      clearTimeout(timer);
      timer = setTimeout(flush, wait);
      return;
    }
    // A connected data channel does not imply that microphone RTP has arrived.
    // Avoid committing a pre-connection pause or the same packets twice.
    if (checking) return;
    if (sender?.getStats) {
      checking = true;
      let sent: number | undefined;
      try {
        const stats = await sender.getStats();
        stats.forEach(row => {
          if (row.type === 'outbound-rtp' && row.kind === 'audio') sent = row.packetsSent;
        });
      } catch { /* Stats are optional on older browsers. */ }
      finally { checking = false; }
      if (controller.signal.aborted || !pending || serverTurns || channel.readyState !== 'open') return;
      if (sent != null && sent < packets + 6) {
        clearTimeout(timer);
        timer = setTimeout(flush, 200);
        return;
      }
      if (sent != null) packets = sent;
    }
    try {
      channel.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
      outstanding = true;
      pending = dirty = false;
      state = 'Committed';
    } catch { fail('Channel failed'); }
  }

  void (async () => {
    const track = stream.getAudioTracks()[0];
    if (!track || typeof RTCPeerConnection === 'undefined') return fail('Unsupported');
    const pc = (peer = new RTCPeerConnection());
    sender = pc.addTransceiver(track, { direction: 'sendonly', streams: [stream] })?.sender;
    const events = channel = pc.createDataChannel('oai-events');
    // Some transports deliver the JSON as binary frames. Receive ArrayBuffers
    // so decoding stays synchronous and events cannot overtake each other.
    events.binaryType = 'arraybuffer';
    const decoder = new TextDecoder();
    events.onopen = () => {
      if (controller.signal.aborted) return;
      opened = elapsed();
      state = 'Open';
      flush();
    };
    events.onmessage = ({ data }) => {
      if (controller.signal.aborted) return;
      try {
        const event = JSON.parse(typeof data === 'string' ? data : decoder.decode(data));
        if (event.type === 'session.created' || event.type === 'session.updated' ||
            event.type === 'transcription_session.created' || event.type === 'transcription_session.updated') {
          serverTurns = !!(event.session?.audio?.input?.turn_detection ?? event.session?.turn_detection);
          return;
        }
        if (event.type === 'error') {
          issue = classifyIssue(event.error);
          const committing = outstanding;
          outstanding = false;
          // Empty commits can race a speech restart or a server-side commit.
          // A recoverable event must never close the entire transcription stream.
          if (issue === 'Empty audio') {
            // Let the recorder supply this turn. Retry only after fresh speech.
            empty = true;
            state = 'Open';
            if (pending && dirty) void flush();
            return;
          }
          if (issue === 'Invalid event' && committing) {
            serverTurns = true;
            return;
          }
          state = 'Session error';
          if (issue === 'Unknown error' || issue === 'Invalid event' || issue === 'Provider error') return;
          return close();
        }
        if (event.type === 'conversation.item.input_audio_transcription.failed') {
          issue = classifyIssue(event.error);
          state = 'Transcription error';
          outstanding = false;
          return;
        }
        const id = event.item_id ?? 'current';
        if (event.type === 'input_audio_buffer.committed') {
          outstanding = false;
          empty = false;
          committed.add(id);
          if (!segments.has(id)) segments.set(id, '');
          flush();
          return;
        }
        if (complete.has(id)) return;
        if (event.type === 'conversation.item.input_audio_transcription.completed' && typeof event.transcript === 'string') {
          segments.set(id, event.transcript);
          complete.add(id);
          state = 'Final';
        } else if (event.type === 'conversation.item.input_audio_transcription.delta' && typeof event.delta === 'string') {
          segments.set(id, (segments.get(id) ?? '') + event.delta);
          if (!outstanding && !committed.has(id)) dirty = true;
          state = 'Streaming';
        } else return;
        const next = [...segments.values()].join(' ').trim().slice(-1500);
        if (!next || next === text) return;
        empty = false;
        first ??= elapsed();
        text = next;
        display(text);
      } catch {
        // A malformed frame does not prevent subsequent well-formed events.
        issue = 'Unreadable event';
      }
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
    showing: () => !empty && !!text && !controller.signal.aborted,
    diagnostics: () => ({ rtc: state, rtcIssue: issue, rtcOpen: opened, rtcFirst: first }),
  };
}
