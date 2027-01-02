import { parseVoice, voiceSummary } from '@/core/services/health/voice';
import type { EventRow } from '@/core/services/health/metrics';
const ms = (n?: number) => (n == null ? '—' : n.toLocaleString('en-US') + ' ms');
export function VoicePanel({ rows }: { rows: EventRow[] }) {
  const samples = rows.flatMap((row) => {
    const v = parseVoice(row.operation);
    return v ? [{ ...v, at: row.observed_at.slice(11, 19) }] : [];
  });
  const stats = voiceSummary(samples);
  return (
    <section className="min-w-0 rounded-2xl border border-white/15 p-5">
      <h2 className="text-xl font-semibold">Visio voice performance</h2>
      <p className="mt-1 text-sm text-white/65">
        Target · 5 seconds of silence, then up to 2 seconds to the first reply audio. Quick
        acknowledgements are excluded.
      </p>
      {!samples.length ? (
        <p className="mt-4 text-sm">No voice reports in this window.</p>
      ) : (
        <>
          <dl className="my-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {Object.entries({
              'Automatic sends': stats.automatic,
              'Reply p95': ms(stats.p95),
              'Over 2 seconds': stats.slow + ' / ' + stats.replies,
              'Capture or audio failures': stats.failures,
            }).map(([key, value]) => (
              <div key={key}>
                <dt className="text-xs text-white/65">{key}</dt>
                <dd className="text-xl tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-sm text-white/70">
            {stats.interrupted} interrupted · {stats.offTarget} automatic pauses outside 4.9–5.5 s
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs whitespace-nowrap tabular-nums">
              <thead>
                <tr>
                  {[
                    'UTC',
                    'Stop',
                    'Pause',
                    'Transcript',
                    'To send',
                    'Action',
                    'Form ready',
                    'Reply audio',
                    'After pause',
                    'Playback',
                  ].map((h) => (
                    <th key={h} className="py-3 pr-4 text-white/65">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {samples.slice(0, 12).map((v, i) => {
                  const total =
                    v.audio == null || v.submit == null ? undefined : v.audio + v.submit;
                  return (
                    <tr key={i} className="border-t border-white/10">
                      <td className="py-3 pr-4">{v.at}</td>
                      <td className="pr-4">
                        {v.reason ?? '—'}
                        <div className="text-white/60">{v.captions}</div>
                        {v.rtc && <div className="text-white/70">
                          {v.rtc}
                          {v.rtcIssue && ` · ${v.rtcIssue}`}
                          {v.rtcOpen != null && ` · open ${ms(v.rtcOpen)}`}
                          {v.rtcFirst != null && ` · first text ${ms(v.rtcFirst)}`}
                        </div>}
                      </td>
                      {[v.pause, v.transcript, v.submit, v.action, v.form, v.audio].map((n, k) => (
                        <td className="pr-4" key={k}>
                          {ms(n)}
                        </td>
                      ))}
                      <td
                        className={total != null && total > 2000 ? 'pr-4 text-amber-300' : 'pr-4'}
                      >
                        {ms(total)}
                      </td>
                      <td>
                        {v.issue ?? v.result}
                        {v.speaker && <div className="text-white/70">{v.speaker}</div>}
                        {v.played != null ? ' · ' + ms(v.played) : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-white/60">
            Latest 12 browser reports by arrival time. Transcript and send start at recording stop.
            Action, form and reply audio start at submission. After pause includes the wait to send.
            Missing measurements are excluded from latency statistics.
          </p>
        </>
      )}
    </section>
  );
}
