"use client"

import { useEffect, useState } from "react"
import { CorrectionBox, type CorrectionClip } from "@/interface/components/fast-video/CorrectionBox"

/** Uploads stay in this tab (blob URLs) so the whole flow runs without signing in. */
export function CorrectionPreview() {
  const [note, setNote] = useState("")
  const [sent, setSent] = useState<{ imageUrls: string[]; clips: CorrectionClip[] } | null>(null)
  useEffect(() => {
    const real = window.fetch
    window.fetch = async (input, init) => {
      if (String(input) === "/api/upload" && init?.body instanceof FormData) {
        const file = init.body.get("file") as Blob
        return new Response(JSON.stringify({ url: URL.createObjectURL(file) }), { status: 200 })
      }
      return real(input, init)
    }
    return () => { window.fetch = real }
  }, [])
  return (
    <main className="mx-auto max-w-2xl p-6 text-white">
      <CorrectionBox note={note} onNote={setNote} references={[]} onSubmit={setSent} />
      {sent ? (
        <section id="sent" className="mt-4 space-y-3 rounded-xl border border-white/10 p-3 text-xs">
          <p>Images: {sent.imageUrls.length}</p>
          {sent.clips.map((clip, index) => (
            <div key={index}>
              <p>@clip{index + 1} {clip.name}, {clip.durationSec}s, frames at {clip.frames.map((frame) => frame.atSec).join(", ")}</p>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <div className="mt-1 flex gap-1">{clip.frames.map((frame) => <img key={frame.url} src={frame.url} alt={`${frame.atSec}s`} className="h-16 rounded" />)}</div>
            </div>
          ))}
        </section>
      ) : null}
    </main>
  )
}
