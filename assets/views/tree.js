// Strata - the documentation of a repository or a folder.
//
// Every readable text file under the folder is read once (blobs are cached), classified line by line and summed up
// the folders. The treemap sizes each file by its lines (or its documentation lines) and colours it by the share of
// its lines that are documentation; folders one level down are drawn inside their parent. The list beside it ranks
// the folder's children. A folder opens in place, a file opens its history.
(function () {
  'use strict'
  const { $$, el, svg, num, pct, ramp, tip } = StrataUI
  const L = StrataLang, S = StrataSource
  const DOMAIN = 0.5            // a share of documentation at or above this takes the last colour of the ramp
  const MAX_SIZE = 1000000
  const PROGRAMS = new Set(['c', 'py', 'sh', 'sql', 'lua', 'lisp', 'mat'])   // families whose files ought to explain themselves

  async function mount(view, r, entries, ctx) {
    const prefix = r.path ? r.path + '/' : ''
    const under = entries.filter((e) => e.type === 'blob' && e.path.startsWith(prefix))
    let files = under.filter((e) => e.size <= MAX_SIZE && L.readable(e.path))
    const capped = files.length > S.MAX_FILES
    if (capped) files = files.slice(0, S.MAX_FILES)
    const roots = { all: node('', r.path), code: node('', r.path) }    // every file, or the code files without prose
    const color = ramp(['--density-0', '--density-1', '--density-2', '--density-3'])

    const name = r.path ? r.path.split('/').pop() : r.repo
    const statsEl = el('dl', { class: 'stats' })
    const crumbs = el('nav', { class: 'crumbs', 'aria-label': 'Path' })
    const head = el('section', { class: 'wrap head' }, [
      el('div', {}, [
        el('p', { class: 'code' }, [el('a', { href: S.webUrl(r, 'tree', r.path), target: '_blank', rel: 'noopener', text: r.owner + '/' + r.repo + ' · ' + r.ref + ' ↗', style: 'text-decoration:none' })]),
        el('h2', { class: 'title', text: name }),
        crumbs,
      ]),
      statsEl,
    ])
    const stage = el('section', { class: 'wrap stage' })
    const progress = el('p', { class: 'loading', text: 'Reading 0 of ' + files.length + ' files' })
    view.replaceChildren(head, stage)
    stage.appendChild(progress)
    if (!files.length) { progress.replaceWith(el('p', { class: 'empty', text: 'No readable text file here.' })); return }

    const plate = el('figure', { class: 'plate tm', 'data-tone': 'night' })
    const key = el('div', { class: 'plate-key' }, [
      el('span', {}, ['Docs 0%', el('i', { class: 'ramp', style: 'background:' + color.css }), pct(DOMAIN) + '+']),
    ])
    const g = svg('svg', { viewBox: '0 0 1000 690', role: 'img', 'aria-label': 'Files sized by lines and coloured by their share of documentation' })
    plate.append(key, g)
    const side = el('aside', { class: 'side' })
    const notes = el('div')
    stage.append(el('div', { class: 'tree-grid' }, [plate, side]), notes)
    const tt = tip(plate)

    const value = (x, size) => (size === 'doc' ? x.doc : x.doc + x.code)
    const share = (x) => (x.doc + x.code ? x.doc / (x.doc + x.code) : 0)
    const relOf = (x) => x.path.slice(r.path ? r.path.length + 1 : 0)

    let last = null
    new ResizeObserver(() => { if (last && !progress.isConnected) treemap(last[0], last[1]) }).observe(plate)

    // ---------- reading ----------
    let done = 0, stop = null, timer = 0
    const redraw = () => { if (!timer) timer = setTimeout(() => { timer = 0; if (!ctx.signal.aborted) draw() }, 350) }
    await S.pool(files, 8, async (f) => {
      if (stop || ctx.signal.aborted) return
      try {
        const text = await S.blob(r, f.sha, ctx.signal)
        if (/\u0000/.test(text.slice(0, 8000))) return
        const c = L.classify(f.path, text)
        const cnt = L.count(c.kinds)
        if (c.family === 'data') return
        const info = { lines: c.lines.length, doc: cnt.doc, code: cnt.code, family: c.family }
        add(roots.all, f.path.slice(prefix.length), info)
        if (c.family !== 'prose') add(roots.code, f.path.slice(prefix.length), info)
      } catch (e) {
        if (e.name === 'AbortError') return
        if (e.status === 429 || e.status === 401) stop = e
      } finally {
        done++
        progress.textContent = 'Reading ' + done + ' of ' + files.length + ' files'
        progress.style.setProperty('--p', Math.round((done / files.length) * 100) + '%')
        redraw()
      }
    })
    if (ctx.signal.aborted) return
    clearTimeout(timer); timer = 0
    progress.remove()
    draw()
    const n = []
    if (stop) n.push(stop.message + ' ' + done + ' of ' + files.length + ' files read.')
    if (capped) n.push('The first ' + num.format(S.MAX_FILES) + ' files.')
    if (r.truncated) n.push('GitHub truncated this tree.')
    notes.replaceChildren(...n.map((t) => el('p', { class: 'note', text: t })))

    // ---------- drawing ----------
    function draw() {
      const p = ctx.get()
      const size = p.size === 'doc' ? 'doc' : 'lines'
      const sort = ['name', 'lines', 'share'].includes(p.sort) ? p.sort : 'share'
      const only = p.only === 'code' ? 'code' : 'all'
      let cur = roots[only]
      const zoom = (p.dir || '').split('/').filter(Boolean)
      for (const z of zoom) { const c = cur.dirs.get(z); if (!c) break; cur = c }
      while (!cur.list.length && cur.dirs.size === 1) cur = cur.dirs.values().next().value   // a folder holding one folder
      last = [cur, size]
      stats(cur)
      drawCrumbs(cur)
      treemap(cur, size)
      table(cur, size, sort, only)
    }

    function stats(cur) {
      let undoc = 0
      walk(cur, (f) => { if (PROGRAMS.has(f.family) && f.code > 0 && f.doc === 0) undoc++ })
      statsEl.replaceChildren(
        stat('Files', num.format(cur.files)),
        stat('Lines', num.format(cur.doc + cur.code)),
        stat('Doc lines', num.format(cur.doc)),
        stat('Docs', pct(share(cur))),
        stat('Undocumented', num.format(undoc), ' files'),
      )
    }
    function drawCrumbs(cur) {
      const parts = []
      const repoSegs = r.path ? r.path.split('/') : []
      parts.push(el('button', { type: 'button', text: r.repo, on: { click: () => (repoSegs.length ? ctx.open(S.webUrl(r, 'tree', '')) : zoomTo('')) } }))
      repoSegs.forEach((s, i) => {
        const pth = repoSegs.slice(0, i + 1).join('/')
        parts.push(el('span', { text: '/' }), el('button', { type: 'button', text: s, on: { click: () => (i === repoSegs.length - 1 ? zoomTo('') : ctx.open(S.webUrl(r, 'tree', pth))) } }))
      })
      const z = relOf(cur).split('/').filter(Boolean)
      z.forEach((s, i) => parts.push(el('span', { text: '/' }), el('button', { type: 'button', text: s, on: { click: () => zoomTo(z.slice(0, i + 1).join('/')) } })))
      crumbs.replaceChildren(...parts)
    }
    function zoomTo(rel) { ctx.set({ dir: rel || null }); draw() }
    function openNode(x) {
      if (x.dirs) zoomTo(relOf(x))
      else ctx.open(S.webUrl(r, 'blob', x.path))
    }

    // Drawn at the plate's own pixel size, so labels keep their size on every screen.
    function treemap(cur, size) {
      const W = Math.max(300, Math.round(g.getBoundingClientRect().width || 1000)), H = Math.round(W * 0.69)
      g.setAttribute('viewBox', '0 0 ' + W + ' ' + H)
      g.replaceChildren()
      const kids = children(cur).filter((x) => value(x, size) > 0)
      if (!kids.length) { g.appendChild(svg('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', class: 'tk' }, size === 'doc' ? 'NO DOCUMENTATION' : 'NOTHING TO SHOW')); return }
      for (const a of squarify(kids, (x) => value(x, size), 0, 0, W, H)) {
        const x = a.it
        if (x.dirs && a.w > 40 && a.h > 34) {
          const grp = svg('g', { 'data-p': x.path })
          const inner = children(x).filter((y) => value(y, size) > 0)
          for (const b of squarify(inner, (y) => value(y, size), a.x + 2, a.y + 18, a.w - 4, a.h - 20)) grp.appendChild(cell(b, size))
          grp.appendChild(svg('rect', { class: 'grp', x: a.x + 0.5, y: a.y + 0.5, width: Math.max(0, a.w - 1), height: Math.max(0, a.h - 1), rx: 3 }))
          const hit = svg('rect', { x: a.x, y: a.y, width: a.w, height: 18, fill: 'transparent', style: 'cursor:pointer', 'data-p': x.path })
          hit.addEventListener('click', () => openNode(x))
          hover(hit, x)
          grp.append(hit, svg('text', { class: 'glab', x: a.x + 6, y: a.y + 13 }, fit(x.name + '/', a.w - 12, 6.6)))
          g.appendChild(grp)
        } else g.appendChild(cell(a, size))
      }
    }
    function cell(a, size) {
      const x = a.it
      const s = share(x)
      const t = Math.min(1, s / DOMAIN)
      const grp = svg('g', { 'data-p': x.path })
      const rect = svg('rect', { class: 'cell', x: a.x, y: a.y, width: Math.max(0, a.w), height: Math.max(0, a.h), fill: color(t) })
      grp.appendChild(rect)
      if (a.w > 46 && a.h > 18) grp.appendChild(svg('text', { class: 'flab' + (color.light(t) ? '' : ' lt'), x: a.x + 5, y: a.y + 13 }, fit(x.name + (x.dirs ? '/' : ''), a.w - 10, 6.1)))
      rect.addEventListener('click', () => openNode(x))
      hover(rect, x)
      return grp
    }
    function hover(n, x) {
      n.addEventListener('pointermove', (e) => {
        const b = plate.getBoundingClientRect()
        mark(x.path)
        tt.show([
          el('span', { class: 'k', text: x.dirs ? 'Folder · ' + num.format(x.files) + ' files' : (x.family || 'file') }),
          el('b', { text: relOf(x) || x.name }),
          el('span', { class: 'n' }, [el('span', { text: num.format(x.doc + x.code) + ' lines' }), el('span', { class: 'd', text: num.format(x.doc) + ' doc' }), el('span', { class: 'a', text: pct(share(x)) })]),
        ], e.clientX - b.left, e.clientY - b.top)
      })
      n.addEventListener('pointerleave', () => { mark(null); tt.hide() })
    }
    function mark(path) {
      plate.classList.toggle('dimmed', !!path)
      $$('.hot', stage).forEach((h) => h.classList.remove('hot'))
      if (!path) return
      $$('[data-p="' + CSS.escape(path) + '"]', stage).forEach((h) => h.classList.add('hot'))
      $$('[data-p="' + CSS.escape(path) + '"] .cell', g).forEach((h) => h.classList.add('hot'))
    }

    function table(cur, size, sort, only) {
      const segOf = (label, key, val, opts) => el('div', { class: 'seg', role: 'group', 'aria-label': label }, opts.map(([k, t], i) =>
        el('button', { type: 'button', 'aria-pressed': String(val === k), text: t, on: { click: () => { ctx.set({ [key]: i === 0 ? null : k }); draw() } } })))
      const seg = el('div', { class: 'segs' }, [
        segOf('Files', 'only', only, [['all', 'All files'], ['code', 'Code']]),
        segOf('Size', 'size', size, [['lines', 'Lines'], ['doc', 'Doc lines']]),
      ])
      const by = { name: (a, b) => a.name.localeCompare(b.name), lines: (a, b) => value(b, size) - value(a, size), share: (a, b) => share(b) - share(a) || b.doc - a.doc }
      const kids = children(cur).filter((x) => x.doc + x.code > 0).sort(by[sort])
      const hd = (k, t) => el('button', { type: 'button', text: t, 'aria-sort': sort === k ? (k === 'name' ? 'ascending' : 'descending') : null, on: { click: () => { ctx.set({ sort: k === 'share' ? null : k }); draw() } } })
      side.replaceChildren(seg,
        el('div', { class: 'dhead' }, [hd('name', 'Name'), hd('lines', size === 'doc' ? 'Doc' : 'Lines'), hd('share', 'Docs')]),
        ...kids.map((x) => el('div', { class: 'drow', 'data-p': x.path, role: 'link', tabindex: '0', on: {
          click: () => openNode(x), keydown: (e) => { if (e.key === 'Enter') openNode(x) },
          pointerenter: () => mark(x.path), pointerleave: () => mark(null),
        } }, [
          el('span', { class: 'nm' + (x.dirs ? ' dir' : '') }, [el('span', { text: x.name }), x.dirs ? el('i', { text: num.format(x.files) }) : null]),
          el('span', { class: 'lc', text: num.format(value(x, size)) }),
          el('span', { class: 'sh' }, [el('u', { style: '--s:' + Math.min(1, share(x) / DOMAIN).toFixed(3) }), pct(share(x))]),
        ])))
    }
  }

  // ---------- the folder tree ----------
  function node(name, path) { return { name, path, dirs: new Map(), list: [], doc: 0, code: 0, files: 0 } }
  function add(root, rel, f) {
    const segs = rel.split('/')
    let cur = root
    const chain = [root]
    for (let i = 0; i < segs.length - 1; i++) {
      let nx = cur.dirs.get(segs[i])
      if (!nx) { nx = node(segs[i], (cur.path ? cur.path + '/' : '') + segs[i]); cur.dirs.set(segs[i], nx) }
      cur = nx; chain.push(cur)
    }
    cur.list.push(Object.assign({ name: segs[segs.length - 1], path: (cur.path ? cur.path + '/' : '') + segs[segs.length - 1] }, f))
    for (const c of chain) { c.doc += f.doc; c.code += f.code; c.files++ }
  }
  const children = (n) => [...n.dirs.values(), ...n.list]
  function walk(n, fn) { n.list.forEach(fn); n.dirs.forEach((d) => walk(d, fn)) }
  function stat(dt, dd, small) { return el('div', {}, [el('dt', { text: dt }), el('dd', {}, [dd, small ? el('small', { text: small }) : null])]) }
  function fit(s, w, cw) { const n = Math.floor(w / cw); return s.length <= n ? s : n > 2 ? s.slice(0, n - 1) + '…' : '' }

  // Squarified treemap (Bruls, Huizing, van Wijk): rows of rectangles whose aspect ratios stay close to 1.
  function squarify(items, val, x, y, w, h) {
    const out = []
    if (w <= 0 || h <= 0) return out
    const list = items.map((it) => ({ it, v: val(it) })).filter((a) => a.v > 0).sort((a, b) => b.v - a.v)
    const total = list.reduce((s, a) => s + a.v, 0)
    if (!total) return out
    const k = (w * h) / total
    list.forEach((a) => { a.a = a.v * k })
    const worst = (row, sum, side) => {
      let mx = 0, mn = Infinity
      for (const a of row) { if (a.a > mx) mx = a.a; if (a.a < mn) mn = a.a }
      const s2 = sum * sum, d2 = side * side
      return Math.max((d2 * mx) / s2, s2 / (d2 * mn))
    }
    let i = 0
    while (i < list.length) {
      const side = Math.min(w, h)
      const row = [list[i]]
      let sum = list[i].a, best = worst(row, sum, side)
      i++
      while (i < list.length) {
        const s = worst(row.concat(list[i]), sum + list[i].a, side)
        if (s > best) break
        row.push(list[i]); sum += list[i].a; best = s; i++
      }
      const thick = sum / side
      let off = 0
      for (const a of row) {
        const len = a.a / thick
        if (w >= h) out.push({ it: a.it, x, y: y + off, w: thick, h: len })
        else out.push({ it: a.it, x: x + off, y, w: len, h: thick })
        off += len
      }
      if (w >= h) { x += thick; w -= thick } else { y += thick; h -= thick }
    }
    return out
  }

  window.StrataTree = { mount }
})()
