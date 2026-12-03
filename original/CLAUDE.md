# Strata

A static web page: no backend, no build, no script from a CDN. Fonts come from Google Fonts; the only other host the
page reaches is `api.github.com`. What the app shows, how documentation is counted, and the run and deploy steps are in
`README.md`.

## Code

- Plain scripts loaded in order by `index.html`, each an IIFE that sets one global: `StrataLang`, `StrataDiff`,
  `StrataSource` (`assets/core/`, also loaded by the Node tests), `StrataUI`, `StrataFile`, `StrataTree`.
- `assets/core/` has no DOM: keep it so, and cover a change there in `tests/core.test.mjs` (`node --test tests/`).
- State lives in the location hash (`u`, then `v docs chg at` for a file, `dir size sort only` for a folder);
  `ctx.set` writes it without reloading, a new `u` mounts a view.
- A new language is a family in `FAMILIES` and its extensions in `lang.js`, with its definitions in `ANCHORS`.
- GitHub reads go through `gh()` in `source.js`. Anything keyed by a commit or blob sha is immutable and goes through
  `cached()`.

## Rules

- Colours only from the tokens at the top of `assets/app.css`; the scripts read the ramps from here.
- No explanatory text in the interface. Titles and labels are a word or two.
- Everything animated has a still state under `prefers-reduced-motion`.
- The token never leaves the browser except in the `Authorization` header to `api.github.com`.
