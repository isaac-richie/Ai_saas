/**
 * Plain-text email through Resend's HTTP API. Off until an email provider is confirmed working:
 * needs INNER_CIRCLE_EMAILS_ENABLED=true as well as RESEND_API_KEY and INNER_CIRCLE_FROM_EMAIL.
 * Nothing on screen depends on an email arriving.
 */
export function hasEmailEnv(): boolean {
  return process.env.INNER_CIRCLE_EMAILS_ENABLED === "true" && Boolean(process.env.RESEND_API_KEY && process.env.INNER_CIRCLE_FROM_EMAIL)
}

export async function sendEmail(input: { to: string; subject: string; text: string; unsubscribeUrl?: string | null }): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.INNER_CIRCLE_FROM_EMAIL
  if (!apiKey || !from) throw new Error("Email is not configured (RESEND_API_KEY, INNER_CIRCLE_FROM_EMAIL).")
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: input.subject,
      text: input.text,
      // One-click unsubscribe (RFC 8058) for anyone on the mailing list.
      ...(input.unsubscribeUrl
        ? { headers: { "List-Unsubscribe": `<${input.unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } }
        : {}),
    }),
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error(`Resend responded ${response.status}`)
}
