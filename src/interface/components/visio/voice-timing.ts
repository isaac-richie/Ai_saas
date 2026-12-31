// Monotonic timestamps stay in memory. Only elapsed durations and the stop reason
// survive navigation in this tab. Never include a prompt, transcript or recording.
export type StopReason = "Automatic" | "Tapped" | "Noise fallback" | "Transcript fallback" | "Time limit"
export type CaptureEnd = { reason: StopReason; lastVoice: number | null; stopped: number; prepared: boolean; firstWordsMs?: number; overlapMs?: number }
type Point = "transcript" | "sent" | "response" | "playback"
export type VoiceTimes = CaptureEnd & Partial<Record<Point, number>>

export function timingRows(t: VoiceTimes) {
  const rows: [string, string][] = [["Recording ended", t.reason]]
  const elapsed = (label: string, start?: number | null, end?: number) => {
    if (start != null && end != null && end >= start) rows.push([label, Math.round(end - start) + " ms"])
  }
  elapsed("First speech to first text", 0, t.firstWordsMs)
  elapsed("Interpretation head start", 0, t.overlapMs)
  elapsed("Detected pause", t.lastVoice, t.stopped)
  elapsed(t.prepared ? "Transcript handoff (prepared)" : "Transcript wait", t.stopped, t.transcript)
  elapsed("Stop to submission", t.stopped, t.sent)
  elapsed("Submission to reply or action", t.sent, t.response)
  elapsed("Last speech to reply or action", t.lastVoice, t.response)
  elapsed("Submission to reply audio", t.sent, t.playback)
  elapsed("Last speech to reply audio", t.lastVoice, t.playback)
  return rows
}

export function voiceTimer(userId?: string) {
  const key = "visio.timing." + userId
  let times: VoiceTimes | undefined
  let finished = false
  let rows: ReturnType<typeof timingRows> = []
  return {
    begin(end: CaptureEnd) { finished = false; times = { ...end } },
    finish(reason: "Completed" | "Interrupted" | "Stopped") {
      if (finished || times?.playback == null) return
      finished = true
      rows.push(["Reply playback", reason], ["Audio played", Math.round(performance.now() - times.playback) + " ms"])
      try { if (userId) sessionStorage.setItem(key, JSON.stringify(rows)) } catch { /* private mode */ }
    },
    mark(point: Point) {
      if (!times || times[point] != null) return
      times[point] = performance.now()
      rows = timingRows(times)
      try { if (userId) sessionStorage.setItem(key, JSON.stringify(rows)) } catch { /* private mode */ }
    },
    read(): typeof rows {
      if (!rows.length && userId) {
        try {
          const saved = JSON.parse(sessionStorage.getItem(key) ?? "null")
          if (Array.isArray(saved) && saved.every(r => Array.isArray(r) && r.length === 2 && r.every(v => typeof v === "string"))) return saved
        } catch { /* storage unavailable */ }
      }
      return rows
    },
  }
}
