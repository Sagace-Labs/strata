# Strata

Paste the URL of a file on GitHub and see every version of it at once; paste a repository or a folder and see where
its documentation is.

A static web page: HTML, CSS and plain scripts, no backend, no build, no dependency. The browser reads GitHub's API
directly, with the viewer's own token for private repositories.

## Run

```powershell
python -m http.server 4174 --directory .
```

Then open `http://localhost:4174/`. Tests of the parts that need no browser:

```powershell
node --test tests/
```

## Use

| Pasted | Opens |
| --- | --- |
| `github.com/o/r/blob/<ref>/<path>`, a `blame` or `commits` URL, a `raw.githubusercontent.com` URL | The history of the file |
| `github.com/o/r`, `github.com/o/r/tree/<ref>/<path>`, `o/r` | The documentation map of the repository or folder |

**A file** is read at every commit that touched it, renames followed, up to the 300 most recent.

- *Strata*: the file's lines stacked by the version that wrote them, oldest at the bottom; the dashed line is the
  documentation. Below, every version with its code and documentation edits. A click opens the version in *Step*.
- *Side by side*: every version in a column, oldest on the left. New lines are marked, removed lines are red ticks,
  and hovering a line lights the same line in every version.
- *Step*: one version as a diff against the previous one, scrubbed on the profile of the file or with ← and →.
- *Docs* folds the code down to its definitions and the line each comment documents, counts only documentation in the
  strata and keeps the versions that changed documentation. *Changes* folds what a version left untouched.

**A folder** is read file by file, up to 1,500 text files. The treemap sizes each file by its lines (or its
documentation lines) and colours it by the share of its lines that are documentation; a folder opens in place, a file
opens its history. *Code* leaves out the prose files (Markdown, reStructuredText, text) to look only at the
documentation written inside the code.

The URL of the page holds the view, so a view can be shared as a link.

## Token

Without a token GitHub allows 60 requests an hour, enough for a short history or a small folder, and public
repositories only. With a fine-grained personal access token (read-only *Contents* and *Metadata* on the repositories
to read) the limit is 5,000 an hour. The token stays in the viewer's browser (`localStorage`) and goes only to
`api.github.com`. Contents at a commit, blobs and logs never change, so they are kept in IndexedDB: opening a file a
second time costs two requests.

## What counts as documentation

`assets/core/lang.js` scans each file once with the comment and string syntax of its language:

- comment lines, block comments and Python docstrings are documentation; a line of code ending in a comment is code,
  with its comment coloured as documentation;
- every line of Markdown, reStructuredText, AsciiDoc and text files is documentation;
- JSON, CSV, lockfiles and SVG are data and count neither way; licences, vendored folders, generated files and binaries
  are not read.

The share of documentation is documentation lines over documentation and code lines, blank lines left out.

## Files

| Path | Holds |
| --- | --- |
| `index.html` | The shell: the bar (the hero at home), the view |
| `assets/app.css` | Tokens, ramps and every style |
| `assets/app.js` | The hash state, the token, recent URLs, routing to a view |
| `assets/core/source.js` | URL parsing, GitHub reads, the IndexedDB cache |
| `assets/core/lang.js` | Line kinds, definitions, folding |
| `assets/core/diff.js` | Myers line diff, the lineage of each line through the versions |
| `assets/views/file.js` | Strata, Side by side, Step |
| `assets/views/tree.js` | The treemap and the folder list |
| `assets/ui.js` | Element helpers, dates, colour ramps from the tokens, the tooltip |
| `assets/field.js` | The hero: layers in section, folded and faulted |

## Deploy

Serve the folder from any static host (GitHub Pages, Netlify, an S3 bucket, nginx). The page needs no build step and
reaches only `api.github.com` and Google Fonts.

## Design

Playfair Display for titles and figures, Geist for interface text, Geist Mono for metadata and code, square corners
with 6px diagonal registration marks, 1px hairlines on warm archival paper, and deep botanical ink plates for the
figures. The strata run from deep teal-slate (oldest) through verdigris and sky to ochre (newest); documentation
density runs from deep ink through sky to ochre.
