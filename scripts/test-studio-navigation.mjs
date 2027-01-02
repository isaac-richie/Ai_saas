import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as react from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTs } from './load-ts.mjs';

const config = await loadTs('core/config/studio-navigation.ts');
function load(path, enabled, overrides = {}) {
  const { outputText } = ts.transpileModule(readFileSync('src/interface/components/layout/' + path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const deps = {
    react, 'react/jsx-runtime': jsx, 'next/link': { default: 'a' }, '@phosphor-icons/react': { CaretDown: () => null },
    '@/interface/components/ui/icons': {},
    '@/core/config/studio-navigation': { ...config, SIMPLE_STUDIO: enabled },
    '@/core/config/music': { musicVideoOn: env => env.NEXT_PUBLIC_MUSIC_VIDEO === 'true' },
    '@/core/config/feature-flags': { MIMIC_ENABLED: enabled, STUDIO_ENABLED: enabled },
    ...overrides,
  };
  const exports = {};
  new Function('exports', 'require', 'process', outputText)(exports, name => deps[name], {
    env: { NEXT_PUBLIC_ANIME_STUDIO: String(enabled), NEXT_PUBLIC_MUSIC_VIDEO: String(enabled) },
  });
  return exports;
}

for (const enabled of [false, true]) {
  test('primary navigation and studios cover all enabled destinations, optional studios ' + enabled, () => {
    const { NAV_ITEMS, PRIMARY_NAV, STUDIO_LINKS } = load('nav-items.ts', enabled);
    assert.deepEqual(PRIMARY_NAV.map(item => item.name), ['Home', 'Create', 'Edit', 'Library', 'Settings']);
    assert.equal(PRIMARY_NAV.filter(item => item.primary).length, 1);
    assert.ok(PRIMARY_NAV.every(item => !item.desktopOnly));
    const paths = [...PRIMARY_NAV, ...STUDIO_LINKS].map(item => item.href);
    assert.equal(new Set(paths).size, paths.length);
    for (const item of NAV_ITEMS) assert.equal(paths.includes(item.href), !item.disabled);
    for (const name of ['anime', 'music', 'mimic', 'studio']) assert.equal(paths.includes('/dashboard/' + name), enabled);
    for (const mode of ['quick', 'film', 'ads']) assert.ok(paths.includes('/dashboard/fast-video?mode=' + mode));
  });

  test('optional fields stay mounted with simple mode ' + enabled, () => {
    const { StudioOptions } = load('StudioOptions.tsx', enabled);
    const html = renderToStaticMarkup(react.createElement(StudioOptions, { title: 'Media' }, react.createElement('input', { type: 'file' })));
    assert.equal(html.includes('<details'), enabled);
    assert.equal(html.includes('<summary'), enabled);
    assert.match(html, /type="file"/);
  });
}

test('deep links select exactly one destination', () => {
  const { PRIMARY_NAV } = load('nav-items.ts', true);
  for (const [name, paths] of Object.entries({
    Home: [''], Edit: ['/editor', '/edit'], Library: ['/gallery', '/exports', '/projects', '/projects/id'],
    Create: ['/projects/id/scenes', '/projects/id/scenes/id', '/sequences/id', '/fast-video', '/reels', '/voice', '/anime/stories'],
    Settings: ['/settings'],
  })) {
    for (const path of paths) assert.deepEqual(PRIMARY_NAV.filter(item => item.isActive('/dashboard' + path)).map(item => item.name), [name]);
  }
  assert.equal(config.studioSection('/settings'), 'Settings');
  assert.equal(config.studioSection('/dashboard/admin'), null);
});

test('explicit shortcuts override restored tabs once and preserve unrelated URL state', () => {
  const base = 'https://example.test/dashboard/fast-video';
  for (const [mode, expected] of [['ads', 'ads'], ['quick', 'builder']]) {
    const href = base + '?mode=' + mode + '&project=123#draft';
    const result = config.consumeCreateShortcut(href, mode);
    assert.deepEqual(result, { tab: expected, href: base + '?project=123#draft' });
    assert.equal(config.consumeCreateShortcut(result.href, mode), null);
    assert.equal(config.consumeCreateShortcut(base + '?mode=film', mode), null);
  }
  for (const mode of [null, 'film', 'unknown']) {
    assert.equal(config.requestedCreateTab(mode) ?? 'storyboard', 'storyboard');
  }
});

test('Library keeps the project filter between Videos and Downloads and exposes all Projects', () => {
  const { LibraryNav } = load('../dashboard/LibraryNav.tsx', true);
  for (const current of ['gallery', 'projects', 'exports']) {
    const html = renderToStaticMarkup(react.createElement(LibraryNav, { current, projectId: 'a&b' }));
    assert.equal((html.match(/aria-current="page"/g) ?? []).length, 1);
    assert.match(html, new RegExp('href="/dashboard/' + current + '[^"]*" aria-current="page"'));
    assert.match(html, /href="\/dashboard\/gallery\?projectId=a%26b"/);
    assert.match(html, /href="\/dashboard\/exports\?projectId=a%26b"/);
    assert.match(html, /href="\/dashboard\/projects"/);
  }
  const full = renderToStaticMarkup(react.createElement(LibraryNav, { current: 'projects' }));
  assert.ok(!full.includes('projectId'));
  const classic = load('../dashboard/LibraryNav.tsx', false);
  assert.equal(renderToStaticMarkup(react.createElement(classic.LibraryNav, { current: 'exports' })), '');
});

test('filtering downloads separates ready files from active jobs and failed exports', () => {
  const statuses = ['preparing', 'queued', 'processing', 'completed', 'failed'];
  for (const filter of ['all', 'active', 'completed', 'failed']) {
    const visible = statuses.filter(status => config.matchesDownload(status, filter));
    assert.deepEqual(visible, filter === 'all' ? statuses : filter === 'active' ? ['preparing', 'queued', 'processing'] : [filter]);
  }
});

test('Scene Studio distinguishes empty projects from unloaded and failed scene requests', async () => {
  const projects = Array.from({ length: 13 }, (_, id) => ({ id: String(id), name: 'Film ' + id }));
  const noop = () => null;
  const { default: Studio } = load('../../../app/dashboard/studio/page.tsx', true, {
    '@/core/actions/projects': { getProjects: async () => ({ data: projects }) },
    '@/core/actions/scenes': { getScenes: async id => id === '1' ? { error: 'offline' } : { data: [] } },
    '@/interface/components/dashboard/CreateProjectDialog': { CreateProjectDialog: noop },
    '@/interface/components/dashboard/DeleteProjectButton': { DeleteProjectButton: noop },
    '@/interface/components/layout/WorkspaceHeading': { WorkspaceHeading: noop },
    '@/interface/components/ui/state-panels': { ErrorStatePanel: noop },
    '@/interface/components/ui/icons': { ArrowRight: noop },
  });
  const html = renderToStaticMarkup(await Studio());
  assert.equal(html.match(/Add the first scene/g)?.length, 11);
  for (const id of [1, 12]) assert.match(html, new RegExp('href="/dashboard/projects/' + id + '"[^>]*>Open project'));
});

test('editor keeps every project accessible and offers search for multiple edits', () => {
  const { EditList } = load('../editor/EditList.tsx', true, {
    '@/interface/components/ui/icons': { Film: () => null, Scissors: () => null },
  });
  const work = [{ title: 'River', projectId: '1', kind: 'film' }, { title: 'Hill', projectId: '2', kind: 'edit' }];
  const html = renderToStaticMarkup(react.createElement(EditList, { work }));
  assert.match(html, /type="search"/);
  for (const item of work) assert.ok(html.includes('/dashboard/editor?project=' + item.projectId));
  assert.doesNotMatch(renderToStaticMarkup(react.createElement(EditList, { work: work.slice(1) })), /type="search"/);
});

test('search ranks exact titles, supports reordered words and wraps keyboard navigation', async () => {
  const { searchStudio, moveSelection } = await loadTs('interface/components/layout/studio-search.ts');
  const choices = [
    { label: 'New project', keywords: 'edit project' },
    { label: 'Edit', keywords: 'timeline editor' },
    { label: 'Quick video', keywords: 'fast', hint: 'One clip' },
    { label: 'Ads & UGC', keywords: 'brand commercial' },
  ];
  assert.equal(searchStudio(choices, 'edit')[0].label, 'Edit');
  assert.equal(searchStudio(choices, '  CLIP   quick ')[0].label, 'Quick video');
  assert.equal(searchStudio(choices, 'ugc-ads')[0].label, 'Ads & UGC');
  assert.deepEqual(searchStudio(choices, 'unavailable'), []);
  assert.equal(moveSelection(0, 4, -1), 3);
  assert.equal(moveSelection(3, 4, 1), 0);
  assert.equal(moveSelection(0, 0, 1), 0);
});

test('Create has one selected tab, an exact Visio Ads target and keeps both panels mounted', () => {
  for (const [mode, tab] of [['quick', 'builder'], ['film', 'film'], ['ads', 'ads'], [null, 'builder']]) {
    const { CreateModeSwitch } = load('../fast-video/CreateModeSwitch.tsx', true, {
      'next/navigation': { useSearchParams: () => ({ get: () => mode }) },
      '@/interface/components/layout/step-back': { OnScreen: react.createContext(true) },
    });
    const html = renderToStaticMarkup(react.createElement(CreateModeSwitch, { initialMode: 'quick', quick: 'clip draft', film: 'film draft' }));
    assert.equal(html.match(/aria-selected="true"/g)?.length, 1);
    assert.match(html, new RegExp('id="create-tab-' + tab + '"[^>]+aria-selected="true"'));
    assert.match(html, /aria-label="Create view"/);
    assert.match(html, />Ads &amp; UGC<\/button>/);
    assert.ok(html.includes('clip draft') && html.includes('film draft'));
    assert.equal(/id="create-panel-film"[^>]+hidden/.test(html), mode !== 'film');
    assert.equal(/id="create-panel-quick"[^>]+hidden/.test(html), mode === 'film');
  }
});

test('a keyboard shortcut badge never shows on phones, and closing New project returns to search', () => {
  const palette = readFileSync(new URL('../src/interface/components/layout/CommandPalette.tsx', import.meta.url), 'utf8');
  // .lux-kbd sets its own display, which beats `hidden` on the same element.
  assert.doesNotMatch(palette, /className="[^"]*lux-kbd[^"]*hidden/);
  assert.match(palette, /returnFocus=\{trigger\}/);
});

test("Longer film shows its lighting presets, shots and references without opening anything", () => {
  const read = name => readFileSync(new URL(`../src/interface/components/fast-video/${name}`, import.meta.url), "utf8")
  assert.doesNotMatch(read("ProductionShotSettings.tsx"), /StudioOptions/)
  assert.doesNotMatch(read("ProductionDesk.tsx"), /StudioOptions/)
  assert.match(read("ProductionShotSettings.tsx"), /label="Lighting for every shot"/)
  assert.doesNotMatch(read("ProductionDesk.module.css"), /deskIn/)
})

test('switching studio headers preserves the latest microphone slot through late cleanup', () => {
  let changes = 0;
  let unsubscribe;
  const { registerMicSlot, useMicSlot } = load('../visio/MicSlot.tsx', true, {
    react: { useSyncExternalStore(subscribe, read, server) {
      assert.equal(server(), null);
      unsubscribe = subscribe(() => changes++);
      return read;
    } },
  });
  const current = useMicSlot();
  assert.equal(current(), null);
  const header = {}, editor = {};
  const leaveHeader = registerMicSlot(header);
  assert.equal(current(), header);
  const leaveEditor = registerMicSlot(editor);
  leaveHeader();
  assert.equal(current(), editor);
  leaveEditor();
  assert.equal(current(), null);
  assert.equal(changes, 3);
  unsubscribe();
  registerMicSlot(header)();
  assert.equal(changes, 3);
});
