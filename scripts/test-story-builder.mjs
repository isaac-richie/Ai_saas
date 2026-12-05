import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import crypto from "node:crypto"
import vm from "node:vm"
import ts from "typescript"

const load = (path, requireMap = {}) => {
  const module = { exports: {} }
  const source = readFileSync(new URL(path, import.meta.url), "utf8")
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
    module, exports: module.exports, Date, JSON, Math, Set, Infinity,
    require: (name) => {
      if (requireMap[name]) return requireMap[name]
      throw new Error(`Unexpected import ${name}`)
    },
  })
  return module.exports
}

const config = load("../src/core/config/story-builder.ts")
const sb = load("../src/core/services/story-builder.ts", { "node:crypto": crypto, "@/core/config/story-builder": config })
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8")

test("link tokens are 32 URL-safe characters, random, and stored only as a hash", () => {
  const a = sb.newToken()
  const b = sb.newToken()
  assert.equal(a.length, 32)
  assert.ok(sb.isWellFormedToken(a))
  assert.notEqual(a, b)
  assert.equal(sb.hashToken(a), crypto.createHash("sha256").update(a).digest("hex"))
  assert.notEqual(sb.hashToken(a), a)
  for (const bad of [null, undefined, "", "short", `${a}x`, `${a.slice(0, 31)}!`, "../../../../etc/passwd/aaaaaaaaaa"]) {
    assert.equal(sb.isWellFormedToken(bad), false, String(bad))
  }
})

test("referral codes come from a secure source, use no look-alike characters, and normalise", () => {
  const codes = new Set(Array.from({ length: 500 }, () => sb.newReferralCode()))
  assert.equal(codes.size, 500)
  for (const code of codes) assert.match(code, /^[A-HJ-NP-Z2-9]{10}$/)
  assert.equal(sb.normalizeReferralCode(" abcd1234 "), "ABCD1234")
  assert.equal(sb.normalizeReferralCode("ab"), null)
  assert.equal(sb.normalizeReferralCode("abc-def"), null)
  assert.equal(sb.normalizeReferralCode("<script>"), null)
  assert.equal(sb.normalizeReferralCode(42), null)
})

test("canonical email spots the same mailbox behind aliases", () => {
  assert.equal(sb.canonicalEmail("Jane.Doe+promo@GMail.com"), "janedoe@gmail.com")
  assert.equal(sb.canonicalEmail("j.a.n.e.doe@googlemail.com"), "janedoe@gmail.com")
  assert.equal(sb.canonicalEmail("jane.doe+x@outlook.com"), "jane.doe@outlook.com")
  assert.equal(sb.canonicalEmail("not-an-email"), "not-an-email")
  assert.ok(sb.isDisposableEmail("x@Mailinator.com"))
  assert.equal(sb.isDisposableEmail("x@gmail.com"), false)
})

const referrer = { id: "r1", canonicalEmail: "ref@gmail.com", ipAddress: "1.1.1.1" }
const person = { id: "p1", canonicalEmail: "new@gmail.com", email: "new@gmail.com", ipAddress: "2.2.2.2" }
const decide = (over) => sb.decideReferral({ referredByCode: "CODE1234", referrer, person, sameMailboxCount: 0, alreadyCounted: false, ...over })

test("a referral counts once, for a real new person, and every refusal says why", () => {
  assert.deepEqual({ ...decide({}) , flags: [...decide({}).flags] }, { count: true, flags: [] })
  assert.equal(decide({ referredByCode: null }).reason, "no_referrer")
  assert.equal(decide({ alreadyCounted: true }).reason, "already_counted")
  assert.equal(decide({ referrer: null }).reason, "unknown_code")
  assert.equal(decide({ person: { ...person, id: "r1" } }).reason, "self_referral")
  assert.equal(decide({ person: { ...person, canonicalEmail: "ref@gmail.com" } }).reason, "self_referral")
  assert.equal(decide({ sameMailboxCount: 1 }).reason, "repeat_person")
  assert.equal(decide({ person: { ...person, email: "a@yopmail.com" } }).reason, "disposable_email")
  // Same network is allowed (households, offices) but flagged for the audit.
  assert.deepEqual([...decide({ person: { ...person, ipAddress: "1.1.1.1" } }).flags], ["same_network_as_referrer"])
})

test("leaderboard: most referrals first, ties to whoever got there first, zeros left out", () => {
  const board = sb.rankLeaderboard([
    { id: "a", name: "Ann", referrals: 3, lastReferralAt: "2026-12-05T10:00:00Z" },
    { id: "b", name: "Bo", referrals: 5, lastReferralAt: "2026-12-06T10:00:00Z" },
    { id: "c", name: "Cy", referrals: 3, lastReferralAt: "2026-12-04T10:00:00Z" },
    { id: "d", name: "Di", referrals: 0, lastReferralAt: null },
  ])
  assert.equal(board.map((e) => `${e.rank}:${e.id}`).join(","), "1:b,2:c,3:a")
  assert.equal(sb.maskName("ronald"), "R•••")
  assert.equal(sb.maskName("@maya"), "M•••")
  assert.equal(sb.maskName(""), "Member")
})

test("download links work for 7 days or 3 downloads, whichever comes first", () => {
  const now = Date.parse("2026-12-03T00:00:00Z")
  const { expiresAt, maxUses } = sb.tokenExpiry("download", now)
  assert.equal(Date.parse(expiresAt) - now, 7 * 86_400_000)
  assert.equal(maxUses, 3)
  const token = { purpose: "download", expiresAt, uses: 0, maxUses }
  assert.equal(sb.checkDownloadToken(token, now).ok, true)
  assert.equal(sb.checkDownloadToken({ ...token, uses: 3 }, now).reason, "used_up")
  assert.equal(sb.checkDownloadToken(token, Date.parse(expiresAt)).reason, "expired")
  assert.equal(sb.checkDownloadToken({ ...token, purpose: "account" }, now).reason, "wrong_kind")
  assert.equal(sb.tokenExpiry("confirm", now).maxUses, null)
})

test("each consent is its own record, and the newsletter is never ticked for anyone", () => {
  const records = sb.consentRecords({ terms: true, licence: true, newsletter: false, wordingVersion: "v1", sourcePage: "/inner-circle" })
  assert.equal(JSON.stringify(records.map((r) => [r.kind, r.granted])), JSON.stringify([["terms", true], ["licence", true], ["newsletter", false]]))
  assert.ok(records.every((r) => r.wording_version === "v1" && r.source_page === "/inner-circle"))
})

test("emails carry the right links and never promise the newsletter to someone who said no", () => {
  const links = sb.innerCircleLinks("https://visiowaveai.com/", { referralCode: "ABCD234567", downloadToken: "d".repeat(32), confirmToken: "c".repeat(32), accountToken: "a".repeat(32) })
  assert.equal(links.referral, "https://visiowaveai.com/inner-circle?ref=ABCD234567")
  assert.equal(links.download, `https://visiowaveai.com/api/story-builder/download?t=${"d".repeat(32)}`)
  assert.equal(links.unsubscribeOneClick, `https://visiowaveai.com/api/inner-circle/unsubscribe?t=${"a".repeat(32)}`)

  const no = sb.signupEmail({ firstName: "Ann", links, newsletter: false, kitAvailable: true })
  assert.match(no.text, /not on our mailing list/)
  assert.ok(!no.text.includes(links.unsubscribe))
  assert.ok(no.text.includes(links.confirm) && no.text.includes(links.download) && no.text.includes(links.rules))
  assert.ok(no.text.includes(config.STATUS_NOTICE) && no.text.includes(config.LINK_SAFETY_NOTICE))

  const yes = sb.signupEmail({ firstName: "Ann", links, newsletter: true, kitAvailable: false })
  assert.ok(yes.text.includes(links.unsubscribe))
  assert.ok(!yes.text.includes(links.download), "no download link before the kit is uploaded")

  const find = sb.findMyLinkEmail({ firstName: "Ann", links: { ...links, confirm: null }, kitAvailable: true })
  assert.ok(find.text.includes(links.referral) && find.text.includes(links.download))
  assert.ok(!find.text.includes("confirmed your email yet"))
})

test("sign-up API: consents required, honeypot, no referral counted at sign-up, link shown again only to the signing-up browser", () => {
  const route = read("../src/app/api/inner-circle/route.ts")
  assert.match(route, /acceptTerms: z\.literal\(true/)
  assert.match(route, /acceptLicence: z\.literal\(true/)
  assert.match(route, /newsletter: z\.boolean\(\)\.optional\(\)\.default\(false\)/)
  assert.match(route, /input\.website\.trim\(\)/)
  assert.ok(!route.includes("increment_referral_count_inner_circle"), "referrals count at confirmation only")
  assert.ok(!route.includes("Math.random"))
  const repeat = route.slice(route.indexOf("if (existing) {"), route.indexOf("const referralCode = await uniqueReferralCode"))
  // The referral link comes back only inside the branch where this browser's cookie is the same sign-up.
  const authorised = repeat.slice(repeat.indexOf("if (session?.id === existing.id) {"), repeat.indexOf("return NextResponse.json(alreadySignedUp("))
  assert.ok(authorised.length > 0 && /referral_code/.test(authorised), "the signing-up browser gets its link back")
  const outside = repeat.replace(authorised, "")
  assert.ok(!/referralCode|referralUrl|referral_code/.test(outside.replace(".select('id, newsletter_opt_in, referral_code')", "")), "an email address alone never gets the referral link")
  assert.match(repeat, /sessionSignup\(db, \(await cookies\(\)\)\.get\(INNER_CIRCLE_SESSION_COOKIE\)\?\.value\)/)
  assert.match(repeat, /alreadySignedUp\(await downloadLink\(existing\.id\)\)/, "but it does get the free kit")
})

// ─── Change request, section 04: no email recovery, download on the success screen ──
test("no email recovery: the form, its endpoint and every email promise are gone", () => {
  const form = read("../src/interface/components/landing/InnerCircleForm.tsx")
  assert.ok(!form.includes("EMAIL IT") && !form.includes("FindMyLink") && !form.includes("/api/inner-circle/resend"))
  assert.ok(!/inbox|emailed|we'll email|we send you|emailSent/i.test(form), "no claim that anything was emailed")
  assert.match(form, /Your referral link only comes back in the browser you signed up in/)
  assert.throws(() => read("../src/app/api/inner-circle/resend/route.ts"), "the email lookup endpoint is removed")
  for (const page of ["link-expired", "referrals", "confirm"]) assert.ok(!read(`../src/app/inner-circle/${page}/page.tsx`).includes("find-my-link"), page)
  const route = read("../src/app/api/inner-circle/route.ts")
  assert.ok(!/emailed/.test(route))
})

test("success screen: download, referral link and install guide straight away", () => {
  const form = read("../src/interface/components/landing/InnerCircleForm.tsx")
  const panel = form.slice(form.indexOf("export function SignedUp"))
  const at = ["DOWNLOAD STARTER KIT (.ZIP)", "Your personal referral link", "Copy link", "Save your link somewhere safe. Referral recovery is not currently available.", "View install guide", "does not grant beta access or generate video by itself"].map((text) => panel.indexOf(text))
  assert.ok(at.every((i) => i > 0), JSON.stringify(at))
  assert.match(panel, /Your starter kit is ready\./)
  assert.match(panel, /selectAllChildren\(code\)/, "manual selection when the clipboard is blocked")
  const route = read("../src/app/api/inner-circle/route.ts")
  assert.match(route, /issueToken\(db, created\.id, 'download'\),/, "every new sign-up gets a download link")
})

test("emails stay off until switched on, and optional boxes start unticked", () => {
  assert.match(read("../src/infrastructure/email/resend.ts"), /process\.env\.INNER_CIRCLE_EMAILS_ENABLED === "true" &&/)
  const form = read("../src/interface/components/landing/InnerCircleForm.tsx")
  assert.match(form, /const \[newsletter, setNewsletter\] = useState\(false\)/)
  assert.match(form, /const \[betaInterest, setBetaInterest\] = useState\(false\)/)
})

test("migration: atomic download use, one counted referral per person, private kit bucket, service role only", () => {
  const sql = read("../src/infrastructure/supabase/migrations/0062_story_builder.sql")
  assert.match(sql, /for update;/)
  assert.match(sql, /uq_inner_circle_referral_counted[\s\S]*where outcome = 'counted'/)
  assert.match(sql, /exception when unique_violation then\s+return false;/)
  assert.match(sql, /values \('story-kit', 'story-kit', false\)/)
  for (const fn of ["use_story_kit_download(text)", "count_inner_circle_referral(uuid, uuid, text, text[])"]) {
    assert.ok(sql.includes(`revoke all on function public.${fn} from public, anon, authenticated`), fn)
  }
  for (const table of ["inner_circle_consents", "inner_circle_tokens", "story_kit_downloads", "inner_circle_referral_events"]) {
    assert.ok(sql.includes(`alter table public.${table} enable row level security`), table)
  }
})

test("download makes the file link before using up a download, and confirming only counts once", () => {
  const download = read("../src/app/api/story-builder/download/route.ts")
  assert.ok(download.indexOf("createSignedUrl") < download.indexOf("use_story_kit_download"))
  const store = read("../src/core/services/story-builder-store.ts")
  assert.match(store, /\.is\("email_confirmed_at", null\)/)
  assert.match(store, /if \(!confirmedNow \|\| !person\.referred_by_code\)/)
  const unsub = read("../src/app/inner-circle/unsubscribe/page.tsx")
  assert.ok(!unsub.includes("unsubscribe(db"), "opening the link never unsubscribes; the button posts")
})

// ─── Change request, sections 02, 03 and 05: browser session, latest version, restore ──
const loadWith = (path, requireMap, globals = {}) => {
  const module = { exports: {} }
  vm.runInNewContext(ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, {
    module, exports: module.exports, Date, JSON, Math, URL, Promise, console: { error() {}, warn() {} }, process: { env: { NODE_ENV: "production" } }, ...globals,
    require: (name) => {
      if (name in requireMap) return requireMap[name]
      throw new Error(`Unexpected import ${name}`)
    },
  })
  return module.exports
}

const sessionModule = (findByToken) => loadWith("../src/core/services/inner-circle-session.ts", {
  "@/core/services/story-builder": sb,
  "@/core/services/story-builder-store": { findByToken },
  "@/infrastructure/supabase/admin": {},
})

test("session cookie: HttpOnly, Secure in production, Lax, whole site, a year", () => {
  const session = sessionModule(async () => null)
  const cookie = session.sessionCookie("x".repeat(32))
  assert.equal(JSON.stringify(cookie), JSON.stringify({ name: "vw_inner_circle", value: "x".repeat(32), httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 31536000 }))
})

test("session lookup: only a well-formed account token is looked up, and a failed lookup is no session", async () => {
  const calls = []
  const person = { id: "p1", referral_code: "ABCDEFGHJK" }
  const session = sessionModule(async (_db, token, purpose) => { calls.push([token, purpose]); return token === "a".repeat(32) ? person : null })
  for (const bad of [undefined, null, "", "short", "a".repeat(33), "someone@example.com"]) assert.equal(await session.sessionSignup({}, bad), null, String(bad))
  assert.equal(calls.length, 0, "malformed cookies never reach the database")
  assert.equal(await session.sessionSignup({}, "a".repeat(32)), person)
  assert.equal(JSON.stringify(calls), JSON.stringify([["a".repeat(32), "account"]]), "looked up as an account token, never a download token")
  assert.equal(await session.sessionSignup({}, "b".repeat(32)), null)
  const broken = sessionModule(async () => { throw new Error("db down") })
  assert.equal(await broken.sessionSignup({}, "a".repeat(32)), null)
})

const latestRoute = ({ env = true, person = null, issue = async () => "T".repeat(32), allowed = true } = {}) => {
  const issued = []
  const route = loadWith("../src/app/api/story-builder/latest/route.ts", {
    "next/headers": { cookies: async () => ({ get: (name) => (name === "vw_inner_circle" ? { value: "c".repeat(32) } : undefined) }) },
    "next/server": { NextResponse: { redirect: (url, status) => ({ status, location: String(url), headers: new Map(), }) } },
    "@/infrastructure/supabase/admin": { createAdminClient: () => ({}), hasSupabaseAdminEnv: () => env },
    "@/core/utils/security/rate-limit": { checkRateLimit: () => ({ allowed }), getClientIp: () => "1.2.3.4" },
    "@/core/config/story-builder": config,
    "@/core/services/inner-circle-session": { INNER_CIRCLE_SESSION_COOKIE: "vw_inner_circle", sessionSignup: async () => (typeof person === "function" ? person() : person) },
    "@/core/services/story-builder-store": { issueToken: async (...args) => { issued.push(args.slice(1)); return issue() } },
  })
  return { get: () => route.GET(new Request("https://visiowave.test/api/story-builder/latest")), issued }
}

test("get the latest version: the signed-up browser downloads, everyone else registers first", async () => {
  const signedUp = latestRoute({ person: { id: "p1" } })
  let res = await signedUp.get()
  assert.equal(res.status, 303)
  assert.equal(res.location, `https://visiowave.test/api/story-builder/download?t=${"T".repeat(32)}`)
  assert.equal(JSON.stringify(signedUp.issued), JSON.stringify([["p1", "download"]]), "a fresh personal download link each time")
  assert.equal(res.headers.get("Cache-Control"), "no-store")

  const stranger = latestRoute()
  res = await stranger.get()
  assert.equal(res.location, "https://visiowave.test/inner-circle?next=download#get-kit")
  assert.equal(stranger.issued.length, 0, "no download link without a sign-up")
})

test("get the latest version: every failure lands on a page with a retry, never a false success", async () => {
  for (const options of [{ env: false }, { allowed: false }, { person: () => { throw new Error("db") } }, { person: { id: "p1" }, issue: async () => { throw new Error("insert failed") } }]) {
    const res = await latestRoute(options).get()
    assert.equal(res.status, 303)
    assert.equal(res.location, "https://visiowave.test/inner-circle/link-expired?r=unavailable", JSON.stringify(Object.keys(options)))
  }
  const page = read("../src/app/inner-circle/link-expired/page.tsx")
  assert.match(page, /href=\{LATEST_KIT_PATH\}/)
  assert.match(page, /r === 'unavailable' \? 'Try again' : 'Get the latest version'/)
})

test("install guide: working latest-version link, approved description, version and date kept", () => {
  const guide = read("../src/app/inner-circle/story-builder/page.tsx")
  assert.match(guide, /<a href=\{LATEST_KIT_PATH\}[^>]*>Get the latest version<\/a>/)
  assert.ok(!guide.includes('href="/inner-circle"'))
  const latest = config.STORY_BUILDER_KIT.changelog.find((entry) => entry.version === config.STORY_BUILDER_KIT.version)
  assert.equal(latest.notes, "The Visiowave Story Builder helps you develop your stories, create consistent character sheets and build scenes for each shot.")
  assert.ok(latest.date && latest.version)
  assert.match(guide, /v\{entry\.version\}/)
  assert.match(guide, /\{entry\.date\}/)
  assert.equal(config.LATEST_KIT_PATH, "/api/story-builder/latest")
})

test("sign-up sets the browser session, and the page restores the success screen from it", () => {
  const route = read("../src/app/api/inner-circle/route.ts")
  assert.match(route, /response\.cookies\.set\(sessionCookie\(accountToken\)\);\n\s+return response;/)
  assert.match(route, /authorised: true, message: WELCOME_BACK_MESSAGE/)
  assert.equal(config.WELCOME_BACK_MESSAGE, "Your starter kit is ready. Download the latest version or copy your referral link below.")
  const page = read("../src/app/inner-circle/page.tsx")
  assert.match(page, /sessionSignup\(db, \(await cookies\(\)\)\.get\(INNER_CIRCLE_SESSION_COOKIE\)\?\.value\)/)
  assert.match(page, /downloadUrl: LATEST_KIT_PATH/, "download stays independent of the referral link")
  assert.match(page, /id="get-kit"/)
  assert.match(page, /autoDownload=\{params\.next === 'download'\}/)
  const form = read("../src/interface/components/landing/InnerCircleForm.tsx")
  assert.match(form, /useState<Joined \| null>\(restored\)/)
  assert.match(form, /joined\.referralUrl && \(joined\.isNew \|\| joined\.authorised\)/)
  assert.match(form, /referralUrl: payload\.authorised === true \? payload\.referralUrl \?\? null : null/, "never shown unless the server says this browser is authorised")
  assert.match(form, /if \(autoDownload && next\.downloadUrl\) window\.location\.assign\(next\.downloadUrl\)/)
  assert.match(form, /'Welcome back\.'/)
})

test("sign-up errors are always our own words, never the validator's", () => {
  const route = read("../src/app/api/inner-circle/route.ts")
  assert.ok(!route.includes("parsed.error.issues[0]?.message ||"), "raw validator text is never passed straight through")
  assert.match(route, /if \(!body \|\| typeof body !== 'object' \|\| Array\.isArray\(body\)\) \{\n\s+return NextResponse\.json\(\{ error: CHECK_THE_FORM \}/)
  assert.match(route, /FIELDS_WITH_OWN_MESSAGE\.has\(field\) && issue\?\.message \? issue\.message : CHECK_THE_FORM/)
  assert.match(route, /firstName: z\.string\(\{ error: 'Enter your first name\.' \}\)/)
  assert.match(route, /email: z\.string\(\{ error: 'Enter a valid email address\.' \}\)/)
})

// ─── Admin: delete a duplicate or fake sign-up ──
const fakeDb = (tables) => {
  const log = []
  const from = (table) => {
    const filters = []
    let op = "select", patch = null, returning = false
    const rows = () => (tables[table] ?? []).filter((row) => filters.every(([k, v]) => row[k] === v))
    const run = () => {
      if (op === "delete") { const gone = rows(); tables[table] = (tables[table] ?? []).filter((row) => !gone.includes(row)); log.push(["delete", table, gone.map((r) => r.id)]); return { data: returning ? gone : null, error: null } }
      if (op === "update") { for (const row of rows()) Object.assign(row, patch); log.push(["update", table, patch]); return { data: null, error: null } }
      return { data: rows(), error: null }
    }
    const q = {
      select() { if (op !== "select") returning = true; return q },
      delete() { op = "delete"; return q },
      update(p) { op = "update"; patch = p; return q },
      eq(k, v) { filters.push([k, v]); return q },
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject) },
    }
    return q
  }
  return { db: { from }, log }
}

const deleteAction = ({ admin = true, tables }) => {
  const { db, log } = fakeDb(tables)
  const revalidated = []
  const actions = loadWith("../src/core/actions/inner-circle.ts", {
    "next/cache": { revalidatePath: (p) => revalidated.push(p) },
    "@/infrastructure/supabase/admin": { createAdminClient: () => db },
    "@/infrastructure/supabase/server": { createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { email: admin ? "boss@example.com" : "someone@example.com" } } }) } }) },
    "@/core/services/beta-access": { isAdminEmail: (email) => email === "boss@example.com" },
    "@/core/services/beta-allowance": {},
  })
  const form = (id) => ({ get: (key) => (key === "id" ? id : null) })
  return { run: (id) => actions.deleteInnerCircleMember(null, form(id)), tables, log, revalidated }
}

const FAKE = "11111111-1111-1111-1111-111111111111"
const REFERRER = "22222222-2222-2222-2222-222222222222"

test("admin delete: removes the sign-up and takes back the referral it counted for", async () => {
  const t = deleteAction({ tables: {
    inner_circle_waitlist: [{ id: FAKE, referral_count: 0 }, { id: REFERRER, referral_count: 2 }],
    inner_circle_referral_events: [{ referred_id: FAKE, referrer_id: REFERRER, outcome: "counted" }],
  } })
  assert.equal(JSON.stringify(await t.run(FAKE)), JSON.stringify({ ok: "Deleted." }))
  assert.equal(JSON.stringify(t.tables.inner_circle_waitlist), JSON.stringify([{ id: REFERRER, referral_count: 1 }]))
  assert.equal(JSON.stringify(t.revalidated), JSON.stringify(["/dashboard/inner-circle"]))
})

test("admin delete: never below zero, not-counted referrals leave the referrer alone", async () => {
  const zero = deleteAction({ tables: {
    inner_circle_waitlist: [{ id: FAKE }, { id: REFERRER, referral_count: 0 }],
    inner_circle_referral_events: [{ referred_id: FAKE, referrer_id: REFERRER, outcome: "counted" }],
  } })
  await zero.run(FAKE)
  assert.equal(zero.tables.inner_circle_waitlist[0].referral_count, 0)
  const notCounted = deleteAction({ tables: {
    inner_circle_waitlist: [{ id: FAKE }, { id: REFERRER, referral_count: 3 }],
    inner_circle_referral_events: [{ referred_id: FAKE, referrer_id: REFERRER, outcome: "not_counted" }],
  } })
  await notCounted.run(FAKE)
  assert.equal(notCounted.tables.inner_circle_waitlist[0].referral_count, 3)
  assert.ok(!notCounted.log.some(([op]) => op === "update"))
})

test("admin delete: only admins, only real ids, and a second click says it is already gone", async () => {
  const outsider = deleteAction({ admin: false, tables: { inner_circle_waitlist: [{ id: FAKE }] } })
  assert.equal(JSON.stringify(await outsider.run(FAKE)), JSON.stringify({ error: "Only admins can delete members." }))
  assert.equal(outsider.tables.inner_circle_waitlist.length, 1)
  assert.equal(outsider.log.length, 0)
  const t = deleteAction({ tables: { inner_circle_waitlist: [{ id: FAKE }] } })
  for (const bad of ["", "1; drop table", "not-a-uuid"]) assert.equal((await t.run(bad)).error, "Missing member.")
  assert.equal(t.log.length, 0)
  await t.run(FAKE)
  assert.equal((await t.run(FAKE)).error, "This member was already deleted.")
  const ui = read("../src/interface/components/admin/InnerCircleAdmin.tsx")
  assert.match(ui, /This can&apos;t be undone/, "asks before deleting")
  assert.match(ui, /<DeleteMemberButton id=\{member\.id\} name=\{member\.name\} \/>/)
})

// ─── Beta confirmation and download fixes (01 and 02) ──────────────────────

test("beta thanks: exact wording, shown only to people who opted in, between the intro and the download", () => {
  assert.deepEqual([...config.BETA_THANKS], [
    "Thank you for signing up for the Visiowave beta.",
    "We’ll be in touch shortly to let you know if you’ve been selected.",
  ])
  const form = read("../src/interface/components/landing/InnerCircleForm.tsx")
  const intro = form.indexOf(": joined.message}")
  const beta = form.indexOf("{joined.betaInterest ? (")
  const button = form.indexOf("{joined.downloadUrl ? (")
  assert.ok(intro > 0 && intro < beta && beta < button, "below the intro, above the download button")
  assert.match(form, /downloadUrl: payload\.downloadUrl \?\? null, betaInterest \}/, "a new sign-up shows it only if they ticked the box")
  assert.match(form, /betaInterest: betaInterest \|\| payload\.betaInterest === true/)
  for (const kept of ["Your personal referral link", "/inner-circle/rules", "View install guide"]) assert.ok(form.includes(kept), kept)
  for (const promise of ["You're in the beta", "beta access granted", "You have been selected"]) assert.ok(!form.includes(promise), promise)
  const route = read("../src/app/api/inner-circle/route.ts")
  assert.match(route, /betaInterest: input\.betaInterest \|\| await hasBetaInterest\(db, existing\.id\)/, "only inside the cookie-authorised reply")
  assert.ok(route.indexOf("hasBetaInterest(db, existing.id)") < route.indexOf("return NextResponse.json(alreadySignedUp("), "an email alone never learns it")
  assert.match(read("../src/app/inner-circle/page.tsx"), /betaInterest: await hasBetaInterest\(db, person\.id\)/)
})

test("beta interest lookup is true only for a stored yes, and never throws", async () => {
  const session = (answer) => sessionModule(async () => null).hasBetaInterest({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { if (answer instanceof Error) throw answer; return answer } }) }) }),
  }, "p1")
  assert.equal(await session({ data: { beta_interest: true }, error: null }), true)
  assert.equal(await session({ data: { beta_interest: false }, error: null }), false)
  assert.equal(await session({ data: null, error: null }), false)
  assert.equal(await session({ data: null, error: { message: "column beta_interest does not exist" } }), false)
  assert.equal(await session(new Error("network")), false)
})

const downloadRoute = ({ signed = { data: { signedUrl: "https://abc.supabase.co/storage/v1/object/sign/story-kit/visiowave-story-builder-v2.5.zip?token=x&download=v.zip" }, error: null }, use = { ok: true, reason: null, waitlist_id: "p1", token_id: "t1", kit_version: "2.5" }, rpcError = null } = {}) => {
  const calls = []
  const db = {
    storage: { from: (bucket) => ({ createSignedUrl: async (path, secs, opts) => { calls.push(["sign", bucket, path, secs, opts.download]); return signed } }) },
    rpc: async (name) => { calls.push([name]); return { data: rpcError ? null : [use], error: rpcError } },
    from: (table) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { email: "a@b.co" } }) }) }),
      insert: async () => { calls.push(["insert", table]); return { error: null } },
    }),
  }
  const route = loadWith("../src/app/api/story-builder/download/route.ts", {
    "next/server": { NextResponse: { redirect: (url, status) => ({ status, location: String(url), headers: new Map() }), json: (body, init) => ({ status: init?.status ?? 200, body }) } },
    "@/infrastructure/supabase/admin": { createAdminClient: () => db, hasSupabaseAdminEnv: () => true },
    "@/core/utils/security/rate-limit": { checkRateLimit: () => ({ allowed: true }), getClientIp: () => "1.2.3.4" },
    "@/core/config/story-builder": config,
    "@/core/services/story-builder": sb,
  })
  return { get: (t = "T".repeat(32)) => route.GET(new Request(`https://visiowave.test/api/story-builder/download?t=${t}`)), calls }
}

test("download: a served ZIP lands on the thank-you page, the file link only in the fragment", async () => {
  const r = downloadRoute()
  const res = await r.get()
  assert.equal(res.status, 303)
  const location = new URL(res.location)
  assert.equal(location.origin + location.pathname, "https://visiowave.test/inner-circle/downloaded")
  assert.equal(location.search, "", "the signed link is never in the query, so never in a server log")
  assert.equal(decodeURIComponent(location.hash.slice(1)), "https://abc.supabase.co/storage/v1/object/sign/story-kit/visiowave-story-builder-v2.5.zip?token=x&download=v.zip")
  assert.deepEqual(r.calls[0], ["sign", "story-kit", "visiowave-story-builder-v2.5.zip", 60, "visiowave-story-builder-v2.5.zip"])
  assert.equal(res.headers.get("Cache-Control"), "no-store")
})

test("download: a missing ZIP or a refused link is a retryable error, never the thank-you", async () => {
  const missing = downloadRoute({ signed: { data: null, error: { message: "Object not found" } } })
  let res = await missing.get()
  assert.equal(res.location, "https://visiowave.test/inner-circle/link-expired?r=unavailable")
  assert.equal(missing.calls.length, 1, "a missing file never uses up a download")
  for (const [reason, page] of [["used_up", "used_up"], ["expired", "expired"], ["nope", "invalid"]]) {
    res = await downloadRoute({ use: { ok: false, reason } }).get()
    assert.equal(res.location, `https://visiowave.test/inner-circle/link-expired?r=${page}`)
  }
  res = await downloadRoute({ rpcError: { message: "db down" } }).get()
  assert.equal(res.location, "https://visiowave.test/inner-circle/link-expired?r=unavailable")
  res = await downloadRoute().get("bad")
  assert.equal(res.location, "https://visiowave.test/inner-circle/link-expired?r=invalid")
})

test("thank-you page follows only a signed link to our own kit file", () => {
  const source = read("../src/interface/components/landing/DownloadStarted.tsx")
  const module = { exports: {} }
  vm.runInNewContext(ts.transpileModule(source, { fileName: "x.tsx", compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    module, exports: module.exports, URL, decodeURIComponent,
    require: (name) => ({ "@/core/config/story-builder": config }[name] ?? {}),
  })
  const { kitFileUrl } = module.exports
  const own = "https://abc.supabase.co"
  const good = "https://abc.supabase.co/storage/v1/object/sign/story-kit/visiowave-story-builder-v2.5.zip?token=x"
  assert.equal(kitFileUrl(`#${encodeURIComponent(good)}`, own), good)
  for (const bad of [
    "", "#", "#not a url", `#${encodeURIComponent("https://evil.test/storage/v1/object/sign/story-kit/x.zip")}`,
    `#${encodeURIComponent("http://abc.supabase.co/storage/v1/object/sign/story-kit/x.zip")}`,
    `#${encodeURIComponent("https://abc.supabase.co/storage/v1/object/sign/other-bucket/x.zip")}`,
    `#${encodeURIComponent("https://abc.supabase.co.evil.test/storage/v1/object/sign/story-kit/x.zip")}`,
    "#javascript:alert(1)", "#%E0%A4%A",
  ]) assert.equal(kitFileUrl(bad, own), null, bad)
  assert.equal(kitFileUrl(`#${encodeURIComponent(good)}`, undefined), null)
  assert.deepEqual([...config.DOWNLOAD_THANKS], ["Thank you for downloading Story Builder!", "Follow Visiowave Studios for more updates."])
  assert.ok(!/link has not been used|not available|downloads\b.*days/i.test(source), "no unavailable or link-usage wording on the success path")
  assert.match(source, /href=\{LATEST_KIT_PATH\}[^>]*>\s*TRY AGAIN/, "no file link means a retry, not a thank-you")
})
