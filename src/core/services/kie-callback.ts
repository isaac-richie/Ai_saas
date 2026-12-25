import { headers } from "next/headers"

/** Kie can only reach the public site, so previews and local runs rely on the open page and the nightly sweep. */
export async function kieCallbackUrl(): Promise<string | undefined> {
  if (process.env.VERCEL_ENV !== "production") return undefined
  // The host the creator is on: the bare domain redirects, and a redirected callback would be lost.
  const host = (await headers()).get("host")
  return host ? `https://${host}/api/kie/callback` : undefined
}
