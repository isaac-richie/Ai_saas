// Home's idea box, the in-page "Talk to Visio" button and the preset grid.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const src = (path) => readFileSync(`src/${path}`, 'utf8');
function load(path, stubs = {}) {
  const { outputText } = ts.transpileModule(src(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {};
  new Function('exports', 'require', 'document', outputText)(exports, (name) => stubs[name] ?? {}, stubs.document);
  return exports;
}

test('an idea from Home never replaces a film brief already being written', () => {
  const { joinBrief, FILM_HANDOFF_KEY, FAST_TRACK_HANDOFF_KEY } = load('core/config/handoff.ts');
  assert.equal(joinBrief('', ' A lost dog '), 'A lost dog');
  assert.equal(joinBrief('My film', 'A lost dog'), 'My film\n\nA lost dog');
  assert.equal(joinBrief('My film\n\nA lost dog', 'A lost dog'), 'My film\n\nA lost dog');
  assert.equal(joinBrief('My film', '  '), 'My film');
  // Both halves of Create are on the page at once, so each reads its own key.
  assert.notEqual(FILM_HANDOFF_KEY, FAST_TRACK_HANDOFF_KEY);
});

test('Home and Longer film agree on where the idea travels', () => {
  assert.match(src('interface/components/dashboard/QuickIdea.tsx'), /sendIdea\(film \? FILM_HANDOFF_KEY : FAST_TRACK_HANDOFF_KEY, idea\)/);
  const desk = src('interface/components/fast-video/ProductionDesk.tsx');
  assert.match(desk, /takeIdea\(FILM_HANDOFF_KEY\)/);
  assert.match(desk, /setBrief\(current => joinBrief\(current \|\| saved, idea\)\)/);
  // It must not wait for the saved films, which can take several seconds to load.
  const load = desk.slice(desk.indexOf('savedFilms().then('), desk.indexOf('}).catch(', desk.indexOf('savedFilms().then(')));
  assert.doesNotMatch(load, /FILM_HANDOFF_KEY/);
  assert.match(load, /setBrief\(current => current \|\| legacyBrief\)/);
});

test('saved films load by themselves, close to the database', async () => {
  const desk = src('interface/components/fast-video/ProductionDesk.tsx');
  assert.match(desk, /fetch\("\/api\/production\/list", \{ cache: "no-store" \}\)/);
  assert.doesNotMatch(desk, /listProductions/, 'a server action would wait for the ones before it');
  let answer = async () => ({ data: [{ id: 'a' }] });
  const { GET } = load('app/api/production/list/route.ts', {
    'next/server': { NextResponse: { json: (body, init) => ({ body, ...init }) } },
    '@/core/actions/production': { listProductions: () => answer() },
  });
  const ok = await GET();
  assert.deepEqual([ok.status, ok.body, ok.headers['Cache-Control']], [200, { data: [{ id: 'a' }] }, 'private, no-store']);
  answer = async () => ({ error: 'Please sign in.' });
  assert.deepEqual([(await GET()).status, (await GET()).body], [503, { error: 'Please sign in.' }]);
  answer = async () => { throw new Error('secret'); };
  assert.doesNotMatch(JSON.stringify(await GET()), /secret/);
  // The database is in Ireland, so the site runs in Dublin.
  assert.deepEqual(JSON.parse(readFileSync('vercel.json', 'utf8')).regions, ['dub1']);
});

test('the floating mic steps aside only while the page shows its own talk button', () => {
  let rects = [];
  const document = { querySelectorAll: () => rects.map((r) => ({ getBoundingClientRect: () => r })) };
  const { talkInView } = load('interface/components/visio/talk.ts', { document });
  const at = (top, width = 100) => ({ top, bottom: top + 44, width, height: width ? 44 : 0 });
  assert.equal(talkInView(800), false);
  rects = [at(300)];
  assert.equal(talkInView(800), true);
  for (const top of [-60, 20, 740, 900]) { rects = [at(top)]; assert.equal(talkInView(800), false, `at ${top}`); }
  rects = [at(300, 0)];
  assert.equal(talkInView(800), false, 'hidden on the other tab of Create');
});

test('leaving a page takes its Visio away without removing the next one', () => {
  let read;
  const { offerTalk, useTalk } = load('interface/components/visio/talk.ts', { react: { useSyncExternalStore: (_, get) => (read = get)() } });
  const first = () => {}, second = () => {};
  const leaveFirst = offerTalk(first);
  assert.equal(useTalk(), first);
  const leaveSecond = offerTalk(second);
  leaveFirst();
  assert.equal(read(), second);
  leaveSecond();
  assert.equal(read(), null);
});

test('a page talk button never cuts into work or an approval', () => {
  const agent = src('interface/components/visio/VisioAgent.tsx');
  assert.match(agent, /!micStatus && !working && phase !== "confirm" && phase !== "thinking" && phase !== "review"\) startListening\(\)/);
  assert.match(agent, /data-hide=\{\(!dock && aside && !opened\) \|\|/);
});

test('the collapsed preset grid still shows the current pick', () => {
  const { orderPresets } = load('interface/components/fast-video/preset-order.ts');
  const all = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}` }));
  const options = { pinnedIds: [], recentIds: [], selectedId: 'p9', expanded: false, searching: false };
  const few = orderPresets(all, options);
  assert.equal(few.length, 5);
  assert.ok(few.some(({ id }) => id === 'p9'));
  assert.equal(orderPresets(all, { ...options, expanded: true }).length, 10);
  const studio = src('interface/components/fast-video/FastVideoStudio.tsx');
  assert.match(studio, /expanded: showAllStyleChips/);
  assert.match(studio, /expanded: showAllMotionChips/);
});
