/**
 * Music Video's own look at a Kie task. Only the task's state decides whether it is finished, and only its
 * result is read for files. Failing to reach Kie is "unknown", never a failure.
 */
const API = "https://api.kie.ai/api/v1/jobs"

export type KieTask =
  | { state: "running" | "missing" | "unknown" }
  | { state: "failed"; error: string }
  | { state: "done"; urls: string[] }

const object = (v: unknown): Record<string, unknown> => {
  if (typeof v === "string") { try { return object(JSON.parse(v)) } catch { return {} } }
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}
function links(value: unknown, found: string[] = []): string[] {
  if (typeof value === "string") { if (/^https:\/\//i.test(value)) found.push(value) }
  else if (value && typeof value === "object") for (const v of Object.values(value)) links(v, found)
  return found
}

export function readKieTask(reply: unknown): KieTask {
  const r = object(reply), data = object(r.data)
  const message = String(r.msg ?? r.message ?? "")
  if (r.code !== undefined && Number(r.code) !== 200 && Number(r.code) !== 0) {
    return { state: /null|not found|not exist|does not/i.test(message) || Number(r.code) === 422 ? "missing" : "unknown" }
  }
  const state = String(data.state ?? "").toLowerCase()
  if (["fail", "failed", "error"].includes(state)) return { state: "failed", error: String(data.failMsg || "It didn't come through.") }
  if (state !== "success") return { state: state ? "running" : "missing" }
  const result = object(data.resultJson)
  const urls = links(result.resultUrls ?? result)
  return urls.length ? { state: "done", urls } : { state: "failed", error: "It finished without a file." }
}

/** The singing on its own. Never the backing track: lips moving to drums is worse than no result. */
export function vocalsUrl(urls: string[]): string | null {
  const name = (u: string) => decodeURIComponent(new URL(u).pathname.split("/").pop() ?? "")
  return urls.find((u) => /vocal/i.test(name(u)) && !/instrument|backing|no[-_ ]?vocal|accompan/i.test(name(u))) ?? null
}

export function kieTasks(apiKey: string, fetcher: typeof fetch = fetch) {
  const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }
  return {
    async check(taskId: string): Promise<KieTask> {
      try {
        const res = await fetcher(`${API}/recordInfo?taskId=${encodeURIComponent(taskId)}`, { headers, signal: AbortSignal.timeout(15_000) })
        if (!res.ok) return { state: "unknown" }
        return readKieTask(await res.json())
      } catch { return { state: "unknown" } }
    },
    /** Splits a song into singing and backing track. */
    async separate(audioUrl: string, callbackUrl?: string): Promise<{ task: string } | { error: string }> {
      try {
        const res = await fetcher(`${API}/createTask`, {
          method: "POST", headers, signal: AbortSignal.timeout(30_000),
          body: JSON.stringify({ model: "ai-music-api/separate-vocals", input: { audio_url: audioUrl, type: "separate_vocal" }, ...(callbackUrl ? { callBackUrl: callbackUrl } : {}) }),
        })
        const body = object(await res.json().catch(() => null)), data = object(body.data)
        const task = data.taskId ?? data.task_id
        return typeof task === "string" && task ? { task } : { error: String(body.msg || `HTTP ${res.status}`) }
      } catch (e) { return { error: e instanceof Error ? e.message : "No answer" } }
    },
  }
}
