// Strata - small helpers shared by the views: elements, dates, colour ramps read from the CSS tokens, a tooltip.
(function (root) {
  'use strict'
  const SVGNS = 'http://www.w3.org/2000/svg'
  const $ = (s, r = document) => r.querySelector(s)
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s))
  function el(tag, props = {}, kids = []) {
    const n = document.createElement(tag)
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue
      if (k === 'text') n.textContent = v
      else if (k === 'on') for (const [e, f] of Object.entries(v)) n.addEventListener(e, f)
      else n.setAttribute(k, v === true ? '' : v)
    }
    for (const c of [].concat(kids)) if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c)
    return n
  }
  function svg(tag, attrs = {}, text) {
    const n = document.createElementNS(SVGNS, tag)
    for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v)
    if (text != null) n.textContent = text
    return n
  }
  const dShort = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: '2-digit' })
  const dMonth = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric' })
  const dLong = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
  const num = new Intl.NumberFormat('en')
  const pct = (x) => Math.round(x * 100) + '%'
  const title = (msg) => (msg || '').split('\n')[0]

  // A ramp through the colours of CSS tokens, sampled at t in [0, 1].
  function ramp(names) {
    const css = getComputedStyle(document.documentElement)
    const stops = names.map((n) => {
      const h = css.getPropertyValue(n).trim().replace('#', '')
      return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
    })
    const f = (t) => {
      t = Math.max(0, Math.min(1, t)) * (stops.length - 1)
      const i = Math.min(stops.length - 2, Math.floor(t)), u = t - i
      const c = stops[i].map((a, j) => Math.round(a + (stops[i + 1][j] - a) * u))
      return 'rgb(' + c.join(',') + ')'
    }
    f.css = 'linear-gradient(90deg,' + names.map((n) => 'var(' + n + ')').join(',') + ')'
    f.light = (t) => t > 0.62   // light enough for dark text
    return f
  }

  // A tooltip in a positioned host, kept inside it.
  function tip(host) {
    const t = el('div', { class: 'tip', role: 'status' })
    host.appendChild(t)
    return {
      show(html, x, y) {
        t.replaceChildren(...html)
        t.classList.add('on')
        const W = host.clientWidth, w = t.offsetWidth, h = t.offsetHeight
        let left = x + 16, top = y + 16
        if (left + w > W - 8) left = x - w - 16
        if (top + h > host.clientHeight + 40) top = y - h - 16
        t.style.left = Math.max(8, left) + 'px'; t.style.top = Math.max(8, top) + 'px'
      },
      hide() { t.classList.remove('on') },
    }
  }
  const delta = (a, r, cls = '') => el('span', { class: 'dl ' + cls + (a || r ? '' : ' zero') }, [el('span', { class: 'a', text: '+' + a }), ' ', el('span', { class: 'r', text: '−' + r })])

  root.StrataUI = { $, $$, el, svg, dShort, dMonth, dLong, num, pct, title, ramp, tip, delta }
})(window)
