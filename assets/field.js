// Strata - the hero: sedimentary layers seen in section. Each layer is a hairline whose relief is a sum of slow waves;
// layers lower down are older and fold more. A fault crosses the section and offsets the layers on one side. The
// section drifts slowly sideways while the page is at home.
(function () {
  'use strict'
  const canvas = document.querySelector('.field')
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  const css = getComputedStyle(document.documentElement)
  const tok = (n) => css.getPropertyValue(n).trim()
  const MESH = tok('--mesh'), SKY = tok('--sky-deep'), OCHRE = tok('--ochre'), CORAL = tok('--coral')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const LAYERS = 34
  const waves = Array.from({ length: LAYERS }, (_, i) => {
    const age = i / (LAYERS - 1)
    return [0, 1, 2].map((k) => ({ f: 0.0068 * (k + 1) * (1 + 0.35 * Math.sin(i * 0.9 + k)), a: (10 + 46 * age * age) / (k + 1.2), p: i * 0.21 + k * 2.1 }))
  })
  let W = 0, H = 0, dpr = 1, t0 = performance.now(), raf = 0

  function size() {
    dpr = Math.min(2, window.devicePixelRatio || 1)
    W = canvas.clientWidth; H = canvas.clientHeight
    canvas.width = W * dpr; canvas.height = H * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  function frame(now) {
    const t = reduced ? 0 : (now - t0) / 1000
    ctx.clearRect(0, 0, W, H)
    const top = H * 0.08, bottom = H * 1.02
    const fault = W * 0.68 + Math.sin(t * 0.05) * 10
    for (let i = 0; i < LAYERS; i++) {
      const base = top + (bottom - top) * Math.pow(i / (LAYERS - 1), 0.85)
      const special = i === 9 ? SKY : i === 20 ? OCHRE : i === 27 ? CORAL : null
      ctx.strokeStyle = special || MESH
      ctx.globalAlpha = special ? (special === CORAL ? 0.42 : 0.62) : 0.07 + 0.13 * (i / LAYERS)
      ctx.lineWidth = special ? 1.15 : 0.8
      ctx.beginPath()
      for (let x = -10; x <= W + 10; x += 6) {
        let y = base
        for (const w of waves[i]) y += w.a * Math.sin((x + t * 9) * w.f + w.p)
        if (x > fault + (base - H / 2) * 0.18) y += 22 + i * 0.6
        if (x === -10) ctx.moveTo(x, y); else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    if (!reduced && document.body.classList.contains('home')) raf = requestAnimationFrame(frame)
    else raf = 0
  }
  function start() { if (!raf) raf = requestAnimationFrame(frame) }
  size(); start()
  addEventListener('resize', () => { size(); start() })
  new MutationObserver(start).observe(document.body, { attributes: true, attributeFilter: ['class'] })
})()
