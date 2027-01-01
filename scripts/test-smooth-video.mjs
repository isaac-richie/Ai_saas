// Films stopped and started on slow connections, and pages jumped after loading (reported 30 Dec 2026).
import test, { mock } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, statSync } from "node:fs"
import { loadTs } from "./load-ts.mjs"

const { playSmoothly } = await loadTs("interface/lib/smooth-video.ts")
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

/** A film whose download we control, and a page we can scroll and hide. */
function setup(over = {}) {
  let seen
  const page = new EventTarget(); page.visibilityState = "visible"
  globalThis.document = page
  globalThis.IntersectionObserver = class { constructor(cb) { seen = (v) => cb([{ isIntersecting: v }]) } observe() {} disconnect() { seen = () => {} } }
  const film = Object.assign(new EventTarget(), {
    paused: true, readyState: 0, networkState: 0, preload: "none", muted: true, ended: false, duration: 10, buffered: { length: 1, end: () => film.loaded }, loaded: 0, plays: 0, loads: 0,
    load() { film.loads += 1; film.networkState = 2 },
    async play() { film.plays += 1; if (film.paused) { film.paused = false; film.dispatchEvent(new Event("play")) } },
    pause() { if (!film.paused) { film.paused = true; film.dispatchEvent(new Event("pause")) } }, ...over,
  })
  mock.timers.enable({ apis: ["setTimeout", "setInterval"] })
  const stop = playSmoothly(film)
  const arrive = (state, loaded = 10) => { film.readyState = state; film.loaded = loaded; if (state === 4) film.dispatchEvent(new Event("canplaythrough")) }
  return { film, page, stop, arrive, show: (v) => seen(v), end: () => { stop(); mock.timers.reset() } }
}

test("nothing loads until the film is on screen, and it starts only when it can run through", () => {
  const t = setup()
  assert.equal(t.film.loads, 0)
  t.show(true)
  assert.equal(t.film.preload, "auto"); assert.equal(t.film.loads, 1)
  t.arrive(3); mock.timers.tick(5000)
  assert.equal(t.film.plays, 0, "some of it is not enough")
  t.arrive(4)
  assert.equal(t.film.paused, false)
  t.end()
})

test("an early guess by the browser is not believed until half the film is here", () => {
  const t = setup(); t.show(true)
  t.arrive(4, 3); assert.equal(t.film.plays, 0)
  t.film.loaded = 4.9; t.film.dispatchEvent(new Event("progress")); assert.equal(t.film.plays, 0)
  t.film.loaded = 5; t.film.dispatchEvent(new Event("progress")); assert.equal(t.film.paused, false); t.end()
})

test("a browser that stops loading early is not waited for", () => {
  const t = setup(); t.show(true); t.arrive(4, 2)
  t.film.networkState = 1; t.film.dispatchEvent(new Event("suspend")); assert.equal(t.film.paused, false); t.end()
})

test("a film already loading is not started over", () => {
  const t = setup({ preload: "auto", networkState: 2 })
  t.show(true); assert.equal(t.film.loads, 0); t.end()
})

test("a real stall rests the film once, and it carries on by itself", () => {
  const t = setup(); t.show(true); t.arrive(4)
  t.film.readyState = 2; t.film.dispatchEvent(new Event("waiting")); mock.timers.tick(400)
  assert.equal(t.film.paused, true)
  t.arrive(4); assert.equal(t.film.paused, false); t.end()
})

test("the short wait at the loop point does not stop it", () => {
  const t = setup(); t.show(true); t.arrive(4)
  t.film.readyState = 2; t.film.dispatchEvent(new Event("waiting")); mock.timers.tick(100); t.film.readyState = 4
  mock.timers.tick(1000); assert.equal(t.film.paused, false); t.end()
})

test("off screen it rests, back on screen it plays; with the sound on it keeps going", () => {
  const t = setup(); t.show(true); t.arrive(4)
  t.show(false); assert.equal(t.film.paused, true)
  t.show(true); assert.equal(t.film.paused, false)
  t.film.muted = false; t.show(false); assert.equal(t.film.paused, false); t.end()
})

test("someone's own pause is respected until they press play", () => {
  const t = setup(); t.show(true); t.arrive(4)
  t.film.pause(); t.arrive(4); t.page.dispatchEvent(new Event("visibilitychange")); t.show(false); t.show(true); mock.timers.tick(3000)
  assert.equal(t.film.paused, true)
  void t.film.play(); t.show(false); t.show(true); assert.equal(t.film.paused, false); t.end()
})

test("a phone that won't load ahead still gets the film", () => {
  const t = setup(); t.show(true)
  t.film.readyState = 1; t.film.networkState = 1; mock.timers.tick(1000)
  assert.equal(t.film.paused, false); t.end()
})

test("leaving the page stops everything", () => {
  const t = setup(); t.show(true); t.stop(); t.arrive(4); mock.timers.tick(5000)
  assert.equal(t.film.plays, 0); t.end()
})

test("the showcase film stays light enough for a slow connection", () => {
  const size = (name) => statSync(new URL(`../public/film/${name}`, import.meta.url)).size
  assert.ok(size("night-drive.av1.mp4") < 2_000_000)
  assert.ok(size("night-drive-phone.mp4") < 2_300_000)
  assert.ok(size("night-drive.mp4") < 3_300_000)
  for (const file of ["CinematicLanding", "InnerCircleShowcase"]) {
    const source = read(`src/interface/components/landing/${file}.tsx`)
    assert.match(source, /playSmoothly\(film/); assert.match(source, /<NightDriveSources \/>/); assert.doesNotMatch(source, /autoPlay/)
  }
  assert.match(read("src/interface/components/ui/LoopClip.tsx"), /playSmoothly\(video/)
})

test("pages don't jump or blink after loading", () => {
  const shell = read("src/interface/components/layout/AppShell.tsx")
  assert.match(shell, /useState\(true\)/, "the menu is open from the first paint")
  assert.doesNotMatch(shell, /AnimatePresence|reveal-ready/)
  assert.doesNotMatch(read("src/interface/components/layout/Sidebar.tsx"), /setIsOpen/, "a link does not resize the page")
  assert.match(read("src/interface/components/landing/CinematicLanding.tsx"), /\{resting && \(/, "no caption flash before the film")
  const css = read("src/app/globals.css")
  assert.doesNotMatch(css, /reveal-ready/)
  assert.doesNotMatch(css, /var\(--font-archivo\)/, "our font is named even if its variable is missing")
})

test("headings, the menu, the logo and the sign-in form are there from the first paint", () => {
  const css = read("src/app/workspace.css")
  for (const [, rule] of css.matchAll(/\.workspace-(?:heading|setting-group)[^{}]*\{([^}]*)\}/g)) assert.doesNotMatch(rule, /animation/)
  assert.doesNotMatch(read("src/interface/components/layout/Sidebar.tsx"), /opacity: 0/)
  assert.doesNotMatch(read("src/interface/components/branding/AnimatedBrandMark.tsx"), /opacity: 0/)
  assert.doesNotMatch(read("src/interface/components/auth/AuthFrame.tsx"), /lux-rise/)
})
