/** A refusal from a speech service. `status` 429 means busy or out of credit, as the callers expect. */
export class SpeechServiceError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export async function elevenLabs(path: string, key: string, init: { method?: "POST" | "DELETE"; body?: BodyInit; json?: boolean; timeoutMs: number; signal?: AbortSignal }, fetcher: typeof fetch = fetch): Promise<Response> {
  const response = await fetcher(`https://api.elevenlabs.io/v1/${path}`, {
    method: init.method ?? "POST",
    headers: { "xi-api-key": key, ...(init.json ? { "Content-Type": "application/json" } : {}) },
    body: init.body,
    signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(init.timeoutMs)]) : AbortSignal.timeout(init.timeoutMs),
  })
  if (response.ok) return response
  const detail = (await response.text().catch(() => "")).slice(0, 300)
  // Out of credit is 402, or 401 with "quota_exceeded" in the older error format.
  const spent = response.status === 402 || /quota_exceeded|insufficient_credits/.test(detail)
  throw new SpeechServiceError(`ElevenLabs answered ${response.status}: ${detail}`, spent ? 429 : response.status)
}
