import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as react from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTs } from './load-ts.mjs';

const config = await loadTs('core/config/studio-navigation.ts');
function load(path, enabled) {
  const { outputText } = ts.transpileModule(readFileSync('src/interface/components/layout/' + path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  });
  const deps = {
    react, 'react/jsx-runtime': jsx, '@phosphor-icons/react': { CaretDown: () => null },
    '@/interface/components/ui/icons': {},
    '@/core/config/studio-navigation': { ...config, SIMPLE_STUDIO: enabled },
    '@/core/config/music': { musicVideoOn: env => env.NEXT_PUBLIC_MUSIC_VIDEO === 'true' },
    '@/core/config/feature-flags': { MIMIC_ENABLED: enabled, STUDIO_ENABLED: enabled },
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
