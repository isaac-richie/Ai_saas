// Screening room stacking duplicate panels (developer brief, 6 Dec 2026). Three siblings in the
// film's <article> shared key={job.id}: React could not remove the old screening room on updates,
// so each status change left another copy stacked on the page.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'

const path = '../src/interface/components/fast-video/ProductionDesk.tsx'
const source = readFileSync(new URL(path, import.meta.url), 'utf8')
const file = ts.createSourceFile('ProductionDesk.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

/** The element a direct child expression renders: `<X/>`, `{cond && <X/>}` or `{a ? <X/> : <Y/>}`. */
function elementsOf(node) {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) return [node]
  if (ts.isJsxExpression(node) && node.expression) return elementsOf(node.expression)
  if (ts.isParenthesizedExpression(node)) return elementsOf(node.expression)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return elementsOf(node.right)
  if (ts.isConditionalExpression(node)) return [...elementsOf(node.whenTrue), ...elementsOf(node.whenFalse)]
  return []
}
const keyOf = (element) => {
  const attrs = ts.isJsxElement(element) ? element.openingElement.attributes : element.attributes
  const key = attrs.properties.find(p => ts.isJsxAttribute(p) && p.name.getText(file) === 'key')
  return key?.initializer ? key.initializer.getText(file) : null
}

function findArticle(node) {
  if (ts.isJsxElement(node) && node.openingElement.tagName.getText(file) === 'article' && keyOf(node) === '{job.id}') return node
  return ts.forEachChild(node, findArticle)
}

test('every keyed child of the film article has its own key', () => {
  const article = findArticle(file)
  assert.ok(article, 'found the film article')
  const keys = article.children.flatMap(elementsOf).map(keyOf).filter(Boolean)
  assert.ok(keys.length >= 3, `expected the settings, screening room and adjust keys, got ${keys.join(', ')}`)
  assert.equal(new Set(keys).size, keys.length, `duplicate sibling keys: ${keys.join(', ')}`)
})

test('the screening room, settings and adjust panels keep keys that still change with the film', () => {
  assert.match(source, /<ProductionRunPanel key=\{`takes-\$\{workspaceOf\(job\)!\.id\}`\}/)
  assert.match(source, /<ReviseProductionSettings key=\{`settings-\$\{job\.id\}`\}/)
  assert.match(source, /key=\{`adjust-\$\{job\.id\}`\}/)
})

test('the screening room shows one shot and one take at a time', () => {
  const panel = readFileSync(new URL('../src/interface/components/fast-video/ProductionRunPanel.tsx', import.meta.url), 'utf8')
  assert.match(panel, /shots\.filter\(shot => shot\.id === \(focusedShot \|\| shots\[0\]\?\.id\)\)\.map\(/)
  assert.match(panel, /takes\.filter\(take => take\.id === \(focusedTakes\[shot\.id\] \|\| takes\[0\]\?\.id\)\)\.map\(/)
  assert.equal((source.match(/<ProductionRunPanel\b/g) || []).length, 1, 'mounted once')
})
