import { NextResponse } from "next/server"
import { listProductions } from "@/core/actions/production"

export const dynamic = "force-dynamic"

/** The creator's saved films. A plain request, because a page's server actions wait for one another. */
export async function GET() {
  const result = await listProductions().catch(() => ({ error: "Could not load saved productions. Please retry." }))
  return NextResponse.json(result, { status: "error" in result ? 503 : 200, headers: { "Cache-Control": "private, no-store" } })
}
