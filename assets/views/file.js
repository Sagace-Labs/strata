// Strata - the history of one file.
//
// Every version of the file is read (one per commit that touched it, renames followed), classified line by line and
// diffed against the previous one. Three ways to look at it:
//   strata   the file's lines stacked by the version that wrote them, version after version, with the documentation
//            as a dashed line; the versions listed below with their code and documentation edits
//   columns  every version side by side, its new lines marked and its removals as red ticks; hovering a line lights
//            the same line in every version
//   step     one version at a time as a diff against the previous one, scrubbed on a profile of the file's size
// The docs switch reads everything through the documentation: strata count only doc lines, the list keeps the versions
// that changed documentation, and code is folded down to its definitions. The changes switch folds what did not change.
(function () {
  'use strict'
  const { $, $$, el, svg, dShort, dMonth, dLong, num, pct, title, ramp, tip, delta } = StrataUI
  const L = StrataLang, D = StrataDiff, S = StrataSource
  const CONTEXT = 3

  async function mount(view, r, ctx) {
    const { signal } = ctx
    view.replaceChildren(ctx.loading('Listing the commits'))
    const { list, capped } = await S.commits(r, (n) => view.replaceChildren(ctx.loading(n + ' commits')), signal)
    if (!list.length) throw new S.GitHubError(404, 'No commit touches ' + r.path + ' on ' + r.ref + '.')
    const old = list.slice().reverse()
    const texts = new Array(old.length)
    let done = 0
    await S.pool(old, 6, async (c, k) => {
      texts[k] = await S.contentAt(r, c.sha, c.path, signal)
      done++
      if (done % 3 === 0 || done === old.length) view.replaceChildren(ctx.loading('Reading version ' + done + ' of ' + old.length, done / old.length))
    })
    const versions = []
    for (let k = 0; k < old.length; k++) {
      const t = texts[k]
      if (t == null) continue
      if (/\u0000/.test(t.slice(0, 8000))) throw new S.GitHubError(415, 'This is a binary file.')
      const prev = versions[versions.length - 1]
      if (prev && prev.text === t) continue                      // a merge that left the file as it was
      const c = L.classify(old[k].path, t)
      versions.push(Object.assign({ commit: old[k], text: t, n: versions.length }, c, { count: L.count(c.kinds) }))
    }
    if (!versions.length) throw new S.GitHubError(404, 'This file has no readable version.')
    D.history(versions)
    versions.forEach((v) => { v.keep = L.docKeep(v.kinds, v.anchor); v.docEdit = v.n > 0 && (v.added.doc + v.removed.doc) > 0 })
    render(view, r, versions, ctx, capped)
  }

  // ---------- the page ----------
  function render(view, r, V, ctx, capped) {
    const last = V[V.length - 1]
    const name = r.path.split('/').pop()
    const dirs = r.path.split('/').slice(0, -1)
    const pathLinks = [el('a', { href: '#', text: r.repo, on: { click: (e) => { e.preventDefault(); ctx.open(S.webUrl(r, 'tree', '')) } } })]
    dirs.forEach((d, i) => {
      const p = dirs.slice(0, i + 1).join('/')
      pathLinks.push(' / ', el('a', { href: '#', text: d, on: { click: (e) => { e.preventDefault(); ctx.open(S.webUrl(r, 'tree', p)) } } }))
    })
    const docEdits = V.filter((v) => v.docEdit).length
    const head = el('section', { class: 'wrap head' }, [
      el('div', {}, [
        el('p', { class: 'code' }, [el('a', { href: S.webUrl(r, 'blob', r.path), target: '_blank', rel: 'noopener', text: r.owner + '/' + r.repo + ' · ' + r.ref + ' ↗', style: 'text-decoration:none' })]),
        el('h2', { class: 'title', text: name }),
        el('p', { class: 'path' }, pathLinks),
      ]),
      el('dl', { class: 'stats' }, [
        stat('Versions', num.format(V.length), capped ? '+' : ''),
        stat('Since', dMonth.format(new Date(V[0].commit.date))),
        stat('Lines', num.format(last.lines.length)),
        stat('Docs', pct(last.count.share)),
        stat('Doc edits', num.format(docEdits), '/' + Math.max(0, V.length - 1)),
      ]),
    ])
    const tabs = el('div', { class: 'tabs', role: 'tablist' })
    const swDocs = el('button', { class: 'sw', type: 'button', role: 'switch', text: 'Docs' })
    const swChg = el('button', { class: 'sw', type: 'button', role: 'switch', text: 'Changes' })
    const tools = el('nav', { class: 'wrap tools' }, [tabs, el('div', { class: 'switches' }, [swDocs, swChg])])
    const stage = el('section', { class: 'wrap stage' })
    view.replaceChildren(head, tools, stage)

    const TABS = [['strata', 'Strata'], ['columns', 'Side by side'], ['step', 'Step']]
    const toTools = () => { const top = tools.getBoundingClientRect().top + window.scrollY - tools.offsetHeight - 18; if (window.scrollY > top) window.scrollTo(0, top) }
    TABS.forEach(([k, t]) => tabs.appendChild(el('button', { type: 'button', role: 'tab', 'data-k': k, text: t, on: { click: () => { ctx.set({ v: k === 'strata' ? null : k }); draw(); toTools() } } })))
    swDocs.addEventListener('click', () => { ctx.set({ docs: swDocs.getAttribute('aria-checked') !== 'true' }); draw() })
    swChg.addEventListener('click', () => { ctx.set({ chg: swChg.getAttribute('aria-checked') !== 'true' }); draw() })

    let cleanup = null
    function draw() {
      const p = ctx.get()
      const tab = TABS.some(([k]) => k === p.v) ? p.v : 'strata'
      const o = { docs: p.docs === '1', chg: p.chg === '1', at: clampAt(p.at, V), V, r, ctx, capped, go: (k) => { ctx.set({ v: 'step', at: k }); draw() } }
      $$('button', tabs).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.k === tab)))
      swDocs.setAttribute('aria-checked', String(o.docs))
      swChg.setAttribute('aria-checked', String(o.chg))
      swChg.disabled = tab === 'strata'
      if (cleanup) cleanup()
      cleanup = null
      stage.replaceChildren()
      cleanup = (tab === 'strata' ? strata : tab === 'columns' ? columns : step)(stage, o)
    }
    draw()
  }
  function stat(dt, dd, small) { return el('div', {}, [el('dt', { text: dt }), el('dd', {}, [dd, small ? el('small', { text: small }) : null])]) }
  function clampAt(a, V) { const k = a == null || a === '' ? V.length - 1 : +a; return Number.isFinite(k) ? Math.max(0, Math.min(V.length - 1, k)) : V.length - 1 }
  const short = (sha) => sha.slice(0, 7)
  const lineCount = (v, docs) => { let n = 0; for (const k of v.kinds) if (docs ? k === 'doc' : k !== 'blank') n++; return n }

  // ---------- strata ----------
  function strata(stage, o) {
    const { V, docs } = o
    const N = V.length
    const W = 1200, H = 430, Lm = 52, Rm = 14, T = 14, B = 30
    const color = ramp(['--stratum-0', '--stratum-1', '--stratum-2', '--stratum-3'])
    // cnt[k][c]: lines of version k born in version c
    const cnt = V.map((v) => {
      const a = new Int32Array(N)
      for (let i = 0; i < v.lines.length; i++) {
        const kd = v.kinds[i]
        if (docs ? kd === 'doc' : kd !== 'blank') a[v.born[i]]++
      }
      return a
    })
    const totals = cnt.map((a) => a.reduce((s, x) => s + x, 0))
    const docN = V.map((v) => v.count.doc)
    const ymax = niceMax(Math.max(1, ...totals, ...(docs ? [] : docN)))
    const X = (k) => N === 1 ? (Lm + W - Rm) / 2 : Lm + (k / (N - 1)) * (W - Lm - Rm)
    const Y = (n) => H - B - (n / ymax) * (H - T - B)

    const plate = el('figure', { class: 'plate', 'data-tone': 'night' })
    const key = el('div', { class: 'plate-key' }, [
      el('span', {}, ['Oldest', el('i', { class: 'ramp', style: 'background:' + color.css }), 'Newest']),
      docs ? el('span', { text: 'Documentation lines' }) : el('span', { class: 'legend-doc', text: 'Documentation' }),
    ])
    const g = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Lines of each version by the version that wrote them' })
    // grid
    for (const t of ticks(ymax)) {
      g.appendChild(svg('line', { class: 'grid', x1: Lm, x2: W - Rm, y1: Y(t), y2: Y(t) }))
      g.appendChild(svg('text', { class: 'tk', x: Lm - 10, y: Y(t) + 4, 'text-anchor': 'end' }, num.format(t)))
    }
    g.appendChild(svg('line', { class: 'ax', x1: Lm, x2: W - Rm, y1: H - B, y2: H - B }))
    dateTicks(V, X).forEach(([k, label], i, all) => g.appendChild(svg('text', { class: 'tk', x: X(k), y: H - 8, 'text-anchor': i === 0 && all.length > 1 ? 'start' : i === all.length - 1 && all.length > 1 ? 'end' : 'middle' }, label)))
    // bands, oldest at the bottom
    const bands = svg('g')
    const below = V.map(() => 0)
    for (let c = 0; c < N; c++) {
      const top = [], bot = []
      if (c > 0) { top.push([X(c - 1), Y(totals[c - 1])]); bot.push([X(c - 1), Y(totals[c - 1])]) }
      let alive = false
      for (let k = c; k < N; k++) {
        const b = below[k], t = b + cnt[k][c]
        if (cnt[k][c] > 0) alive = true
        top.push([X(k), Y(t)]); bot.push([X(k), Y(b)])
        below[k] = t
      }
      if (!alive) continue
      if (N === 1) { top.unshift([Lm, top[0][1]]); bot.unshift([Lm, bot[0][1]]); top.push([W - Rm, top[top.length - 1][1]]); bot.push([W - Rm, bot[bot.length - 1][1]]) }
      const d = 'M' + top.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L') + 'L' + bot.reverse().map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('L') + 'Z'
      bands.appendChild(svg('path', { class: 'band', d, fill: color(N === 1 ? 1 : c / (N - 1)), 'data-c': c }))
    }
    g.appendChild(bands)
    if (!docs) g.appendChild(svg('path', { class: 'docline', d: 'M' + V.map((v, k) => X(k).toFixed(1) + ',' + Y(docN[k]).toFixed(1)).join('L') }))
    const cursor = svg('line', { class: 'cursor', y1: T, y2: H - B })
    g.appendChild(cursor)
    plate.append(key, g)
    stage.appendChild(plate)
    const tt = tip(plate)

    // pointer: the nearest version, and the layer under the pointer
    let hotRow = null
    function at(e) {
      const p = g.getBoundingClientRect()
      const sx = (e.clientX - p.left) * (W / p.width), sy = (e.clientY - p.top) * (H / p.height)
      const k = N === 1 ? 0 : Math.max(0, Math.min(N - 1, Math.round(((sx - Lm) / (W - Lm - Rm)) * (N - 1))))
      let c = -1, acc = 0
      for (let j = 0; j <= k; j++) { const top = acc + cnt[k][j]; if (sy <= Y(acc) && sy >= Y(top) && cnt[k][j] > 0) { c = j; break } acc = top }
      return { k, c, x: e.clientX - plate.getBoundingClientRect().left, y: e.clientY - plate.getBoundingClientRect().top }
    }
    function focus(k, c, x, y) {
      cursor.setAttribute('x1', X(k)); cursor.setAttribute('x2', X(k))
      g.classList.add('on')
      $$('.band', bands).forEach((b) => b.classList.toggle('hot', +b.dataset.c === c))
      g.classList.toggle('dim', c >= 0)
      const v = V[k]
      const kids = [
        el('span', { class: 'k', text: 'v' + (k + 1) + ' · ' + dShort.format(new Date(v.commit.date)) + ' · ' + short(v.commit.sha) }),
        el('b', { text: title(v.commit.message) }),
        el('span', { class: 'n' }, [
          el('span', { text: num.format(lineCount(v, docs)) + (docs ? ' doc lines' : ' lines') }),
          el('span', { class: 'a', text: '+' + (v.added.code + v.added.doc) }), el('span', { class: 'r', text: '−' + (v.removed.code + v.removed.doc) }),
          el('span', { class: 'd', text: 'docs ' + pct(v.count.share) }),
        ]),
      ]
      if (c >= 0) kids.push(el('span', { class: 'n' }, [el('span', { text: num.format(cnt[k][c]) + ' from v' + (c + 1) + ' · ' + dShort.format(new Date(V[c].commit.date)) })]))
      if (x != null) tt.show(kids, x, y)
      if (hotRow) hotRow.classList.remove('hot')
      hotRow = stage.querySelector('.vrow[data-k="' + k + '"]')
      if (hotRow) hotRow.classList.add('hot')
    }
    function blur() { g.classList.remove('on', 'dim'); tt.hide(); $$('.band.hot', bands).forEach((b) => b.classList.remove('hot')); if (hotRow) hotRow.classList.remove('hot') }
    g.addEventListener('pointermove', (e) => { const a = at(e); focus(a.k, a.c, a.x, a.y) })
    g.addEventListener('pointerleave', blur)
    g.addEventListener('click', (e) => o.go(at(e).k))

    // the versions
    const rows = V.map((v, k) => k).reverse().filter((k) => !docs || V[k].docEdit || k === 0)
    const list = el('section', { class: 'vlist' }, [
      el('h3', { text: docs ? 'Documentation edits' : 'Versions' }),
      el('div', { class: 'vhead' }, [el('span', { text: 'Date' }), el('span', { text: 'Commit' }), el('span', { text: 'Author' }), el('span', { text: 'Code' }), el('span', { text: 'Docs' })]),
      ...rows.map((k) => {
        const v = V[k]
        return el('div', { class: 'vrow', 'data-k': k, role: 'link', tabindex: '0', on: {
          click: () => o.go(k), keydown: (e) => { if (e.key === 'Enter') o.go(k) },
          pointerenter: () => focus(k, -1), pointerleave: blur,
        } }, [
          el('span', { class: 'dt', text: dShort.format(new Date(v.commit.date)) }),
          el('span', { class: 'msg', title: v.commit.message }, [el('i', { text: short(v.commit.sha) }), title(v.commit.message)]),
          el('span', { class: 'who', text: v.commit.name || v.commit.author }),
          delta(v.added.code, v.removed.code),
          delta(v.added.doc, v.removed.doc, 'doc'),
        ])
      }),
    ])
    if (o.capped) list.appendChild(el('p', { class: 'note', text: 'The ' + S.MAX_VERSIONS + ' most recent commits.' }))
    stage.appendChild(list)
  }
  // An axis of four or five round steps covering m
  function niceStep(m) { const raw = m / 4, p = Math.pow(10, Math.floor(Math.log10(raw))); for (const f of [1, 2, 2.5, 5, 10]) if (f * p >= raw) return Math.max(1, f * p); return 10 * p }
  function niceMax(m) { const s = niceStep(m); return Math.ceil(m / s) * s }
  function ticks(max) { const s = niceStep(max), out = []; for (let t = 0; t <= max + 1e-9; t += s) out.push(Math.round(t)); return out }
  function dateTicks(V, X) {
    const N = V.length, want = Math.min(N, 6), out = []
    const span = Date.parse(V[N - 1].commit.date) - Date.parse(V[0].commit.date)
    const fmt = span > 400 * 864e5 ? dMonth : dShort
    for (let i = 0; i < want; i++) {
      const k = want === 1 ? 0 : Math.round((i / (want - 1)) * (N - 1))
      out.push([k, fmt.format(new Date(V[k].commit.date))])
    }
    return out
  }

  // ---------- lines ----------
  // Which lines of version v stay visible: all, the documentation, the changes, or the changed documentation.
  function keeper(v, o, changed) {
    const near = changed ? nearChanges(v.lines.length, changed) : null
    return (i) => (!o.docs || v.keep[i]) && (!near || near[i])
  }
  function nearChanges(n, changed) {
    const near = new Uint8Array(n)
    for (const i of changed) for (let j = Math.max(0, i - CONTEXT); j <= Math.min(n - 1, i + CONTEXT); j++) near[j] = 1
    return near
  }
  function lineEl(v, i, cls) {
    const s = v.lines[i], at = v.at[i]
    const c = 'ln' + (v.kinds[i] === 'doc' ? ' d' : '') + (v.anchor[i] ? ' k' : '') + (cls ? ' ' + cls : '')
    const body = at >= 0 && v.kinds[i] === 'code' ? el('span', {}, [s.slice(0, at), el('em', { text: s.slice(at) })]) : el('span', { text: s || ' ' })
    return el('div', { class: c, 'data-l': cls === 'del' ? null : v.lid[i] }, [el('i', { text: cls === 'del' ? '' : String(i + 1) }), body])
  }
  function foldEl(n, open) {
    const f = el('div', { class: 'fold', role: 'button', tabindex: '0' }, [el('i'), el('span', { text: n + (n === 1 ? ' line' : ' lines') })])
    const go = () => { const frag = document.createDocumentFragment(); open(frag); f.replaceWith(frag) }
    f.addEventListener('click', go)
    f.addEventListener('keydown', (e) => { if (e.key === 'Enter') go() })
    return f
  }
  function goneEl(g) { return el('div', { class: 'gone' + (g.doc === g.n ? ' d' : ''), title: g.n + ' removed' }, [el('b', { text: '−' + g.n })]) }

  // One version as rows, with what the previous version had there and lost.
  function versionRows(host, v, o) {
    const n = v.lines.length
    const changed = []
    if (o.chg) {
      for (let i = 0; i < n; i++) if (v.born[i] === v.n && v.n > 0) changed.push(i)
      for (const g of v.gone) changed.push(Math.min(n - 1, g.at))
    }
    const keep = keeper(v, o, o.chg ? changed : null)
    const goneAt = new Map()
    for (const g of v.gone) goneAt.set(g.at, (goneAt.get(g.at) || []).concat(g))
    const cls = (i) => (v.n > 0 && v.born[i] === v.n ? 'add' : '')
    const emitGone = (from, to, h) => { for (let a = from; a <= to; a++) for (const g of goneAt.get(a) || []) h.appendChild(goneEl(g)) }
    if (o.chg && !changed.length) { host.appendChild(el('p', { class: 'empty', style: 'padding:24px 16px', text: v.n === 0 ? 'First version.' : 'No change in these lines.' })); return }
    for (const it of L.fold(n, keep)) {
      if (it.fold) {
        const [a, b] = it.fold
        emitGone(a, b, host)
        host.appendChild(foldEl(b - a + 1, (h) => { for (let i = a; i <= b; i++) h.appendChild(lineEl(v, i, cls(i))) }))
      } else { emitGone(it.i, it.i, host); host.appendChild(lineEl(v, it.i, cls(it.i))) }
    }
    emitGone(n, n, host)
  }

  // ---------- columns ----------
  function columns(stage, o) {
    const { V } = o
    const wrap = el('div', { class: 'cols-wrap' })
    const ruler = el('div', { class: 'ruler', role: 'tablist', 'aria-label': 'Versions' })
    const cols = el('div', { class: 'cols src', tabindex: '0' })
    wrap.append(ruler, cols)
    stage.appendChild(wrap)
    const colEls = V.map((v, k) => {
      const c = el('div', { class: 'col', 'data-k': k }, [
        el('div', { class: 'col-h' }, [
          el('p', { class: 'code' }, [el('span', { text: 'v' + (k + 1) + ' · ' + dShort.format(new Date(v.commit.date)) }), el('a', { href: v.commit.url, target: '_blank', rel: 'noopener', text: short(v.commit.sha) + ' ↗' })]),
          el('b', { text: title(v.commit.message), title: v.commit.message }),
          el('p', { class: 'n' }, [
            el('span', { text: (v.commit.name || v.commit.author) }),
            el('span', { class: 'a', text: '+' + (v.added.code + v.added.doc) }), el('span', { class: 'r', text: '−' + (v.removed.code + v.removed.doc) }),
            v.docEdit ? el('span', { class: 'dd', text: 'docs +' + v.added.doc + ' −' + v.removed.doc }) : null,
          ]),
        ]),
        el('div', { class: 'col-b' }),
      ])
      cols.appendChild(c)
      ruler.appendChild(el('button', { type: 'button', class: v.docEdit ? 'd' : null, title: 'v' + (k + 1) + ' · ' + title(v.commit.message), 'aria-label': 'Version ' + (k + 1),
        on: { click: () => cols.scrollTo({ left: c.offsetLeft, behavior: 'smooth' }) } }))
      return c
    })
    // bodies are drawn when a column comes near the view
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      const c = e.target
      if (e.isIntersecting && !c.dataset.drawn) { c.dataset.drawn = '1'; versionRows($('.col-b', c), V[+c.dataset.k], o) }
      ruler.children[+c.dataset.k].classList.toggle('vis', e.isIntersecting && e.intersectionRatio > 0.3)
    }), { root: cols, rootMargin: '0px 600px', threshold: [0, 0.3] })
    colEls.forEach((c) => io.observe(c))
    requestAnimationFrame(() => { const c = colEls[o.at]; cols.scrollLeft = c.offsetLeft + c.offsetWidth - cols.clientWidth })
    // the same line in every version
    let hot = null
    cols.addEventListener('pointerover', (e) => {
      const ln = e.target.closest('.ln[data-l]')
      const id = ln ? ln.dataset.l : null
      if (id === hot) return
      if (hot) $$('.ln.hot', cols).forEach((x) => x.classList.remove('hot'))
      hot = id
      if (id) $$('.ln[data-l="' + id + '"]', cols).forEach((x) => x.classList.add('hot'))
    })
    cols.addEventListener('pointerleave', () => { if (hot) $$('.ln.hot', cols).forEach((x) => x.classList.remove('hot')); hot = null })
    return () => io.disconnect()
  }

  // ---------- step ----------
  function step(stage, o) {
    const { V, docs } = o
    const N = V.length
    let k = o.at
    const W = 1200, H = 86, P = 8
    const plate = el('figure', { class: 'plate scrub', 'data-tone': 'night' })
    const g = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'slider', tabindex: '0', 'aria-label': 'Version', 'aria-valuemin': 1, 'aria-valuemax': N })
    const tot = V.map((v) => lineCount(v, false)), dn = V.map((v) => v.count.doc)
    const ymax = Math.max(1, ...tot)
    const X = (j) => N === 1 ? W / 2 : P + (j / (N - 1)) * (W - 2 * P)
    const Y = (n) => H - 18 - (n / ymax) * (H - 30)
    const area = (arr) => 'M' + X(0) + ',' + Y(0) + arr.map((n, j) => 'L' + X(j).toFixed(1) + ',' + Y(n).toFixed(1)).join('') + 'L' + X(N - 1) + ',' + Y(0) + 'Z'
    g.appendChild(svg('path', { class: 'area', d: area(tot), opacity: docs ? 0.4 : 1 }))
    g.appendChild(svg('path', { class: 'area doc', d: area(dn) }))
    V.forEach((v, j) => g.appendChild(svg('line', { class: 'tick' + (v.docEdit ? ' d' : ''), x1: X(j), x2: X(j), y1: H - 10, y2: H - (v.docEdit ? 2 : 6) })))
    const knobL = svg('line', { class: 'knob-l', y1: 4, y2: H - 12 })
    const knob = svg('circle', { class: 'knob', r: 4.5, cy: 4 })
    g.append(knobL, knob)
    const prev = el('button', { type: 'button', 'aria-label': 'Previous version', on: { click: () => set(k - 1) } }, [arrow('M10 3L5 8l5 5')])
    const next = el('button', { type: 'button', 'aria-label': 'Next version', on: { click: () => set(k + 1) } }, [arrow('M6 3l5 5-5 5')])
    const meta = el('div', { class: 'scrub-meta' })
    plate.append(g, meta)
    const body = el('div', { class: 'step-body src' })
    stage.append(plate, body)

    function set(j, quiet) {
      j = Math.max(0, Math.min(N - 1, j))
      if (j === k && quiet !== true && body.childElementCount) return
      k = j
      o.ctx.set({ at: k === N - 1 ? null : k })
      knobL.setAttribute('x1', X(k)); knobL.setAttribute('x2', X(k)); knob.setAttribute('cx', X(k))
      g.setAttribute('aria-valuenow', k + 1)
      const v = V[k]
      prev.disabled = k === 0; next.disabled = k === N - 1
      meta.replaceChildren(
        el('div', { class: 'navb' }, [prev, next]),
        el('div', {}, [
          el('b', { text: title(v.commit.message), title: v.commit.message }),
          el('p', {}, ['v' + (k + 1) + ' of ' + N + ' · ' + dLong.format(new Date(v.commit.date)) + ' · ' + (v.commit.name || v.commit.author) + ' · ',
            el('a', { href: v.commit.url, target: '_blank', rel: 'noopener', text: short(v.commit.sha) + ' ↗' })]),
        ]),
        el('div', { class: 'n' }, [
          el('span', { class: 'a', text: '+' + (v.added.code + v.added.doc) }), el('span', { class: 'r', text: '−' + (v.removed.code + v.removed.doc) }),
          el('span', { class: 'dd', text: 'docs +' + v.added.doc + ' −' + v.removed.doc }),
        ]),
      )
      body.replaceChildren()
      stepRows(body, V[k - 1], v, o)
    }
    function fromPointer(e) { const p = g.getBoundingClientRect(); const sx = (e.clientX - p.left) * (W / p.width); return N === 1 ? 0 : Math.round(((sx - P) / (W - 2 * P)) * (N - 1)) }
    let drag = false
    g.addEventListener('pointerdown', (e) => { drag = true; g.setPointerCapture(e.pointerId); set(fromPointer(e)) })
    g.addEventListener('pointermove', (e) => { if (drag) set(fromPointer(e)) })
    g.addEventListener('pointerup', () => { drag = false })
    const onKey = (e) => {
      if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return
      if (e.key === 'ArrowLeft') { e.preventDefault(); set(k - 1) }
      if (e.key === 'ArrowRight') { e.preventDefault(); set(k + 1) }
    }
    document.addEventListener('keydown', onKey)
    set(k, true)
    return () => document.removeEventListener('keydown', onKey)
  }
  function arrow(d) { const s = svg('svg', { viewBox: '0 0 16 16' }); s.appendChild(svg('path', { d })); return s }

  // A version as a diff against the one before it.
  function stepRows(host, prev, cur, o) {
    if (!prev) { versionRows(host, cur, Object.assign({}, o, { chg: false })); return }
    const rows = D.unified(prev, cur)
    const n = rows.length
    const isDoc = (r) => r.v.keep[r.i]
    let near = null
    if (o.chg) {
      const ch = []
      rows.forEach((r, j) => { if (r.t !== 'eq' && (!o.docs || r.v.kinds[r.i] === 'doc')) ch.push(j) })
      if (!ch.length) { host.appendChild(el('p', { class: 'empty', style: 'padding:24px 16px', text: o.docs ? 'No change in the documentation.' : 'No change.' })); return }
      near = nearChanges(n, ch)
    }
    const keep = (j) => (!o.docs || isDoc(rows[j]) || (rows[j].t !== 'eq' && rows[j].v.kinds[rows[j].i] === 'doc')) && (!near || near[j])
    const row = (r) => lineEl(r.v, r.i, r.t === 'eq' ? '' : r.t)
    for (const it of L.fold(n, keep)) {
      if (it.fold) {
        const [a, b] = it.fold
        host.appendChild(foldEl(b - a + 1, (h) => { for (let j = a; j <= b; j++) h.appendChild(row(rows[j])) }))
      } else host.appendChild(row(rows[it.i]))
    }
  }

  window.StrataFile = { mount }
})()
