// Strata - the shell. The location hash holds the state: u (the pasted URL) and each view's own settings, so a view
// can be shared as a link. A new u resolves the URL against GitHub and mounts the file view or the tree view.
(function () {
  'use strict'
  const { $, $$, el } = StrataUI
  const S = StrataSource
  const view = $('#view')
  let current = null, ctrl = null

  // ---------- the hash ----------
  const params = () => Object.fromEntries(new URLSearchParams(location.hash.slice(1)))
  const tidy = (s) => s.replace(/%2F/g, '/').replace(/%3A/g, ':')
  function write(p, push) {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries(p)) if (v != null && v !== '' && v !== false) q.set(k, v === true ? '1' : v)
    const h = '#' + tidy(q.toString())
    if (push) location.hash = h
    else history.replaceState(null, '', h)
  }
  const ctx = {
    get: params,
    set(patch, push) { write(Object.assign(params(), patch), push) },
    open(url, extra) { write(Object.assign({ u: url }, extra || {}), true) },
  }

  // ---------- token and rate ----------
  const keyBtn = $('#key-btn'), pop = $('#key-pop'), tokIn = $('#token')
  let token = ''
  try { token = localStorage.getItem('strata.token') || '' } catch { /* storage blocked */ }
  S.setToken(token)
  keyBtn.classList.toggle('on', !!token)
  const closePop = () => { pop.hidden = true; keyBtn.setAttribute('aria-expanded', 'false') }
  keyBtn.addEventListener('click', () => {
    const open = pop.hidden
    pop.hidden = !open; keyBtn.setAttribute('aria-expanded', String(open))
    if (open) { tokIn.value = token; tokIn.focus() }
  })
  function saveToken(t) {
    token = t.trim(); S.setToken(token)
    try { if (token) localStorage.setItem('strata.token', token); else localStorage.removeItem('strata.token') } catch { /* storage blocked */ }
    keyBtn.classList.toggle('on', !!token)
    closePop()
    if (current) { current = null; route() }
  }
  pop.addEventListener('submit', (e) => { e.preventDefault(); saveToken(tokIn.value) })
  $('#token-clear').addEventListener('click', () => saveToken(''))
  document.addEventListener('click', (e) => { if (!pop.hidden && !e.target.closest('.key')) closePop() })
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closePop(); keyBtn.focus() } })
  S.onRate((r) => {
    const wrap = $('#rate-wrap'), rate = $('#rate'), tip = $('#rate-tip')
    const rem = StrataUI.num.format(r.remaining), lim = StrataUI.num.format(r.limit)
    const reset = new Date(r.reset).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    wrap.hidden = false
    rate.textContent = rem + ' / ' + lim
    rate.classList.toggle('low', r.remaining < Math.max(20, r.limit * 0.05))
    const hint = r.limit <= 60
      ? 'Unauthenticated GitHub requests are capped at 60/hr. Add a personal token for 5,000/hr.'
      : 'Using your GitHub token (' + lim + ' requests/hr).'
    tip.replaceChildren(
      el('strong', { text: 'GitHub API quota' }),
      el('p', { text: rem + ' of ' + lim + ' requests remaining this hour. Resets at ' + reset + '.' }),
      el('p', { class: 'rate-hint', text: hint })
    )
  })

  // ---------- recent ----------
  const recentKey = 'strata.recent'
  function recent() { try { return JSON.parse(localStorage.getItem(recentKey)) || [] } catch { return [] } }
  function remember(u, kind, label) {
    const list = [{ u, kind, label }].concat(recent().filter((x) => x.label !== label)).slice(0, 6)
    try { localStorage.setItem(recentKey, JSON.stringify(list)) } catch { /* storage blocked */ }
  }
  function drawRecent() {
    $('#recent').replaceChildren(...recent().map((x) => el('a', { href: '#u=' + tidy(encodeURIComponent(x.u)) },
      [el('em', { text: x.kind === 'file' ? 'File' : 'Folder' }), el('span', { text: x.label })])))
  }

  // ---------- forms ----------
  $$('form.go').forEach((f) => f.addEventListener('submit', (e) => {
    e.preventDefault()
    const u = f.u.value.trim()
    if (!u) return
    if (!S.parse(u)) return fail('This is not a GitHub URL.')
    ctx.open(u)
  }))
  function fail(msg) {
    if (document.body.classList.contains('home')) {
      const e = $('#home-err'); e.textContent = msg; e.hidden = false
    } else view.replaceChildren(el('div', { class: 'wrap' }, el('p', { class: 'empty', text: msg })))
  }
  function loading(text, p) {
    const n = el('div', { class: 'wrap' }, el('p', { class: 'loading', text }))
    if (p != null) n.firstChild.style.setProperty('--p', Math.round(p * 100) + '%')
    return n
  }

  // ---------- routing ----------
  async function route() {
    const p = params()
    const u = p.u || ''
    $$('form.go input').forEach((i) => { if (document.activeElement !== i) i.value = u })
    if (!u) {
      document.body.classList.add('home'); current = null; view.replaceChildren(); drawRecent()
      document.title = 'Strata'
      return
    }
    if (u === current) return                     // only the view's own settings changed
    current = u
    $('#home-err').hidden = true
    const t = S.parse(u)
    if (!t) { document.body.classList.add('home'); drawRecent(); return fail('This is not a GitHub URL.') }
    document.body.classList.remove('home')
    if (ctrl) ctrl.abort()
    ctrl = new AbortController()
    const signal = ctrl.signal
    view.replaceChildren(loading('Resolving'))
    window.scrollTo(0, 0)
    try {
      const r = await S.resolve(t, signal)
      let kind = r.kind, entries = null
      if (kind !== 'file') {
        view.replaceChildren(loading('Reading the tree'))
        const tr = await S.tree(r, signal)
        entries = tr.entries
        const hit = r.path && entries.find((e) => e.path === r.path)
        if (hit && hit.type === 'blob') kind = 'file'
        else if (r.path && !hit) throw new S.GitHubError(404, 'No file or folder at ' + r.path + '.')
        r.truncated = tr.truncated
      }
      const label = r.owner + '/' + r.repo + (r.path ? '/' + r.path : '')
      document.title = (r.path ? r.path.split('/').pop() : r.repo) + ' · Strata'
      remember(u, kind, label)
      const mctx = Object.assign({ signal, loading }, ctx)
      if (kind === 'file') await StrataFile.mount(view, r, mctx)
      else await StrataTree.mount(view, r, entries, mctx)
    } catch (e) {
      if (e.name === 'AbortError') return
      console.error(e)
      current = null
      fail(e.message || 'Something went wrong.')
    }
  }
  addEventListener('hashchange', route)
  addEventListener('keydown', (e) => {
    if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $('.bar-top .go input').focus() }
  })
  route()
})()
