// Strata - GitHub as the source: what a pasted URL points to, and the reads behind each view.
//
// parse(url) understands github.com blob, tree, blame and commits URLs, raw.githubusercontent.com URLs, "owner/repo"
// and "owner/repo/path". resolve() then splits a "ref/path" tail with the API, since branch names may contain slashes.
//
// Reads go to api.github.com from the browser, with the viewer's token when one is set. File contents at a commit and
// blobs never change, so they are kept in IndexedDB: a second look at the same history costs only the commit list.
(function (root) {
  'use strict'
  const API = 'https://api.github.com'
  const MAX_VERSIONS = 300
  const MAX_FILES = 1500

  function parse(input) {
    let s = String(input || '').trim()
    if (!s) return null
    s = s.replace(/^git@github\.com:/, 'https://github.com/').replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//, 'https://github.com/')
    if (!/^https?:\/\//.test(s)) {
      if (!/^[\w.-]+\/[\w.-]+(\/.*)?$/.test(s)) return null
      s = 'https://github.com/' + s
    }
    let u
    try { u = new URL(s) } catch { return null }
    const seg = u.pathname.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p) } catch { return p } })
    if (u.hostname === 'raw.githubusercontent.com') {
      if (seg.length < 4) return null
      const tail = seg[2] === 'refs' && seg[3] === 'heads' ? seg.slice(4) : seg.slice(2)
      return { owner: seg[0], repo: seg[1], kind: 'file', tail }
    }
    if (u.hostname !== 'github.com' || seg.length < 2) return null
    const owner = seg[0], repo = seg[1].replace(/\.git$/, '')
    const mode = seg[2]
    if (mode === 'blob' || mode === 'blame' || mode === 'commits' || mode === 'edit') {
      if (seg.length < 4) return null
      return { owner, repo, kind: mode === 'commits' && seg.length === 4 ? 'tree' : 'file', tail: seg.slice(3) }
    }
    if (mode === 'tree') return { owner, repo, kind: 'tree', tail: seg.slice(3) }
    if (!mode) return { owner, repo, kind: 'tree', tail: [] }
    // owner/repo/some/path: a path on the default branch, file or folder decided by the tree
    return { owner, repo, kind: 'auto', tail: seg.slice(2), defaultRef: true }
  }

  // ---------- the client ----------
  const state = { token: '', rate: null, listeners: new Set() }
  function setToken(t) { state.token = (t || '').trim() }
  function onRate(fn) { state.listeners.add(fn) }

  class GitHubError extends Error {
    constructor(status, message, reset) { super(message); this.status = status; this.reset = reset }
  }

  async function gh(path, accept = 'application/vnd.github+json', signal) {
    const headers = { Accept: accept }
    if (state.token) headers.Authorization = 'Bearer ' + state.token
    let res
    try { res = await fetch(API + path, { headers, signal }) } catch (e) {
      if (e.name === 'AbortError') throw e
      throw new GitHubError(0, 'GitHub cannot be reached.')
    }
    const remaining = res.headers.get('x-ratelimit-remaining'), limit = res.headers.get('x-ratelimit-limit')
    if (remaining !== null) {
      state.rate = { remaining: +remaining, limit: +limit, reset: +res.headers.get('x-ratelimit-reset') * 1000 }
      state.listeners.forEach((fn) => fn(state.rate))
    }
    if (!res.ok) {
      let msg = ''
      try { msg = (await res.json()).message || '' } catch { /* body not JSON */ }
      if ((res.status === 403 || res.status === 429) && (remaining === '0' || /rate limit/i.test(msg))) {
        const reset = new Date(+res.headers.get('x-ratelimit-reset') * 1000)
        throw new GitHubError(429, 'GitHub rate limit reached until ' + reset.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '.', reset)
      }
      if (res.status === 404) throw new GitHubError(404, state.token ? 'Not found, or not visible with this token.' : 'Not found. A private repository needs a token.')
      if (res.status === 401) throw new GitHubError(401, 'The token was refused.')
      throw new GitHubError(res.status, msg || 'GitHub answered ' + res.status + '.')
    }
    return accept.includes('raw') || accept.includes('sha') ? res.text() : res.json()
  }

  // ---------- an immutable cache in IndexedDB ----------
  let dbp = null
  function db() {
    if (dbp) return dbp
    dbp = new Promise((ok) => {
      try {
        const r = indexedDB.open('strata', 1)
        r.onupgradeneeded = () => r.result.createObjectStore('blobs')
        r.onsuccess = () => ok(r.result)
        r.onerror = () => ok(null)
      } catch { ok(null) }
    })
    return dbp
  }
  async function cached(key, load) {
    const d = await db()
    if (d) {
      const hit = await new Promise((ok) => {
        try {
          const q = d.transaction('blobs').objectStore('blobs').get(key)
          q.onsuccess = () => ok(q.result); q.onerror = () => ok(undefined)
        } catch { ok(undefined) }
      })
      if (hit !== undefined) return hit
    }
    const v = await load()
    if (d) try { d.transaction('blobs', 'readwrite').objectStore('blobs').put(v, key) } catch { /* quota: keep going */ }
    return v
  }

  const enc = (p) => p.split('/').map(encodeURIComponent).join('/')
  const repoPath = (t) => '/repos/' + encodeURIComponent(t.owner) + '/' + encodeURIComponent(t.repo)

  // Splits tail into ref + path. A tail of one segment is a ref; otherwise the longest prefix GitHub knows as a ref.
  async function resolve(t, signal) {
    const info = await gh(repoPath(t), undefined, signal)
    const out = { owner: info.owner.login, repo: info.name, private: info.private, defaultBranch: info.default_branch, kind: t.kind }
    let ref = null, rest = t.tail
    if (t.defaultRef || !t.tail.length) ref = info.default_branch
    else {
      for (let i = 1; i <= Math.min(t.tail.length, 6); i++) {
        const cand = t.tail.slice(0, i).join('/')
        try {
          out.sha = (await gh(repoPath(t) + '/commits/' + enc(cand), 'application/vnd.github.sha', signal)).trim()
          ref = cand; rest = t.tail.slice(i); break
        } catch (e) { if (e.status !== 404 && e.status !== 422) throw e }
      }
      if (!ref) throw new GitHubError(404, 'No branch, tag or commit matches this URL.')
    }
    if (t.defaultRef || !t.tail.length) {
      out.sha = (await gh(repoPath(t) + '/commits/' + enc(ref), 'application/vnd.github.sha', signal)).trim()
      rest = t.tail
    }
    out.ref = ref
    out.path = rest.join('/')
    return out
  }

  // ---------- file history ----------
  // The commits that touched a path, newest first, following renames. Each: { sha, path, date, author, message, url }
  // The log under a resolved commit never changes, so it is cached like the contents.
  function commits(r, onProgress, signal) {
    return cached(r.owner + '/' + r.repo + '@' + r.sha + ':log:' + r.path, () => readLog(r, onProgress, signal))
  }
  async function readLog(r, onProgress, signal) {
    const out = []
    let path = r.path, from = r.sha
    for (let hop = 0; hop < 8 && path; hop++) {
      let page = 1, last = null
      while (out.length < MAX_VERSIONS) {
        const q = '?sha=' + encodeURIComponent(from) + '&path=' + encodeURIComponent(path) + '&per_page=100&page=' + page
        const list = await gh(repoPath(r) + '/commits' + q, undefined, signal)
        for (const c of list) {
          if (out.length >= MAX_VERSIONS) break
          out.push({
            sha: c.sha, path,
            date: c.commit.author?.date || c.commit.committer?.date,
            author: c.author?.login || c.commit.author?.name || '',
            name: c.commit.author?.name || '',
            message: c.commit.message || '',
            url: c.html_url,
            parent: c.parents?.[0]?.sha || null,
          })
          last = c
        }
        onProgress && onProgress(out.length)
        if (list.length < 100) break
        page++
      }
      if (!last || out.length >= MAX_VERSIONS || !last.parents?.length) break
      // was the oldest commit a rename? then continue with the previous name from its parent
      const detail = await gh(repoPath(r) + '/commits/' + last.sha, undefined, signal)
      const f = (detail.files || []).find((x) => x.filename === path && x.status === 'renamed')
      if (!f) break
      path = f.previous_filename; from = last.parents[0].sha
    }
    return { list: out, capped: out.length >= MAX_VERSIONS }
  }

  async function contentAt(r, sha, path, signal) {
    return cached(r.owner + '/' + r.repo + '@' + sha + ':' + path, () =>
      gh(repoPath(r) + '/contents/' + enc(path) + '?ref=' + sha, 'application/vnd.github.raw', signal)
        .catch((e) => { if (e.status === 404) return null; throw e }))
  }

  // ---------- trees ----------
  async function tree(r, signal) {
    const t = await gh(repoPath(r) + '/git/trees/' + r.sha + '?recursive=1', undefined, signal)
    return { entries: t.tree, truncated: !!t.truncated }
  }
  async function blob(r, sha, signal) {
    return cached(r.owner + '/' + r.repo + '#' + sha, () => gh(repoPath(r) + '/git/blobs/' + sha, 'application/vnd.github.raw', signal))
  }

  // Runs fn over items, 'width' at a time, in order of the list.
  async function pool(items, width, fn) {
    let next = 0
    const run = async () => { while (next < items.length) { const k = next++; await fn(items[k], k) } }
    await Promise.all(Array.from({ length: Math.min(width, items.length) }, run))
  }

  root.StrataSource = {
    parse, resolve, commits, contentAt, tree, blob, pool, setToken, onRate, GitHubError,
    rate: () => state.rate, MAX_VERSIONS, MAX_FILES,
    webUrl: (r, kind, path, ref) => 'https://github.com/' + r.owner + '/' + r.repo + '/' + kind + '/' + (ref || r.ref) + (path ? '/' + enc(path) : ''),
  }
})(typeof window !== 'undefined' ? window : globalThis)
