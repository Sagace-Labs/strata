// node --test tests/  - the parts of Strata that do not need a browser: URL parsing, line kinds, diffs, lineage.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

for (const f of ['lang', 'diff', 'source']) vm.runInThisContext(readFileSync(new URL('../assets/core/' + f + '.js', import.meta.url), 'utf8'))
const { StrataLang: L, StrataDiff: D, StrataSource: S } = globalThis

test('parse: blob, tree, raw, shorthand', () => {
  assert.deepEqual(S.parse('https://github.com/a/b/blob/main/src/x.py#L10'), { owner: 'a', repo: 'b', kind: 'file', tail: ['main', 'src', 'x.py'] })
  assert.deepEqual(S.parse('github.com/a/b/tree/feat/x/docs'), { owner: 'a', repo: 'b', kind: 'tree', tail: ['feat', 'x', 'docs'] })
  assert.deepEqual(S.parse('https://raw.githubusercontent.com/a/b/refs/heads/main/README.md'), { owner: 'a', repo: 'b', kind: 'file', tail: ['main', 'README.md'] })
  assert.deepEqual(S.parse('a/b'), { owner: 'a', repo: 'b', kind: 'tree', tail: [] })
  assert.deepEqual(S.parse('git@github.com:a/b.git'), { owner: 'a', repo: 'b', kind: 'tree', tail: [] })
  assert.equal(S.parse('https://gitlab.com/a/b'), null)
  assert.equal(S.parse('hello'), null)
})

test('python: comments, docstrings, strings', () => {
  const src = [
    '"""Module doc."""',
    'import os  # why',
    '',
    'def f(x):',
    '    """Return x.',
    '',
    '    Longer.',
    '    """',
    "    s = '# not a comment'",
    '    return x',
    'y = """data',
    'more"""',
  ].join('\n')
  const c = L.classify('a.py', src)
  assert.deepEqual(c.kinds, ['doc', 'code', 'blank', 'code', 'doc', 'blank', 'doc', 'doc', 'code', 'code', 'code', 'code'])
  assert.equal(c.at[1], 11)
  assert.equal(c.anchor[3], true)
})

test('c-like: line and block comments, templates', () => {
  const src = [
    '/**',
    ' * Adds.',
    ' */',
    'export function add(a, b) {',
    '  const u = "http://x" // tail',
    '  return `a',
    '  // inside template`',
    '}',
  ].join('\n')
  const c = L.classify('a.ts', src)
  assert.deepEqual(c.kinds, ['doc', 'doc', 'doc', 'code', 'code', 'code', 'code', 'code'])
  assert.equal(c.at[4], 23)
  assert.equal(c.anchor[3], true)
})

test('yaml needs whitespace before #, markdown is prose, json is data', () => {
  assert.deepEqual(L.classify('a.yml', 'url: http://x/#frag\n# note\nk: v # tail').kinds, ['code', 'doc', 'code'])
  assert.deepEqual(L.classify('README.md', '# Title\n\ntext').kinds, ['doc', 'blank', 'doc'])
  assert.deepEqual(L.classify('a.json', '{\n}').kinds, ['data', 'data'])
  assert.equal(L.readable('node_modules/x/a.js'), false)
  assert.equal(L.readable('src/logo.png'), false)
  assert.equal(L.readable('Dockerfile'), true)
})

test('docKeep folds code bodies, keeps docs and their subject', () => {
  const c = L.classify('a.py', 'def f():\n    """Doc."""\n    a = 1\n    b = 2\n    c = 3\n    return a')
  const keep = L.docKeep(c.kinds, c.anchor)
  const out = L.fold(c.kinds.length, (i) => keep[i])
  assert.deepEqual(out, [{ i: 0 }, { i: 1 }, { i: 2 }, { fold: [3, 5] }])
})

test('diff matches unchanged lines', () => {
  const a = ['a', 'b', 'c', 'd', 'e'], b = ['a', 'x', 'c', 'd', 'y', 'e']
  const { fromA, keptA } = D.diff(a, b)
  assert.deepEqual(Array.from(fromA), [0, -1, 2, 3, -1, 4])
  assert.deepEqual(Array.from(keptA), [1, 0, 1, 1, 1])
})

test('diff on random edits keeps order and equality', () => {
  let seed = 7
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
  for (let t = 0; t < 200; t++) {
    const a = Array.from({ length: rnd(60) }, () => 'l' + rnd(12))
    const b = a.slice()
    for (let e = rnd(10); e > 0; e--) { if (rnd(2)) b.splice(rnd(b.length + 1), 0, 'n' + rnd(12)); else b.splice(rnd(b.length + 1), 1) }
    const { fromA } = D.diff(a, b)
    let last = -1, matched = 0
    fromA.forEach((j, i) => { if (j >= 0) { assert.ok(j > last); assert.equal(a[j], b[i]); last = j; matched++ } })
    // an LCS is at least as long as any common subsequence: compare with the DP length
    const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    assert.equal(matched, dp[0][0])
  }
})

test('history: births, lineage and removals', () => {
  const mk = (lines) => ({ lines, kinds: lines.map((l) => (l.startsWith('#') ? 'doc' : 'code')) })
  const v = D.history([mk(['a', 'b']), mk(['# d', 'a', 'b']), mk(['# d', 'b', 'c'])])
  assert.deepEqual(Array.from(v[2].born), [1, 0, 2])
  assert.equal(v[2].lid[1], v[0].lid[1])
  assert.deepEqual(v[1].added, { doc: 1, code: 0 })
  assert.deepEqual(v[2].removed, { doc: 0, code: 1 })
  assert.deepEqual(v[2].gone.map((g) => [g.at, g.n]), [[1, 1]])
  const rows = D.unified(v[1], v[2]).map((r) => r.t)
  assert.deepEqual(rows, ['eq', 'del', 'eq', 'add'])
})
