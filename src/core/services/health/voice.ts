import { z } from 'zod';
const ms = z.number().int().min(0).max(600000).optional();
export const voiceSchema = z
  .strictObject({
    reason: z
      .enum(['Automatic', 'Tapped', 'Noise fallback', 'Transcript fallback', 'Time limit'])
      .optional(),
    speaker: z.enum(['ElevenLabs', 'OpenAI']).optional(),
    captions: z.enum(['Live stream', 'Recorder', 'Fallback']).optional(),
    rtc: z.enum([
      'Unsupported', 'Setup', 'Signalling', 'Connecting', 'Open', 'Committed', 'Streaming', 'Final',
      'Offer rejected', 'Signalling failed', 'Connection failed', 'Channel failed', 'Session error', 'Transcription error',
    ]).optional(),
    rtcIssue: z.enum([
      'Empty audio', 'Invalid event', 'Invalid session', 'Model unavailable', 'Access denied',
      'Rate limited', 'Quota', 'Provider error', 'Unreadable event', 'Unknown error',
    ]).optional(),
    rtcOpen: ms,
    rtcFirst: ms,
    result: z.enum([
      'Answered',
      'Completed',
      'Interrupted',
      'Stopped',
      'No audio',
      'Muted',
      'Incomplete',
      'Review',
      'Capture failed',
    ]),
    issue: z
      .enum([
        'unavailable',
        'blocked',
        'silent',
        'busy',
        'quota',
        'device',
        'inUse',
        'session',
        'access',
        'limit',
        'offline',
        'format',
        'quiet',
      ])
      .optional(),
    pause: ms,
    firstText: ms,
    transcript: ms,
    submit: ms,
    action: ms,
    form: ms,
    audio: ms,
    played: ms,
  })
  .refine((v) => (v.result === 'Capture failed' ? !!v.issue : !!v.reason && !v.issue))
  .refine((v) => !v.speaker || v.audio !== undefined)
  .refine((v) => v.audio === undefined || v.submit !== undefined)
  .refine(
    (v) => !['Completed', 'Interrupted', 'Stopped'].includes(v.result) || v.audio !== undefined
  )
  .refine((v) => v.result !== 'Completed' || v.played !== undefined);
export type VoiceSample = z.infer<typeof voiceSchema>;
export function voiceSummary(samples: VoiceSample[]) {
  const replies = samples
    .flatMap((v) => (v.audio == null || v.submit == null ? [] : [v.submit + v.audio]))
    .sort((a, b) => a - b);
  const automatic = samples.filter((v) => v.reason === 'Automatic' && v.submit != null);
  return {
    automatic: automatic.length,
    offTarget: automatic.filter((v) => v.pause != null && (v.pause < 4900 || v.pause > 5500))
      .length,
    slow: replies.filter((v) => v > 2000).length,
    replies: replies.length,
    p95: replies[Math.ceil(replies.length * 0.95) - 1],
    failures: samples.filter((v) => v.issue || v.result === 'No audio' || v.result === 'Incomplete').length,
    interrupted: samples.filter((v) => v.result === 'Interrupted').length,
  };
}
export function parseVoice(value: string) {
  try {
    return voiceSchema.safeParse(JSON.parse(value)).data;
  } catch {
    return undefined;
  }
}
