"use server"

import { randomUUID } from "crypto"
import { z } from "zod"
import { createClient } from "@/infrastructure/supabase/server"
import { REFERENCE_BUCKET } from "@/core/validation/media-reference"
import { openPicture, pictureLink } from "@/core/services/private-pictures"
import { fetchPublicBytes } from "@/core/utils/security/safe-fetch"
import { checkRateLimit } from "@/core/utils/security/rate-limit"
import { STUDIO_VOICE_IDS } from "@/core/config/voices"
import { readBrand, type Brand, castKey, imageKind, MAX_LOOK, SAY_WORD, withMember, withoutMember, withPronunciation, withoutPronunciation, type CreativeMemory, type Pronunciation } from "@/core/services/visio/memory"
import { loadMemory, saveMemory } from "@/core/services/visio/memory-store"

/** A remembered cast member as the studios see it: the portrait as a link valid for a week. */
export type MemoryCast = { id: string; name: string; look: string; url: string }
export type MemoryView = { cast: MemoryCast[]; voice: string | null; captions: boolean | null; say: Pronunciation[] }

const MAX_PORTRAIT_BYTES = 12 * 1024 * 1024
const WEEK = 7 * 24 * 3600

async function signedIn() {
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  return { db, user }
}
type Db = Awaited<ReturnType<typeof createClient>>
const load = loadMemory
const save = saveMemory

async function view(db: Db, memory: CreativeMemory): Promise<MemoryView> {
  const rest = { voice: memory.voice, captions: memory.captions, say: memory.say }
  if (!memory.cast.length) return { cast: [], ...rest }
  const { data } = await db.storage.from(REFERENCE_BUCKET).createSignedUrls(memory.cast.map((c) => c.path), WEEK)
  const urls = new Map((data ?? []).map((d) => [d.path, d.signedUrl]))
  return {
    cast: memory.cast.flatMap((c) => { const url = urls.get(c.path); return url ? [{ id: c.id, name: c.name, look: c.look, url }] : [] }),
    ...rest,
  }
}

export async function getCreativeMemory(): Promise<{ data?: MemoryView; error?: string }> {
  const { db, user } = await signedIn()
  if (!user) return { error: "Please sign in again." }
  const got = await load(db, user.id)
  if ("error" in got) return { error: got.error }
  return { data: await view(db, got.memory) }
}

const rememberSchema = z.object({
  name: z.string().trim().min(1).max(24),
  look: z.string().trim().min(3).max(MAX_LOOK),
  portraitUrl: pictureLink,
})

/** Keeps one cast member: a copy of their portrait goes into the creator's private library. */
export async function rememberCastMember(input: unknown): Promise<{ data?: MemoryView; error?: string }> {
  const parsed = rememberSchema.safeParse(input)
  if (!parsed.success) return { error: "That cast member couldn't be remembered." }
  const { db, user } = await signedIn()
  if (!user) return { error: "Please sign in again." }
  if (!checkRateLimit(`visio-memory:${user.id}`, { max: 20, windowMs: 60_000 }).allowed) return { error: "Please wait a moment, then try again." }
  const got = await load(db, user.id)
  if ("error" in got) return { error: got.error }

  let bytes: Buffer
  try {
    const portrait = await openPicture(db, user.id, parsed.data.portraitUrl)
    if (!portrait) throw new Error("gone")
    bytes = await fetchPublicBytes(portrait, MAX_PORTRAIT_BYTES, AbortSignal.timeout(20_000))
  } catch { return { error: "The portrait couldn't be copied. Wait until it shows, then try again." } }
  const kind = imageKind(bytes)
  if (!kind) return { error: "That portrait isn't an image I can keep." }
  const path = `${user.id}/${randomUUID()}.${kind}`
  const up = await db.storage.from(REFERENCE_BUCKET).upload(path, bytes, { contentType: kind === "jpg" ? "image/jpeg" : `image/${kind}`, upsert: false })
  if (up.error) return { error: "The portrait couldn't be saved. Try again." }

  const { memory, dropped } = withMember(got.memory, { id: randomUUID(), name: parsed.data.name, look: parsed.data.look, path, savedAt: new Date().toISOString() })
  const failed = await save(db, user.id, memory)
  if (failed) { await db.storage.from(REFERENCE_BUCKET).remove([path]); return { error: failed } }
  if (dropped.length) await db.storage.from(REFERENCE_BUCKET).remove(dropped)
  return { data: await view(db, memory) }
}

export async function forgetCastMember(name: unknown): Promise<{ data?: MemoryView; error?: string }> {
  if (typeof name !== "string" || !name.trim() || name.length > 24) return { error: "Which cast member should I forget?" }
  const { db, user } = await signedIn()
  if (!user) return { error: "Please sign in again." }
  const got = await load(db, user.id)
  if ("error" in got) return { error: got.error }
  if (!got.memory.cast.some((c) => castKey(c.name) === castKey(name))) return { error: `I don't remember anyone called ${name.trim()}.` }
  const { memory, dropped } = withoutMember(got.memory, name)
  const failed = await save(db, user.id, memory)
  if (failed) return { error: failed }
  if (dropped.length) await db.storage.from(REFERENCE_BUCKET).remove(dropped)
  return { data: await view(db, memory) }
}

/** The narration voice and caption setting the creator last picked, so new reels start with them. */
export async function rememberPreference(input: unknown): Promise<{ ok?: true; error?: string }> {
  const o = input && typeof input === "object" ? (input as { voice?: unknown; captions?: unknown }) : {}
  const voice = o.voice === undefined ? undefined : typeof o.voice === "string" && (STUDIO_VOICE_IDS as readonly string[]).includes(o.voice) ? o.voice : null
  const captions = o.captions === undefined ? undefined : typeof o.captions === "boolean" ? o.captions : null
  if (voice === null || captions === null || (voice === undefined && captions === undefined)) return { error: "Unknown setting." }
  const { db, user } = await signedIn()
  if (!user) return { error: "Please sign in again." }
  const got = await load(db, user.id)
  if ("error" in got) return { error: got.error }
  const next: CreativeMemory = { ...got.memory, ...(voice !== undefined ? { voice } : {}), ...(captions !== undefined ? { captions } : {}) }
  if (next.voice === got.memory.voice && next.captions === got.memory.captions) return { ok: true }
  const failed = await save(db, user.id, next)
  return failed ? { error: failed } : { ok: true }
}

/** "Say Siobhan as shi-vawn": used in voiceovers and when Visio talks; captions keep the real spelling. */
export async function rememberPronunciation(input: unknown): Promise<{ data?: MemoryView; error?: string }> {
  const o = input && typeof input === "object" ? (input as { word?: unknown; as?: unknown }) : {}
  const word = typeof o.word === "string" ? o.word.trim() : "", as = typeof o.as === "string" ? o.as.trim() : ""
  if (!SAY_WORD.test(word) || !SAY_WORD.test(as)) return { error: "Give me one name and one way to say it, like “say Siobhan as shi-vawn”." }
  if (word.toLowerCase() === as.toLowerCase()) return { error: `That's how I already say ${word}.` }
  const { db, user } = await signedIn()
  if (!user) return { error: "Please sign in again." }
  const got = await load(db, user.id)
  if ("error" in got) return { error: got.error }
  const memory = withPronunciation(got.memory, { word, as })
  const failed = await save(db, user.id, memory)
  return failed ? { error: failed } : { data: await view(db, memory) }
}

export async function forgetPronunciation(word: unknown): Promise<{ data?: MemoryView; error?: string }> {
  if (typeof word !== "string" || !SAY_WORD.test(word.trim())) return { error: "Which name should I stop saying differently?" }
  const { db, user } = await signedIn()
  if (!user) return { error: "Please sign in again." }
  const got = await load(db, user.id)
  if ("error" in got) return { error: got.error }
  if (!got.memory.say.some((p) => p.word.toLowerCase() === word.trim().toLowerCase())) return { error: `I don't have a special way to say ${word.trim()}.` }
  const memory = withoutPronunciation(got.memory, word.trim())
  const failed = await save(db, user.id, memory)
  return failed ? { error: failed } : { data: await view(db, memory) }
}

/** Gives a remembered cast member a new name; the portrait and look stay. */
export async function renameCastMember(input: unknown): Promise<{ data?: MemoryView; error?: string }> {
  const o = input && typeof input === "object" ? (input as { from?: unknown; to?: unknown }) : {}
  const from = typeof o.from === "string" ? o.from.trim() : "", to = typeof o.to === "string" ? o.to.trim() : ""
  if (!from || !/^[\p{L}][\p{L}'’ -]{0,23}$/u.test(to)) return { error: "Use a short name: letters, up to 24 characters." }
  const { db, user } = await signedIn()
  if (!user) return { error: "Please sign in again." }
  const got = await load(db, user.id)
  if ("error" in got) return { error: got.error }
  const member = got.memory.cast.find((c) => castKey(c.name) === castKey(from))
  if (!member) return { error: `I don't remember anyone called ${from}.` }
  if (castKey(from) !== castKey(to) && got.memory.cast.some((c) => castKey(c.name) === castKey(to))) return { error: `I already remember someone called ${to}.` }
  const memory: CreativeMemory = { ...got.memory, cast: got.memory.cast.map((c) => (c === member ? { ...c, name: to } : c)) }
  const failed = await save(db, user.id, memory)
  return failed ? { error: failed } : { data: await view(db, memory) }
}

export async function brandProfile(change?: unknown): Promise<{ brand: Brand | null } | { error: string }> {
  const { db, user } = await signedIn()
  if (!user) return { error: "Please sign in again." }
  if (!checkRateLimit(`brand:${user.id}`, { max: 30, windowMs: 60_000 }).allowed) return { error: "Please wait a minute." }
  const got = await load(db, user.id)
  if ("error" in got) return got
  if (change === undefined) return { brand: got.memory.brand ?? null }
  const brand = readBrand(change)
  if (change !== null && !brand) return { error: "Enter a product and leave out links and contact details." }
  if (brand) got.memory.brand = brand
  else delete got.memory.brand
  const error = await save(db, user.id, got.memory)
  return error ? { error } : { brand: brand ?? null }
}
