// Music Video, cutting by hand: every cut stays legal, and pictures, approvals and paid clips follow their shot.
import test from "node:test"
import assert from "node:assert/strict"
import { loadTs } from "./load-ts.mjs"

const X = await loadTs("core/services/music/edit.ts")
const P = await loadTs("core/services/music/phrases.ts")
const E = await loadTs("core/services/music/engine.ts")

let seed = 11
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
const song = (seconds) => {
  const words = []
  for (let t = 2; t < seconds - 1;) {
    for (let i = 0; i < 6 && t < seconds - 0.5; i++) { const d = 0.25 + rand() * 0.3; words.push({ word: `w${words.length}`, start: t, end: t + d }); t += d + 0.05 }
    t += 0.7
  }
  return { words, seconds, beats: [1, 2, 3] }
}
const board = (s, mode) => P.cutSong({ ...s, hasSinger: true, mode }).map((c, i) => ({ ...c, visual: `place ${i + 1}`, motion: "slow" }))
/** Whole song, back to back, 3 to 10 s, no cut inside a word, every number once, singing only with words. */
function legal(shots, s) {
  assert.equal(shots[0].start, 0); assert.equal(shots.at(-1).end, s.seconds)
  shots.forEach((c, i) => {
    if (i) assert.equal(c.start, shots[i - 1].end)
    const long = c.end - c.start
    assert.ok(long >= 3 - 1e-6 && long <= 10 + 1e-6, `${long} s`)
    assert.ok(!s.words.some((w) => w.start < c.start - 0.051 && w.end > c.start + 0.051), "cut inside a word")
    if (c.sing) assert.ok(c.lyric)
  })
  assert.equal(new Set(shots.map((c) => c.key)).size, shots.length)
  assert.equal(shots.map((c) => c.lyric).filter(Boolean).join(" "), s.words.map((w) => w.word).join(" "), "every word once, in order")
}

test("everything the page offers works, over thousands of random changes, and the song stays whole", () => {
  let made = 0
  for (let r = 0; r < 25; r++) {
    const s = song(20 + Math.floor(rand() * 100)); let shots = board(s, ["mix", "performance", "story"][r % 3]), key = 1000
    for (let k = 0; k < 40; k++) {
      const can = X.shotEdits(shots, s), n = 1 + Math.floor(rand() * shots.length), c = can[n - 1], edits = []
      for (const edge of ["start", "end"]) for (const to of [c[edge].earlier, c[edge].later]) if (to !== null) edits.push({ do: "trim", edge, to })
      if (c.splits.length) edits.push({ do: "split", at: c.splits[Math.floor(rand() * c.splits.length)] })
      if (c.join) edits.push({ do: "join" })
      if (c.move.earlier) edits.push({ do: "move", by: -1 })
      if (c.move.later) edits.push({ do: "move", by: 1 })
      if (c.remove && shots.length > 3) edits.push({ do: "remove" })
      const twin = shots.findIndex((x, i) => i !== n - 1 && x.sing === shots[n - 1].sing)
      if (twin >= 0) edits.push({ do: "swap", with: X.keyOf(shots, twin) })
      if (!edits.length) continue
      const edit = edits[Math.floor(rand() * edits.length)], before = JSON.stringify(shots)
      const done = X.editShots(shots, s, n, edit, key++)
      assert.ok(!("error" in done), `${JSON.stringify(edit)}: ${done.error}`)
      assert.equal(JSON.stringify(shots), before, "the old shots are left as they were")
      legal(done.shots, s); shots = done.shots; made++
    }
  }
  assert.ok(made > 700, String(made))
})

test("what isn't offered is refused: cuts inside words, wrong lengths, the ends of the song, moved singing", () => {
  const s = { words: [{ word: "looong", start: 4.2, end: 6.4 }, { word: "end", start: 12, end: 12.5 }], seconds: 24 }
  const cut = (start, end, sing = false) => ({ start, end, sing, lyric: P.lyricIn(s.words, start, end), visual: "v", motion: "m" })
  const shots = [cut(0, 8, true), cut(8, 16), cut(16, 24)]
  const no = (n, edit, words, key = 9) => assert.match(X.editShots(shots, s, n, edit, key).error ?? "allowed", words)
  no(1, { do: "split", at: 5 }, /into a word/); no(1, { do: "split", at: 1 }, /at least 3/); no(2, { do: "split", at: 12.2 }, /into a word/)
  no(1, { do: "trim", edge: "start", to: 1 }, /starts with the song/); no(3, { do: "trim", edge: "end", to: 23 }, /ends with the song/)
  no(1, { do: "trim", edge: "end", to: 5 }, /into a word/); no(1, { do: "trim", edge: "end", to: 10.5 }, /3 to 10/); no(1, { do: "trim", edge: "end", to: NaN }, /into a word/)
  no(1, { do: "join" }, /longer than 10/); no(3, { do: "join" }, /no shot after/); no(1, { do: "move", by: 1 }, /stays with its words/); no(2, { do: "move", by: -1 }, /no scene/)
  no(2, { do: "split", at: 11 }, /too many/, null); no(7, { do: "join" }, /wasn't found/)
})

test("a split half without words becomes a scene, and gets its own view of the place", () => {
  const s = { words: [{ word: "hello", start: 0.5, end: 1 }, { word: "you", start: 1.2, end: 2 }], seconds: 16 }
  const shots = [{ start: 0, end: 8, lyric: "hello you", sing: true, visual: "A roof.", motion: "m" }, { start: 8, end: 16, lyric: "", sing: false, visual: "A road.", motion: "m" }]
  const { shots: out } = X.editShots(shots, s, 1, { do: "split", at: 4 }, 3)
  assert.deepEqual(out.map((c) => [c.key, c.sing, c.lyric]), [[1, true, "hello you"], [3, false, ""], [2, false, ""]])
  assert.equal(out[0].visual, "A roof."); assert.notEqual(out[1].visual, out[0].visual)
  const again = X.editShots([out[1], { ...out[2] }], { ...s, words: [], seconds: 16 }, 1, { do: "move", by: 1 }, null).shots
  assert.deepEqual(again.map((c) => c.key), [2, 3])
})

// ── What is still paid for after a change ──
const task = (id, kind, shot, made_from, extra = {}) => ({ id, kind, shot, attempt: 1, status: "ready", approved: true, free: false, made_from, ...extra })
const plain = { words: [], seconds: 24 }
const three = () => [0, 8, 16].map((start, i) => ({ start, end: start + 8, lyric: "", sing: false, visual: `v${i}`, motion: "m" }))
const ready = (cut) => [1, 2, 3].flatMap((k) => [task(`s${k}`, "still", k, { sing: false }), task(`c${k}`, "clip", k, { still: `s${k}`, ...(cut ? { cut: [(k - 1) * 8, k * 8] } : {}) })])
const go = (shots, n, edit, s = plain) => X.editShots(shots, s, n, edit, 4).shots
const ids = (shots, tasks) => shots.map((_, i) => E.currentClip(shots, tasks, i)?.id ?? null)

for (const cut of [true, false]) test(`splitting shot 1 keeps every other picture and clip (${cut ? "new" : "older"} video)`, () => {
  const tasks = ready(cut), split = go(three(), 1, { do: "split", at: 4 })
  assert.deepEqual(split.map((_, i) => E.currentStill(split, tasks, i)?.id ?? null), ["s1", null, "s2", "s3"])
  assert.deepEqual(ids(split, tasks), ["c1", null, "c2", "c3"])
  assert.deepEqual(E.musicPrice(split, tasks).pictures, [2]); assert.deepEqual(E.musicPrice(split, tasks).clips, [2])
  const joined = go(split, 1, { do: "join" })
  assert.deepEqual(ids(joined, tasks), ["c1", "c2", "c3"], "joined back, nothing to pay again")
})

test("a shorter shot keeps its clip; a longer one is filmed again; back to where it was costs nothing", () => {
  for (const cut of [true, false]) {
    const tasks = ready(cut), moved = go(three(), 1, { do: "trim", edge: "end", to: 7 })
    assert.deepEqual(ids(moved, tasks), ["c1", null, "c3"])
    assert.deepEqual(ids(go(moved, 1, { do: "trim", edge: "end", to: 8 }), tasks), ["c1", "c2", "c3"])
  }
})

test("singing has to begin on the same word; scenes don't", () => {
  const words = [1, 5, 9, 13, 17, 21].map((t) => ({ word: "la", start: t, end: t + 1 })), s = { words, seconds: 24 }
  const shots = three().map((c) => ({ ...c, sing: true, lyric: "la la" }))
  const tasks = [1, 2, 3].flatMap((k) => [task(`s${k}`, "still", k, { sing: true }), task(`c${k}`, "clip", k, { still: `s${k}`, cut: [(k - 1) * 8, k * 8] })])
  assert.deepEqual(ids(go(shots, 2, { do: "trim", edge: "start", to: 8.5 }, s), tasks), [null, null, "c3"])
  assert.deepEqual(ids(go(shots, 2, { do: "trim", edge: "end", to: 15 }, s), tasks), ["c1", "c2", null])
})

test("moving a scene takes its picture and clip along, past any singing", () => {
  const shots = [three()[0], { ...three()[1], sing: true, lyric: "la" }, three()[2]]
  const tasks = ready(false).map((t) => (t.id === "s2" ? { ...t, made_from: { sing: true } } : t))
  const moved = go(shots, 1, { do: "move", by: 1 })
  assert.deepEqual(moved.map((c) => [c.key, c.start, c.lyric]), [[3, 0, ""], [2, 8, "la"], [1, 16, ""]])
  assert.deepEqual(ids(moved, tasks), ["c3", "c2", "c1"]); assert.equal(E.musicPrice(moved, tasks).units, 0)
})

test("removing a shot gives its time to the shots beside it, a scene before singing, and is refused when they can't fill it", () => {
  const at = (...ends) => ends.map((end, i) => ({ start: i ? ends[i - 1] : 0, end, lyric: "", sing: false, visual: `v${i}`, motion: "m" })), long = (seconds) => ({ words: [], seconds })
  const keys = (shots) => shots.map((c) => [c.key, c.start, c.end])
  assert.deepEqual(keys(go(at(5, 9, 14), 2, { do: "remove" }, long(14))), [[1, 0, 9], [3, 9, 14]])
  const sung = at(5, 9, 14); sung[0].sing = true; assert.deepEqual(keys(go(sung, 2, { do: "remove" }, long(14))), [[1, 0, 5], [3, 5, 14]])
  assert.deepEqual(keys(go(at(5, 9, 14), 1, { do: "remove" }, long(14))), [[2, 0, 9], [3, 9, 14]]); assert.deepEqual(keys(go(at(5, 9, 14), 3, { do: "remove" }, long(14))), [[1, 0, 5], [2, 5, 14]])
  const shared = go(at(7, 12, 19), 2, { do: "remove" }, long(19)); assert.equal(shared.length, 2); assert.ok(shared[0].end > 7 && shared[0].end < 12)
  for (const [shots, n, s] of [[at(8, 14, 20), 1, 20], [at(9, 18, 27), 2, 27], [at(8), 1, 8]]) { assert.ok(X.editShots(shots, long(s), n, { do: "remove" }, 9).error); assert.equal(X.shotEdits(shots, long(s))[n - 1].remove, false) }
  const { touched } = X.editShots(at(5, 9, 14), long(14), 2, { do: "remove" }, 9); assert.deepEqual(touched, [1, 2])
})
test("trading places works between any two of a kind, takes pictures along, and leaves the words", () => {
  const shots = [three()[0], { ...three()[1], sing: true, lyric: "la" }, three()[2]], tasks = ready(true).map((t) => (t.id === "s2" ? { ...t, made_from: { sing: true } } : t))
  const out = go(shots, 1, { do: "swap", with: 3 }); assert.deepEqual(out.map((c) => [c.key, c.start, c.lyric]), [[3, 0, ""], [2, 8, "la"], [1, 16, ""]]); assert.deepEqual(ids(out, tasks), ["c3", "c2", "c1"])
  assert.match(X.editShots(shots, plain, 1, { do: "swap", with: 2 }, 9).error, /Singing trades/); for (const k of [1, 77]) assert.match(X.editShots(shots, plain, 1, { do: "swap", with: k }, 9).error, /any more/)
})
