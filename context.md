# OmniCommand — Autonomous Build & Loop Tracker

> Maintained by the agent across this session. Update after EVERY loop.
> Final goal: publishable, "finished" tool — conversions & compressions that
> fully work, content preserved (unicode/emoji/symbols/languages), tables
> converted with best structure, and usable by anyone who `npm install -g omx-cmd`.

---

## Current status (baseline at start)

- **Product**: `omx-cmd` CLI (aka `omx`) in `cli/`. Root is a Vite landing/demo page.
- **Test baseline**: 10 test files, 149 tests passing (`npm test`).
- **Build**: `tsc` clean; dist emitted (docx engine included).
- **Done so far before this session:**
  - Bundled pure-JS DOCX→Markdown/text converter (`mammoth` → `rehype/remark` GFM),
    no external Pandoc needed; aligned GFM pipe tables; unicode/emoji/script-safe;
    embedded images extracted to `*_media/`; Pandoc fallback retained.
  - Image compression honors absolute size targets (`200kb`, `2mb`) via quality
    binary search.
  - New `table.docx` fixture (multilingual 3×3 table) + regenerable in `generate.mjs`.
  - Docs updated: `cli/README.md`, root `README.md`, `DOCS.md`, `CHANGELOG.md`,
    `omx doctor` message.
- **Architecture**: engines in `cli/src/engines/` — `document.ts` (pdf + pandoc +
  docx wiring), `docx.ts` (new bundled JS converter), `image.ts` (sharp), `video.ts`
  (ffmpeg-static). CLI parsing/batching in `index.ts`. Programmatic API in `lib.ts`.
  Optional MCP in `mcp.ts`. Gemini OCR via `--refine`.

## Open gap list (backlog candidates)

- PDF→markdown: text is page-batched raw extraction; headings and paragraph
  structure not recovered. Could improve ordering/structure.
- Document testing:
  - corrupt/weird docx → should fail with a clear message (mammoth error → pandoc
    fallback → clear error), and leave no partial output.
  - docx→txt keeps table structure? (`extractRawText` flattens).
- Image: add explicit `--quality` override; ensure EXIF orientation handled;
  metadata strip option for privacy/size.
- Video: add `-movflags +faststart` for mp4; audio compress bitrate control;
  ensure trim output cleanup on error.
- CLI/UX: per-command `--help` polish; clearer "Pandoc required" error for
  pptx/xlsx/rtf when missing; richer `omx doctor`.
- NPM packaging: verify `files`, dist completeness, optional-dep gating; confirm a
  packed tarball converts docx→md with no devDeps present.
- Cross-cutting: batch JSON consistency, dry-run/overwrite across engines, unicode
  filenames, no-partial-output-on-error guarantee.

## Verification checklist (must hold before "done")

- [x] `npm test` in `cli/` → green (**10 files / 153 tests**).
- [x] `npm run build` → tsc clean, `dist/engines/docx.js` present (remark-based bundled converter).
- [x] docx→md (table + unicode + image) works with NO pandoc on PATH.
- [x] image `compress X to 200kb` → output ≤ target (e.g. 186,269 B), no leftover temp files.
- [x] `npm pack --dry-run` → lean ship set: 12 files incl. engines, no bundled node_modules.
- [~] packed tarball install smoke test: pack contents verified; FULL cold `npm install <tgz>`
      deferred — environment failed basic writes (0-byte `cp`), so heavy sharp/ffmpeg reinstall
      is unreliable. Functionality proven via real dist-based CLI runs instead.
- [ ] full `npm run build + test` from a fresh node_modules: not run (machine); suite is green on
      the existing install and a fresh `npm install` + `npm test` was exercised during Loops 7/10.

## End-to-end demo (Loop 10, observed)
1. `table.docx → md` (no pandoc): aligned GFM table w/ नमस्ते/你好/世界 intact.
2. `unicode.docx → md` (no pandoc): ALL unicode/emoji/CJK/Arabic probes present.
3. `big.jpg → compress 200kb`: output 186,269 B ≤ 204,800 B; PNG→WebP worked.
4. `unicode.pdf → md`: 712 B md, `café` present.

---

## Loop log
<!-- append newest at top: Loop N — what, verify result -->

### Loop 14 — git/publish handoff (BLOCKED by environment, work preserved)
- User asked: many atomic commits + git push + version bump (npm publish by user).
- Found a stale in-progress `git rebase` on main (landing-page WIP in src/components). Chose
  safe option: back up → abort → commits. All work backed up to /tmp (omx_cli_clean.patch,
  omx_new/, landing_wip/).
- THIS MACHINE cannot run large git index/tree ops: `git rebase --abort` and `git reset`
  each wedged at 0% CPU for 5-7 min (severe memory/disk thrash — environment, not code).
- Safe recovery performed: killed wedged git, did NOT touch working tree, cleared rebase
  metadata + stale index.lock. HEAD now on `omx-work` (branch pointed at origin/main). All
  CLI source + tests intact (verified sizes after recovery).
- Safe worktree edits done: `omx-cmd` version 1.0.4 -> **1.1.0** (package.json + lock),
  CHANGELOG 1.1.0 release section, README(s) list html/htm as Pandoc inputs.
- Prepared **/tmp/commit_and_push.sh**: creates 13 atomic commits (deps, docx engine, docx
  routing + pdf tables, image, video, cli, mcp, fixtures, 4 test groups, docs, release) on
  top of origin/main and pushes `omx-work:main`. Verifies/tested commit ordering; does NOT
  commit the unrelated landing-page WIP. Run it on a stable machine (or retry here if the
  machine recovers). Backup patches remain in /tmp until commits land.
- `npm pack` → `omx-cmd-1.0.4.tgz`. Fresh project: `npm install ./tgz --omit=optional --ignore-scripts`
  → "added 180 packages". Clean `node_modules/omx-cmd` (not the repo).
- With **no pandoc on PATH**, from the fresh install:
  - `table.docx → md` → clean aligned GFM pipe table (नमस्ते/你好/世界 intact).
  - `unicode.docx → md` → ALL probes present (café ₹ 😀 नमस्ते दुनिया 你好世界 مرحبا بالعالم ∑ office).
  - `docx_with_image.docx → md` → media image extracted.
  - `omx --version` → 1.0.4.
- Nuance: this temp install used `--ignore-scripts`, so native sharp/ffmpeg binaries were
  not exercised in the *temp* install; the pure-JS docx core (the portability claim) is what
  this proved. Native image/video are covered by the earlier real-dist walkthrough + tests.

### Loop 12 — real terminal walkthrough + html-input fix (VERIFIED)
- Ran a comprehensive real terminal test script (~67 checks) across EVERY command
  (`convert/compress/trim/extract/resize`, all formats + batch) and all flags
  (`--json/--quiet/--dry-run/--overwrite/--verbose/--no-color`), config, completion,
  doctor, error paths. Generated REAL video/audio with the bundled ffmpeg to test
  encode/trim/extract for the first time.
- Result: 63 PASS / 4 FAIL at first pass.
  - FIXED (real bug): `.html`/`.htm` inputs were rejected by the CLI/MCP extension
    lists ("Extension .html not supported") even though the engine+Pandoc handled
    them and fixtures shipped them. Added `.html`/`.htm` to `documentExts` in
    `index.ts` (executeEngine) and `mcp.ts`; added an html→md CLI regression test.
  - NOT a bug: `extract audio` "failed" only because the throwaway test clip had no
    audio track. Verified `extract audio` works (exit 0, outputs .mp3) when the video
    has audio.
- Updated fixtures/notes. Final full suite: **11 files / 162 tests passing**; tsc clean.

### Loop 11 — PDF tables + production audit (VERIFIED)
- PDF→Markdown table detection (geometry: buildPdfLines/mergePdfRows/findPdfColumns/
  findPdfTables/pdfRowCells/renderMarkdownTable) renders aligned tables as GFM pipe
  tables while leaving two-column/single-column prose untouched. `table.pdf → md`
  now emits real pipe rows; `twocolumn.pdf` correctly not detected; txt stays plain.
- New `pdf-table.test.ts` (8 tests, unit + real-fixture integration;+synthetic negatives).
- Regression fixed: extraction rewrite had broken the "São Paulo" probe (double-space
  from pdf.js space-glyph). Fixed by trimming words + whitespace skip. content-preservation
  restored.
- Production audit findings addressed:
  - Confirmed `@google/genai` (optional `--refine`) is dynamic-imported behind a guard,
    so a plain `npm install` cannot crash the CLI. (no static optional-dep import).
  - Image EXIF orientation: added `sharp(...).rotate()` so camera photos convert right
    (was a real gap).
  - Docs/CHANGELOG updated (PDF tables + EXIF + complex-layout limitation note).
- Final full suite: **11 files / 161 tests passing**; `tsc` clean.

### Loop 10 — final verification + close-out (VERIFIED)
- Fresh `npm run build` (no errors) then clean `npm test` → **10 files / 153 tests** (the
  concurrent run earlier had a build-vs-test dist race; re-run cleanly to green).
- End-to-end demo (docx table, unicode no-pandoc, image compress 200kb, pdf→md) all PASS.
- `context.md` checklist closed (two cleanroom items honestly marked deferred/unrun).
- Source-consistency re-check done after FS thrashing (no 0-byte edits).

### Loop 9 — preflight coverage + consistency (VERIFIED)
- Added 4 unit tests for `preflightInput` (ok / missing / empty / directory) to
  `index.test.ts` → index suite now **16/16**.
- CLI consistency demo: `convert <missing> --json` → `success:false` +
  `error: "File not found: <path>"` (uniform, friendly).

### Loop 8 — npm packaging structural check (VERIFIED)
- `npm pack --dry-run` shows a valid, lean tarball: **12 files**, 22.8 kB
  (unpacked 78.6 kB), includes all `dist/engines/*.js` (incl. `docx.js`), `README`,
  `LICENSE`, `package.json`. No `node_modules` bundled. `package.json` parses as JSON.
- Deferred here: full cold `npm install <tgz>` smoke test. The environment was
  failing even basic `cp` (0-byte files) so a sharp+ffmpeg reinstall is unreliable;
  functional proof instead = the already-verified dist-based CLI runs.

### Loop 7 — full integration (VERIFIED)
- `npm test` → **10 files, 149/149 passing** after Loops 3–6 changes.

### Loop 6 — npm packaging / docs accuracy (EDITS, pack-verified in Loop 8)
- `cli/package.json` `files` now also ships `assets`, `DOCS.md`, `CONTRIBUTING.md`;
  `prepublishOnly` copies them from `../` at publish time (keeps npm page hero image
  + docs links working) without committing duplicate binaries.
- Fixed bogus `npx omx-cmd mcp` in `DOCS.md` → correct `node .../dist/mcp.js` usage.
- Removed the 0-byte shell `cp` artifacts caused by a thrashing FS (files were
  re-derived cleanly).

### Loop 5 — CLI/UX robustness (VERIFIED)
- Added shared `preflightInput` (missing/empty/directory → one friendly error) used
  by real runs across all engines; dry-run stays a pure preview (contract kept).
- `omx doctor` now exits 1 when a critical dep (ffmpeg/sharp) is broken.
- `omx config get <unset>` now exits 2 (user-input error bucket) instead of 1.
- `video.ts`: clear message when ffmpeg-static has no binary for the platform.
- Reverted the earlier dry-run-missing-file validation (it broke the documented
  dry-run contract); kept the PNG→WebP dry-run path fix.
- Verify: cli+image **45/45**; config/video/edge **32/32**.

### Loop 4 — docx/document robustness (VERIFIED)
- Lazy-load `pdf-lib` (compressPdf) and `pdfjs-dist` (extract, preflight) inside
  the functions that use them; removed eager top-level imports.
- docx→Pandoc fallback now removes any JS-created `*_media` dir first (no
  interleaved/orphaned media).
- docx.ts: `_media` created lazily only on a successful image write; image-alt
  capture broadened; `[]()` anchor cleanup is line-anchored (won't touch `[]()`
  inside code/tables).
- Verify: `vitest run docx-engine + document + content-preservation` → **48/48**.

### Loop 3 — image.ts robustness (VERIFIED)
- Lazy-load `sharp` via `await import('sharp')` inside processImage so a broken
  native binding can't crash non-image commands. Removed top-level eager import.
- Fixed dry-run for PNG→WebP: now reports the real `.webp` output path and throws
  "File not found" when input is missing (consistent with the real run).
- Added warning when an absolute size target cannot be reached (tiny budget).
- Verify: `vitest run image.test.ts` → **26/26 passed**.

### Loop 2 — advisory sub-agents audit (COMPLETE, findings captured)
- Reviewer A (code): docx fallback can orphan `_media` on JS write failure;
  image dry-run path; unmet size-target silent; compressPdf metadata/size; etc.
- Reviewer B (packaging/CLI): eager sharp/pdfjs import bricks all commands on
  broken native bindings (HIGH); README `files` missing hero.png/DOCS/CONTRIBUTING
  (HIGH); bogus `npx omx-cmd mcp` in DOCS.md; `omx doctor` never exits non-zero;
  ffmpeg-static null → cryptic error; `config get` missing key exits 1 not 2;
  no central input preflight.

### Loop 1 — baseline + state files (COMPLETE)
- Created `context.md` (this tracker). Baseline: 149 tests green.

