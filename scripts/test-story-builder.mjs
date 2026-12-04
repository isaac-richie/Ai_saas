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

test("sign-up API: consents required, honeypot, no referral counted at sign-up, link never shown to a repeat email", () => {
  const route = read("../src/app/api/inner-circle/route.ts")
  assert.match(route, /acceptTerms: z\.literal\(true/)
  assert.match(route, /acceptLicence: z\.literal\(true/)
  assert.match(route, /newsletter: z\.boolean\(\)\.optional\(\)\.default\(false\)/)
  assert.match(route, /input\.website\.trim\(\)/)
  assert.ok(!route.includes("increment_referral_count_inner_circle"), "referrals count at confirmation only")
  assert.ok(!route.includes("Math.random"))
  const repeat = route.slice(route.indexOf("if (existing) {"), route.indexOf("const referralCode = await uniqueReferralCode"))
  assert.ok(!/referralCode|referralUrl|referral_code/.test(repeat), "a repeat email never gets the referral link")
  assert.match(repeat, /alreadySignedUp\(await downloadLink\(existing\.id\)\)/, "but it does get the free kit")
})

// ─── Change request, section 04: no email recovery, download on the success screen ──
test("no email recovery: the form, its endpoint and every email promise are gone", () => {
  const form = read("../src/interface/components/landing/InnerCircleForm.tsx")
  assert.ok(!form.includes("EMAIL IT") && !form.includes("FindMyLink") && !form.includes("/api/inner-circle/resend"))
  assert.ok(!/inbox|emailed|we'll email|we send you|emailSent/i.test(form), "no claim that anything was emailed")
  assert.match(form, /Referral link recovery isn&apos;t available yet/)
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
