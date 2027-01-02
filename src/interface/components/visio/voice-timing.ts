import type { VoiceSample } from '@/core/services/health/voice';
// Monotonic timestamps stay in memory. Only elapsed durations and the stop reason
// survive navigation in this tab. Never include a prompt, transcript or recording.
export type StopReason =
  | 'Automatic'
  | 'Tapped'
  | 'Noise fallback'
  | 'Transcript fallback'
  | 'Time limit';
export type CaptureEnd = Pick<VoiceSample, 'rtc' | 'rtcIssue' | 'rtcOpen' | 'rtcFirst'> & {
  reason: StopReason;
  lastVoice: number | null;
  stopped: number;
  prepared: boolean;
  captions?: 'Live stream' | 'Recorder' | 'Fallback';
  firstWordsMs?: number;
  overlapMs?: number;
};
type Point = 'transcript' | 'sent' | 'response' | 'preparedForm' | 'playback';
export type VoiceTimes = CaptureEnd & Pick<VoiceSample, 'speaker'> & Partial<Record<Point, number>>;

export function timingRows(t: VoiceTimes) {
  const rows: [string, string][] = [['Recording ended', t.reason]];
  if (t.speaker) rows.push(['Reply voice', t.speaker]);
  if (t.captions) rows.push(['Captions', t.captions]);
  if (t.rtc) rows.push(['Caption connection', t.rtc]);
  if (t.rtcIssue) rows.push(['Caption issue', t.rtcIssue]);
  const elapsed = (label: string, start?: number | null, end?: number) => {
    if (start != null && end != null && end >= start)
      rows.push([label, Math.round(end - start) + ' ms']);
  };
  elapsed('Caption channel open', 0, t.rtcOpen);
  elapsed('First live caption', 0, t.rtcFirst);
  elapsed('First speech to first text', 0, t.firstWordsMs);
  elapsed('Interpretation head start', 0, t.overlapMs);
  elapsed('Detected pause', t.lastVoice, t.stopped);
  elapsed(
    t.prepared ? 'Transcript handoff (prepared)' : 'Transcript wait',
    t.stopped,
    t.transcript
  );
  elapsed('Stop to submission', t.stopped, t.sent);
  elapsed('Submission to reply or action', t.sent, t.response);
  elapsed('Last speech to reply or action', t.lastVoice, t.response);
  elapsed('Submission to confirmation ready', t.sent, t.preparedForm);
  elapsed('Confirmation ready to reply audio', t.preparedForm, t.playback);
  elapsed('Submission to reply audio', t.sent, t.playback);
  elapsed('Last speech to reply audio', t.lastVoice, t.playback);
  return rows;
}

export function sendVoiceSample(sample: VoiceSample) {
  void fetch('/api/visio/performance', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sample),
    keepalive: true,
  }).catch(() => {});
}

export function voiceTimer(userId?: string, report?: (sample: VoiceSample) => void) {
  const key = 'visio.timing.' + userId;
  let times: VoiceTimes | undefined;
  let finished = false;
  let reported = false;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const incomplete = () => publish('Incomplete');
  function publish(result: VoiceSample['result'], issue?: VoiceSample['issue']) {
    if (!report || !userId || reported) return;
    reported = true;
    clearTimeout(watchdog);
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', incomplete);
    const t = times;
    const delta = (a?: number | null, b?: number) =>
      a == null || b == null || b < a ? undefined : Math.min(600000, Math.round(b - a));
    try {
      report({
        result,
        issue,
        reason: t?.reason,
        speaker: t?.speaker,
        captions: t?.captions,
        rtc: t?.rtc,
        rtcIssue: t?.rtcIssue,
        rtcOpen: t?.rtcOpen,
        rtcFirst: t?.rtcFirst,
        pause: delta(t?.lastVoice, t?.stopped),
        firstText: delta(0, t?.firstWordsMs),
        transcript: delta(t?.stopped, t?.transcript),
        submit: delta(t?.stopped, t?.sent),
        action: delta(t?.sent, t?.response),
        form: delta(t?.sent, t?.preparedForm),
        audio: delta(t?.sent, t?.playback),
        played: delta(t?.playback, performance.now()),
      });
    } catch {
      /* Diagnostics must never interrupt a conversation. */
    }
  }
  let rows: ReturnType<typeof timingRows> = [];
  return {
    begin(end: CaptureEnd) {
      finished = false;
      times = { ...end };
    },
    fail(issue: NonNullable<VoiceSample['issue']>) {
      publish('Capture failed', issue);
    },
    review() {
      publish('Review');
    },
    muted() {
      if (times?.sent != null) publish('Muted');
    },
    answered() {
      if (!times || times.sent == null || reported || finished) return;
      finished = true;
      publish('Answered');
    },
    finish(reason: 'Completed' | 'Interrupted' | 'Stopped') {
      if (finished || times?.sent == null) return;
      if (times.playback == null) {
        publish('No audio');
        return;
      }
      publish(reason);
      finished = true;
      rows.push(
        ['Reply playback', reason],
        ['Audio played', Math.round(performance.now() - times.playback) + ' ms']
      );
      try {
        if (userId) sessionStorage.setItem(key, JSON.stringify(rows));
      } catch {
        /* private mode */
      }
    },
    mark(point: Point, provider?: string | null) {
      if (!times || finished || reported || times[point] != null) return;
      if (point === 'playback' && (provider === 'ElevenLabs' || provider === 'OpenAI'))
        times.speaker = provider;
      times[point] = performance.now();
      if (point === 'sent' && report && userId && !reported) {
        watchdog = setTimeout(incomplete, 90000);
        if (typeof window !== 'undefined')
          window.addEventListener('pagehide', incomplete, { once: true });
      }
      rows = timingRows(times);
      try {
        if (userId) sessionStorage.setItem(key, JSON.stringify(rows));
      } catch {
        /* private mode */
      }
    },
    read(): typeof rows {
      if (!rows.length && userId) {
        try {
          const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null');
          if (
            Array.isArray(saved) &&
            saved.every(
              (r) => Array.isArray(r) && r.length === 2 && r.every((v) => typeof v === 'string')
            )
          )
            return saved;
        } catch {
          /* storage unavailable */
        }
      }
      return rows;
    },
  };
}
