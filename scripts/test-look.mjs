import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync('src/interface/lib/look.ts', 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
const look = {};
new Function('exports', outputText)(look);

function open(search, saved, broken = false) {
  const store = new Map(saved ? [[look.LOOK_KEY, saved]] : []);
  const dataset = {};
  vm.runInNewContext(look.LOOK_SCRIPT, {
    URLSearchParams,
    location: { search },
    document: { documentElement: { dataset } },
    localStorage: {
      getItem: (k) => { if (broken) throw new Error('blocked'); return store.get(k) ?? null; },
      setItem: (k, v) => { if (broken) throw new Error('blocked'); store.set(k, v); },
    },
  });
  return { look: dataset.look, saved: store.get(look.LOOK_KEY) };
}

test('nobody who has not switched sees anything but gold', () => {
  assert.equal(open('').look, undefined);
});
test('a saved colour comes back before the page is drawn', () => {
  assert.equal(open('', 'wave').look, 'wave');
});
test('a shared link picks the colour and remembers it', () => {
  assert.deepEqual(open('?look=wave', 'gold'), { look: 'wave', saved: 'wave' });
});
test('unknown values are ignored', () => {
  assert.equal(open('?look=%22%3E%3Cscript%3E', 'purple').look, undefined);
});
test('blocked storage never breaks the page', () => {
  assert.doesNotThrow(() => open('', undefined, true));
});
test('both palettes define the same names, and text stays readable', () => {
  const css = readFileSync('src/app/look.css', 'utf8');
  const read = (head) => Object.fromEntries([...css.slice(css.indexOf(head)).split('}')[0].matchAll(/(--[\w-]+): (#\w{6});/g)].map((m) => [m[1], m[2]]));
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const gold = read(':root {'), wave = read(":root[data-look='wave']");
  assert.deepEqual(Object.keys(gold), Object.keys(wave));
  for (const p of [gold, wave]) {
    for (const text of ['--ink-1', '--ink-2', '--quiet', '--faint', '--gold-400'])
      for (const ground of ['--ground-0', '--ground-1', '--ground-2']) assert.ok(contrast(p[text], p[ground]) >= 4.5, `${text} on ${ground}`);
    assert.ok(contrast(p['--on-gold'], p['--gold-400']) >= 4.5);
  }
});
