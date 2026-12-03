// Strata - line diffs and the lineage of each line through the versions of a file.
//
// diff(a, b) is Myers' O(ND) diff on lines, after trimming the common head and tail. It returns, for every line of b,
// the index of the same line in a (or -1 when the line is new), and for every line of a, whether it survives.
//
// history(versions) walks the versions oldest first. Each line gets a lineage id that it keeps while it survives and
// the index of the version in which it was born. The strata chart stacks versions by birth; the columns use the
// lineage id to light the same line in every version.
(function (root) {
  'use strict'
  const MAX_D = 2500   // beyond this many edits, the middle of the file is treated as rewritten

  function diff(a, b) {
    const ids = new Map()
    const id = (s) => { let v = ids.get(s); if (v === undefined) { v = ids.size; ids.set(s, v) } return v }
    const A = Int32Array.from(a, id), B = Int32Array.from(b, id)
    const n = A.length, m = B.length
    const fromA = new Int32Array(m).fill(-1)   // b index -> a index
    const keptA = new Uint8Array(n)
    let s = 0
    while (s < n && s < m && A[s] === B[s]) { fromA[s] = s; keptA[s] = 1; s++ }
    let e = 0
    while (e < n - s && e < m - s && A[n - 1 - e] === B[m - 1 - e]) { fromA[m - 1 - e] = n - 1 - e; keptA[n - 1 - e] = 1; e++ }
    const N = n - s - e, M = m - s - e
    if (N === 0 || M === 0) return { fromA, keptA }
    const snakes = myers(A, s, N, B, s, M)
    for (const [x, y] of snakes) { fromA[s + y] = s + x; keptA[s + x] = 1 }
    return { fromA, keptA }
  }

  // Returns the matched pairs [x, y] (offsets in the middle sections), or none when the edit distance exceeds MAX_D.
  function myers(A, a0, N, B, b0, M) {
    const max = Math.min(N + M, MAX_D)
    const off = max + 1
    const V = new Int32Array(2 * max + 3)
    const trace = []
    let found = -1
    for (let d = 0; d <= max; d++) {
      trace.push(V.slice(off - d - 1, off + d + 2))
      for (let k = -d; k <= d; k += 2) {
        let x = (k === -d || (k !== d && V[off + k - 1] < V[off + k + 1])) ? V[off + k + 1] : V[off + k - 1] + 1
        let y = x - k
        while (x < N && y < M && A[a0 + x] === B[b0 + y]) { x++; y++ }
        V[off + k] = x
        if (x >= N && y >= M) { found = d; break }
      }
      if (found >= 0) break
    }
    if (found < 0) return []
    // walk back through the trace
    const pairs = []
    let x = N, y = M
    for (let d = found; d > 0; d--) {
      const v = trace[d]            // V before step d, for k in [-d-1, d+1]
      const at = (k) => v[k + d + 1]
      const k = x - y
      const prevK = (k === -d || (k !== d && at(k - 1) < at(k + 1))) ? k + 1 : k - 1
      const prevX = at(prevK), prevY = prevX - prevK
      while (x > prevX && y > prevY) { x--; y--; pairs.push([x, y]) }
      x = prevX; y = prevY
    }
    while (x > 0 && y > 0) { x--; y--; pairs.push([x, y]) }
    return pairs
  }

  // versions: [{ lines, kinds }] oldest first. Adds to each version:
  //   born[i], lid[i]   birth version and lineage id of line i
  //   added, removed    lines added and removed against the previous version, split { doc, code }
  //   gone              [{ at, n, doc }]: n lines of the previous version removed just before line 'at'
  //   prevOf[i]         index of line i in the previous version, or -1
  function history(versions) {
    let next = 0
    versions.forEach((v, k) => {
      const n = v.lines.length
      v.born = new Int32Array(n); v.lid = new Int32Array(n)
      v.added = { doc: 0, code: 0 }; v.removed = { doc: 0, code: 0 }; v.gone = []
      if (k === 0) {
        v.prevOf = new Int32Array(n).fill(-1)
        for (let i = 0; i < n; i++) { v.born[i] = 0; v.lid[i] = next++; tally(v.added, v.kinds[i]) }
        return
      }
      const p = versions[k - 1]
      const { fromA, keptA } = diff(p.lines, v.lines)
      v.prevOf = fromA
      for (let i = 0; i < n; i++) {
        const j = fromA[i]
        if (j >= 0) { v.born[i] = p.born[j]; v.lid[i] = p.lid[j] }
        else { v.born[i] = k; v.lid[i] = next++; tally(v.added, v.kinds[i]) }
      }
      // removed lines, and where they were in the new version
      let i = 0, run = null
      for (let j = 0; j < p.lines.length; j++) {
        if (keptA[j]) {
          if (run) { v.gone.push(run); run = null }
          while (i < n && fromA[i] !== j) i++
          i++
          continue
        }
        tally(v.removed, p.kinds[j])
        if (!run) {
          let at = i
          while (at < n && fromA[at] < 0) at++
          run = { at, n: 0, doc: 0, from: j }
        }
        run.n++; if (p.kinds[j] === 'doc') run.doc++
      }
      if (run) v.gone.push(run)
    })
    return versions
  }
  function tally(t, kind) { if (kind === 'doc') t.doc++; else if (kind === 'code') t.code++ }

  // The unified rows between two versions: unchanged, added and removed lines in reading order.
  // Each row: { t: 'eq' | 'add' | 'del', v: version, i: line index in that version }
  function unified(prev, cur) {
    const rows = []
    if (!prev) { for (let i = 0; i < cur.lines.length; i++) rows.push({ t: 'add', v: cur, i }); return rows }
    let j = 0
    for (let i = 0; i < cur.lines.length; i++) {
      const pj = cur.prevOf[i]
      if (pj >= 0) {
        while (j < pj) rows.push({ t: 'del', v: prev, i: j++ })
        rows.push({ t: 'eq', v: cur, i }); j = pj + 1
      } else rows.push({ t: 'add', v: cur, i })
    }
    while (j < prev.lines.length) rows.push({ t: 'del', v: prev, i: j++ })
    return rows
  }

  root.StrataDiff = { diff, history, unified }
})(typeof window !== 'undefined' ? window : globalThis)
