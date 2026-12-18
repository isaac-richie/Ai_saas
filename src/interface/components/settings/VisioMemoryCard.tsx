"use client"

import { useEffect, useState } from "react"
import { onMemoryChange } from "../visio/memory-events"
import { forgetCastMember, forgetPronunciation, getCreativeMemory, rememberPreference, rememberPronunciation, renameCastMember, type MemoryView } from "@/core/actions/creative-memory"
import { STUDIO_VOICES } from "@/core/config/voices"

const row = "flex items-start gap-3 border-t border-white/[0.07] py-3 first:border-t-0"
const link = "text-[12px] text-white/50 underline-offset-4 transition-colors hover:text-gold-100 hover:underline disabled:opacity-40"

/** What Visio remembers between tools: cast, how to say names, voice and captions. View, rename and remove. */
export function VisioMemoryCard() {
  const [memory, setMemory] = useState<MemoryView | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null)
  const [say, setSay] = useState({ word: "", as: "" })

  useEffect(() => {
    void getCreativeMemory().then((r) => { if (r.data) setMemory(r.data); else setProblem(r.error ?? "Couldn't read Visio's memory.") }, () => setProblem("Couldn't reach Visio's memory."))
    // Visio can change memory by voice while this page is open.
    return onMemoryChange((view) => { setMemory(view); setProblem(null) })
  }, [])

  async function act(run: () => Promise<{ data?: MemoryView; error?: string }>) {
    setBusy(true); setProblem(null)
    const r = await run().catch(() => ({ error: "Couldn't reach Visio's memory. Try again." }) as { data?: MemoryView; error?: string })
    setBusy(false)
    if (r.data) setMemory(r.data); else setProblem(r.error ?? "That didn't work.")
    return Boolean(r.data)
  }

  const voice = STUDIO_VOICES.find((v) => v.id === memory?.voice)?.label
  return (
    <div className="rounded-2xl border border-line bg-obsidian-900 p-5 text-sm text-white/70" data-testid="visio-memory">
      <p className="font-medium text-white/85">Visio&apos;s memory</p>
      <p className="mt-1 text-white/50">Things you asked Visio to keep. Say “remember this cast” on a reel, or “say Siobhan as shi-vawn”.</p>
      {problem && <p role="alert" className="mt-3 text-[13px] text-amber-200/90">{problem}</p>}
      {!memory ? (!problem && <p className="mt-4 text-white/40">Loading…</p>) : (
        <>
          <h3 className="mt-5 text-[11px] uppercase tracking-[0.16em] text-white/40">Cast</h3>
          {memory.cast.length === 0 ? <p className="mt-2 text-white/40">No one yet. Use Remember under a cast portrait in Reels.</p> : (
            <ul className="mt-1">
              {memory.cast.map((c) => (
                <li key={c.id} className={row}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={c.url} alt={`${c.name}'s portrait`} className="h-14 w-11 shrink-0 rounded-md object-cover" />
                  <div className="min-w-0 flex-1">
                    {renaming?.from === c.name ? (
                      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void act(() => renameCastMember(renaming)).then((ok) => { if (ok) setRenaming(null) }) }}>
                        <input autoFocus value={renaming.to} maxLength={24} onChange={(e) => setRenaming({ ...renaming, to: e.target.value })} aria-label={`New name for ${c.name}`} className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-white/5 px-2 text-white" />
                        <button type="submit" disabled={busy || !renaming.to.trim()} className={link}>Save</button>
                        <button type="button" onClick={() => setRenaming(null)} className={link}>Cancel</button>
                      </form>
                    ) : <p className="font-medium text-white">{c.name}</p>}
                    <p className="line-clamp-2 text-[12px] text-white/40">{c.look}</p>
                  </div>
                  {renaming?.from !== c.name && (
                    <div className="flex shrink-0 gap-3">
                      <button type="button" disabled={busy} onClick={() => setRenaming({ from: c.name, to: c.name })} className={link}>Rename</button>
                      <button type="button" disabled={busy} onClick={() => void act(() => forgetCastMember(c.name))} className={link}>Forget</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          <h3 className="mt-5 text-[11px] uppercase tracking-[0.16em] text-white/40">How to say names</h3>
          {memory.say.length > 0 && (
            <ul className="mt-1">
              {memory.say.map((p) => (
                <li key={p.word} className={row}>
                  <p className="min-w-0 flex-1"><span className="text-white">{p.word}</span> <span className="text-white/40">is said</span> “{p.as}”</p>
                  <button type="button" disabled={busy} onClick={() => void act(() => forgetPronunciation(p.word))} className={link}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void act(() => rememberPronunciation(say)).then((ok) => { if (ok) setSay({ word: "", as: "" }) }) }}>
            <input value={say.word} maxLength={30} onChange={(e) => setSay({ ...say, word: e.target.value })} placeholder="Siobhan" aria-label="Name" className="h-8 w-32 rounded-lg border border-line bg-white/5 px-2 text-white placeholder:text-white/25" />
            <span className="text-white/40">said as</span>
            <input value={say.as} maxLength={30} onChange={(e) => setSay({ ...say, as: e.target.value })} placeholder="shi-vawn" aria-label="How to say it" className="h-8 w-32 rounded-lg border border-line bg-white/5 px-2 text-white placeholder:text-white/25" />
            <button type="submit" disabled={busy || !say.word.trim() || !say.as.trim()} className={link}>Add</button>
          </form>

          <h3 className="mt-5 text-[11px] uppercase tracking-[0.16em] text-white/40">New reels start with</h3>
          <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-2">
            <p>Voice: <span className="text-white">{voice ?? "Stefanie (default)"}</span></p>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={memory.captions !== false} disabled={busy}
                onChange={(e) => { const captions = e.target.checked; setBusy(true); void rememberPreference({ captions }).then((r) => { setBusy(false); if (r.ok) setMemory({ ...memory, captions }); else setProblem(r.error ?? "Couldn't save that.") }, () => { setBusy(false); setProblem("Couldn't save that.") }) }}
                className="size-4 accent-[#d9c08a]" />
              Captions on
            </label>
          </div>
        </>
      )}
    </div>
  )
}
