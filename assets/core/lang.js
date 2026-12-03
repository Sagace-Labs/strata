// Strata - which lines of a file are documentation.
//
// classify(path, text) scans a file once and gives each line a kind:
//   'doc'   only comment or docstring text (Markdown and other prose files: every non-blank line)
//   'code'  code, possibly followed by a comment ('at' is then the column where the comment starts)
//   'blank' whitespace only
//   'data'  a line of a data file (JSON, CSV, lockfiles...), counted neither as doc nor as code
// and marks 'anchor' lines: the definitions (def, class, function, fn, top-level YAML key...) that stay visible when
// the code is folded away. outline() folds a list of rows down to the documentation and its anchors.
(function (root) {
  'use strict'

  // A family says how comments and strings are written. 'ws' requires whitespace before a line comment (YAML, TOML).
  const FAMILIES = {
    c:    { line: ['//'], block: [['/*', '*/']], str: ['"', "'", '`'] },
    css:  { line: [], block: [['/*', '*/']], str: ['"', "'"] },
    py:   { line: ['#'], block: [], str: ['"', "'"], docstring: true },
    sh:   { line: ['#'], block: [], str: ['"', "'"] },
    conf: { line: ['#'], block: [], str: [], ws: true },
    ini:  { line: ['#', ';'], block: [], str: [], ws: true },
    sql:  { line: ['--'], block: [['/*', '*/']], str: ["'", '"'] },
    lua:  { line: ['--'], block: [['--[[', ']]'], ['{-', '-}']], str: ['"', "'"] },
    lisp: { line: [';'], block: [], str: ['"'] },
    mat:  { line: ['%'], block: [['%{', '%}']], str: ["'"] },
    html: { line: [], block: [['<!--', '-->'], ['/*', '*/']], str: [] },
    prose: null,
    data: null,
  }
  const EXT = {}
  const add = (fam, list) => list.split(' ').forEach((e) => { EXT[e] = fam })
  add('c', 'js mjs cjs jsx ts mts cts tsx java c h cc cpp cxx hpp hh cs go rs swift kt kts scala php dart scss less groovy gradle proto zig sol fs fsx m mm')
  add('css', 'css')
  add('py', 'py pyi pyx')
  add('sh', 'sh bash zsh fish ps1 psm1 rb r pl pm tf hcl nix jl ex exs coffee graphql gql cmake mk awk')
  add('conf', 'yaml yml toml env dockerignore gitignore gitattributes editorconfig properties')
  add('ini', 'ini cfg conf')
  add('sql', 'sql')
  add('lua', 'lua hs elm')
  add('lisp', 'el clj cljs lisp scm')
  add('mat', 'mat')
  add('html', 'html htm xml xhtml vue svelte astro jinja j2')
  add('prose', 'md markdown mdx rst txt adoc asciidoc org tex rtf')
  add('data', 'json jsonc json5 csv tsv lock svg ipynb map snap')
  const NAMES = {
    dockerfile: 'sh', makefile: 'sh', gemfile: 'sh', rakefile: 'sh', procfile: 'sh', justfile: 'sh',
    readme: 'prose', changelog: 'prose', authors: 'prose', contributing: 'prose', codeowners: 'conf',
  }
  const BINARY = new Set('png jpg jpeg gif webp ico bmp tif tiff pdf zip gz tgz bz2 xz 7z rar jar war exe dll so dylib a o obj class pyc whl woff woff2 ttf otf eot mp3 mp4 mov avi wav ogg flac webm xlsx xls docx doc pptx ppt db sqlite parquet feather npy npz pkl h5 hdf5 bin dat iso dmg psd ai sketch fig'.split(' '))
  const SKIP = /(^|\/)(node_modules|bower_components|vendor|third_party|dist|build|out|\.next|\.nuxt|coverage|__pycache__|\.venv|venv|site-packages|\.git)\//
  const LEGAL = /(^|\/)(licen[cs]e|copying|notice)([.-][\w.-]*)?$/i
  const GENERATED = /(\.min\.(js|css)$|\.bundle\.js$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Cargo\.lock|uv\.lock|composer\.lock|Gemfile\.lock)$)/

  function familyOf(path) {
    const base = path.split('/').pop().toLowerCase()
    const dot = base.lastIndexOf('.')
    const ext = dot > 0 ? base.slice(dot + 1) : ''
    if (ext && EXT[ext] !== undefined) return EXT[ext]
    if (base.startsWith('dockerfile')) return 'sh'
    const stem = dot > 0 ? base.slice(0, dot) : base
    if (NAMES[stem]) return NAMES[stem]
    if (base.startsWith('.') && EXT[base.slice(1)]) return EXT[base.slice(1)]
    return null
  }
  // Files Strata reads: text, not vendored, not generated, not a licence, with a known family.
  function readable(path) {
    if (SKIP.test(path) || GENERATED.test(path) || LEGAL.test(path)) return false
    const ext = path.split('.').pop().toLowerCase()
    if (BINARY.has(ext)) return false
    return familyOf(path) !== null
  }

  // ---------- anchors: the definitions that stay visible when code is folded ----------
  const ANCHORS = {
    c: [
      /^\s*(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|interface|enum|namespace|module|object|trait|record)\s+[\w$]/,
      /^\s*(?:export\s+)?type\s+[\w$]+.*=/,
      /^\s*(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*(?::[^=]+)?=>/,
      /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:fn|struct|enum|trait|mod|impl)\b/,
      /^\s*func\s/,
      /^\s*(?:public|private|protected|internal)\s+(?:static\s+)?(?:final\s+)?(?:abstract\s+)?[\w<>\[\],\s]+\s+[\w$]+\s*\(/,
      /^\s*(?:public|private|protected|internal)\s+(?:static\s+)?(?:sealed\s+)?(?:abstract\s+)?(?:class|interface|enum|record|struct)\b/,
    ],
    css: [/^[^\s{][^{]*\{\s*$/],
    py: [/^\s*(?:async\s+def|def|class)\s+\w/],
    sh: [/^\s*(?:function\s+[\w-]+|[\w-]+\s*\(\)\s*\{)/, /^\s*(?:def|class|module)\s+\w/, /^\s*(?:resource|module|variable|output|data)\s+"/],
    conf: [/^[A-Za-z_"'\[][^:=]*[:=]?\s*/],
    ini: [/^\s*\[[^\]]+\]/],
    sql: [/^\s*create\s/i],
    lua: [/^\s*(?:local\s+)?function\b/, /^\w+\s*::/],
    lisp: [/^\(def/],
    mat: [/^\s*function\b/],
    html: [/^\s*<(?:template|script|style|section|header|main|footer|nav|article|aside|h[1-3])\b/i],
  }

  // ---------- the scanner ----------
  function classify(path, text) {
    const family = familyOf(path)
    const lines = text.split(/\r\n|\r|\n/)
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
    const kinds = new Array(lines.length)
    const at = new Array(lines.length).fill(-1)
    const anchor = new Array(lines.length).fill(false)
    const f = FAMILIES[family]
    if (!f) {
      for (let i = 0; i < lines.length; i++) kinds[i] = /\S/.test(lines[i]) ? (family === 'prose' ? 'doc' : 'data') : 'blank'
      return { family, lines, kinds, at, anchor }
    }
    let block = null      // the end token of the comment we are in
    let str = null        // the closing quote of a string that runs over several lines (template, triple quote)
    let docstr = null     // the closing triple quote of a Python docstring
    const rx = ANCHORS[family] || []

    for (let i = 0; i < lines.length; i++) {
      const s = lines[i]
      let code = false, doc = false, j = 0, first = -1
      if (!/\S/.test(s) && !block && !docstr) { kinds[i] = 'blank'; continue }
      // a Python docstring opens a line: a triple-quoted string standing as a statement
      if (f.docstring && !block && !str && !docstr) {
        const m = /^\s*[rRuUbB]{0,2}("""|''')/.exec(s)
        if (m) { docstr = m[1]; j = m[0].length; doc = true; first = 0 }
      }
      while (j < s.length) {
        if (docstr) {
          const e = s.indexOf(docstr, j)
          if (/\S/.test(s.slice(j, e < 0 ? s.length : e))) doc = true
          if (e < 0) { j = s.length; break }
          docstr = null; j = e + 3; continue
        }
        if (block) {
          const e = s.indexOf(block, j)
          const inner = s.slice(j, e < 0 ? s.length : e).replace(/^[\s*!/#=-]+/, '')
          if (/\w/.test(inner)) doc = true
          if (e < 0) { j = s.length; break }
          j = e + block.length; block = null; continue
        }
        if (str) {
          const e = findClose(s, j, str)
          if (e < 0) { j = s.length; code = true; break }
          j = e + str.length; str = null; code = true; continue
        }
        const c = s[j]
        if (c === ' ' || c === '\t') { j++; continue }
        // line comment
        let hit = null
        for (const t of f.line) if (s.startsWith(t, j) && (!f.ws || j === 0 || /\s/.test(s[j - 1]))) { hit = t; break }
        if (hit && !(family === 'lua' && s.startsWith('--[[', j))) {
          if (/\w/.test(s.slice(j + hit.length).replace(/^[\s/!#*-]+/, ''))) doc = true
          if (first < 0) first = j
          break
        }
        // block comment
        let b = null
        for (const pair of f.block) if (s.startsWith(pair[0], j)) { b = pair; break }
        if (b) { if (first < 0) first = j; block = b[1]; j += b[0].length; continue }
        // strings
        if (f.str.includes(c)) {
          const triple = (family === 'py') && s.startsWith(c + c + c, j) ? c + c + c : null
          const q = triple || c
          const e = findClose(s, j + q.length, q)
          code = true
          if (e < 0) { if (triple || c === '`') str = q; j = s.length; break }
          j = e + q.length; continue
        }
        code = true; j++
      }
      if (code) { kinds[i] = 'code'; if (doc || first >= 0) at[i] = first }
      else kinds[i] = doc || first >= 0 ? 'doc' : (/\S/.test(s) ? 'doc' : 'blank')
      if (kinds[i] === 'code' && rx.some((r) => r.test(s))) anchor[i] = family !== 'conf' || !/^\s/.test(s)
    }
    return { family, lines, kinds, at, anchor }
  }
  function findClose(s, from, q) {
    for (let k = from; k < s.length; k++) {
      if (s[k] === '\\') { k++; continue }
      if (s.startsWith(q, k)) return k
    }
    return -1
  }

  // ---------- counting ----------
  function count(kinds) {
    let doc = 0, code = 0
    for (const k of kinds) { if (k === 'doc') doc++; else if (k === 'code') code++ }
    return { doc, code, share: doc + code ? doc / (doc + code) : 0 }
  }

  // ---------- folding ----------
  // rows: anything; keep(i) says which rows stay. Runs of hidden rows become one fold. A fold shorter than 'min' rows
  // stays open. Returns [{ i } | { fold: [from, to] }].
  function fold(n, keep, min = 2) {
    const out = []
    let i = 0
    while (i < n) {
      if (keep(i)) { out.push({ i }); i++; continue }
      let j = i
      while (j < n && !keep(j)) j++
      if (j - i < min) for (let k = i; k < j; k++) out.push({ i: k })
      else out.push({ fold: [i, j - 1] })
      i = j
    }
    return out
  }
  // What stays visible in the documentation view: doc lines, anchors, the first code line after a doc block (what it
  // documents), the line before a docstring (what it belongs to) and single blank lines between kept lines.
  function docKeep(kinds, anchor) {
    const n = kinds.length, keep = new Array(n).fill(false)
    for (let i = 0; i < n; i++) if (kinds[i] === 'doc' || anchor[i]) keep[i] = true
    for (let i = 0; i < n; i++) {
      if (kinds[i] !== 'doc') continue
      let j = i + 1
      while (j < n && kinds[j] === 'blank') j++
      if (j < n && kinds[j] === 'code' && (j === i + 1 || j === i + 2)) keep[j] = true
      let p = i - 1
      while (p >= 0 && kinds[p] === 'blank') p--
      if (p >= 0 && kinds[p] === 'code' && p === i - 1) keep[p] = true
    }
    for (let i = 1; i < n - 1; i++) if (kinds[i] === 'blank' && keep[i - 1] && keep[i + 1]) keep[i] = true
    return keep
  }

  root.StrataLang = { classify, familyOf, readable, count, fold, docKeep }
})(typeof window !== 'undefined' ? window : globalThis)
