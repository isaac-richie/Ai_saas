import { NextResponse } from "next/server"

export const dynamic = "force-dynamic"

/** Which build is live. Open tabs compare it with their own to learn that a newer one is out. */
export function GET() {
  return NextResponse.json({ build: process.env.NEXT_PUBLIC_BUILD_ID ?? "" }, { headers: { "Cache-Control": "no-store" } })
}
