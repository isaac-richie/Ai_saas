import { NextResponse } from "next/server"
import { createClient } from "@/infrastructure/supabase/server"
import { openPicture, privatePictureUrl } from "@/core/services/private-pictures"

/** Shows a creator one of their own private pictures. Everyone else gets "not found". */
export async function GET(_: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const missing = () => new NextResponse(null, { status: 404, headers: { "Cache-Control": "no-store" } })
  const url = privatePictureUrl((await params).path.join("/"))
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return missing()
  const link = await openPicture(db, user.id, url, 600)
  if (!link?.startsWith("https://")) return missing()
  // The browser may reuse the answer for less time than the link lives.
  return NextResponse.redirect(link, { status: 307, headers: { "Cache-Control": "private, max-age=300", "Referrer-Policy": "no-referrer" } })
}
