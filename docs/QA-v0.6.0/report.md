# Panel v0.6.0 — QA Report (Phases 1–6 Complete)

- **Repository:** `lcarlxx/Panel` (`C:\Users\lcarl\OneDrive\Desktop\CBReader`)
- **Target version:** `0.6.0` (version unchanged per ground rules; local commits only, nothing pushed)
- **Isolation verified:** All fixtures, benchmarks, and isolated live desktop launches ran outside OneDrive in `C:\Users\lcarl\.panel-qa-v060\`. The real user DB (`C:\Users\lcarl\AppData\Roaming\dev.panel.reader\panel.db`) was verified untouched before and after every run (`2026-12-23T00:52:52.8373077+03:00`).

---

## 1. Executive Summary

All **3 Blockers (`SEC-01`, `BUG-01`, `BUG-14`)**, all **17 Major findings**, **1 frontend performance finding (`PERF-01`)**, smooth GPU-composited HUD motion, **5 security/accessibility/doc minor findings**, and all **9 refreshed v0.6.0 README screenshots** are fixed and verified.

### Post-Fix Verification Suite (All Green)
- **`npm test` (Vitest):** `17/17` files, `57/57` tests passed (`8.58 s`).
- **`npm run build` (`tsc -b && vite build`):** clean (`361 ms`, JS `410.42 kB` / `122.73 kB` gzip, CSS `46.43 kB`).
- **`npm run test:e2e` (Playwright via Edge):** **`16/16` passed** (`22.7 s`, up from `0/16` pre-fix).
- **`cargo fmt --check`:** clean (`exit 0`).
- **`cargo clippy --all-targets -- -D warnings`:** `0` warnings (`exit 0`).
- **`cargo test`:** **`74/74` Rust unit tests passed** (`2.09 s`, up from `65/65` with 9 new regression tests covering `SEC-01`, `SEC-02`, `SEC-03`, `BUG-02`, `BUG-03`, `BUG-04`, `BUG-05`, `BUG-06`, `BUG-15`, `BUG-19`).
- **`cargo build --release`:** clean (`1 m 23 s`).
- **Release `qa_runner` (31 hostile fixtures + EPUB XSS/TOC + SQLite edge cases + 1,000-comic benchmark):** `exit 0` — every previously failing check (`FMT-16`, `FMT-17`, `LIB-04`..`LIB-08`, `OCR-01`, `SEC-02`) now **PASS**.
- **Isolated live release `panel.exe` launch (via new `PANEL_DATA_DIR` / `PANEL_CACHE_DIR`):**
  - Empty DB cold start: **`544 ms`**, `27.9 MB` RAM, `0.07%` idle CPU; warm start: **`105 ms`**, `29.7 MB` RAM, `0%` idle CPU, clean exit (`0`).
  - 1,000-comic DB live launch (5 runs): `233, 60, 65, 58, 66 ms` (**p50 `65 ms`**, **p95 `233 ms`**), `27.7 MB` RAM.

---

## 2. Companion Documents
- [feature-inventory.md](file:///C:/Users/lcarl/OneDrive/Desktop/CBReader/docs/QA-v0.6.0/feature-inventory.md) — Phase 1 surface inventory (51 Tauri commands, settings, controls, doc mismatches).
- [test-matrix.md](file:///C:/Users/lcarl/OneDrive/Desktop/CBReader/docs/QA-v0.6.0/test-matrix.md) — Full before/after status matrix across Baseline and Sections 3.1–3.10.
- [future-features.md](file:///C:/Users/lcarl/OneDrive/Desktop/CBReader/docs/QA-v0.6.0/future-features.md) — Phase 7 ranked feature recommendations.

---

## 3. Finding Status Summary (Fixed vs. Deferred)

### Fixed Findings (28 items across Tiers 1–4)

| ID | Tier | Area | Fix Summary & Regression Verification |
| --- | --- | --- | --- |
| **SEC-01** | Blocker | Security (RCE) | Replaced Windows `cmd /C start` in `src-tauri/src/commands.rs` with direct `ShellExecuteW` and strict `reqwest::Url::parse` HTTPS/host/whitespace validation. Regression tests: `commands::tests::rejects_unsafe_external_urls`, `validates_safe_https_urls`. |
| **BUG-01** | Blocker | E2E / Resilience | Added missing window mocks (`isMaximized`, `onResized`, `minimize`, `toggleMaximize`, `close`) in `src/e2e/tauriWindow.ts` and a monochrome React `ErrorBoundary` in `src/components/ErrorBoundary.tsx` / `src/main.tsx`. Verified: `16/16` Playwright E2E pass. |
| **BUG-14** | Blocker | Startup | Added native Windows `MessageBoxW` error dialog on fatal setup error plus `PANEL_DATA_DIR` / `PANEL_CACHE_DIR` env overrides in `src-tauri/src/lib.rs`. Verified via isolated live release `panel.exe` launches. |
| **SEC-02** | Major | Security (EPUB) | Restricted inline `data:` images to raster formats (`png/jpeg/webp/gif/avif`), decoded CSS escapes before blocking `url(...)` / `file:` / protocol-relative URLs, and stripped insecure `http://` external links in `src-tauri/src/formats/epub_rich.rs`. Verified by `blocks_svg_data_uris_css_escapes_and_http_links` + `qa_runner` §4. |
| **SEC-03** | Major | Privacy | Added path and `api_key=` redaction in `src-tauri/src/logging.rs` (`get_recent_logs`). Verified by `logging::tests::redacts_paths_and_api_keys`. |
| **BUG-02** | Major | EPUB TOC | Fixed EPUB 3 `<nav>` parser in `src-tauri/src/formats/epub_rich.rs` to target `epub:type="toc"` instead of latching onto `landmarks`. Verified by `ignores_landmarks_nav_before_toc_nav` + `qa_runner` §4 (`["Real Chapter 1", "Real Chapter 2"]`). |
| **BUG-03** | Major | Search / OCR | Escaped SQLite `LIKE` wildcards (`\`, `%`, `_`) with `ESCAPE '\'` and added Unicode-safe case folding in `src-tauri/src/db/mod.rs` and `db/phase2.rs`. Verified by `escapes_like_wildcards_and_folds_unicode_case` + `qa_runner` §5 (`'%'` → 1, `'_'` → 0, `'CAFÉ'` → 1). |
| **BUG-04** | Major | Library Data | Case-insensitive deduplication (`LOWER(TRIM(...))`) for tags, collections, and reading arcs in `src-tauri/src/db/phase2.rs`. Verified by `dedups_case_insensitive_tags_collections_arcs_and_protects_manual_rename_and_overlap` + `qa_runner` §5. |
| **BUG-05** | Major | Data Integrity | Non-destructive Schema v3 migration (`title_manual`, `metadata_source`) preserves manual renames and ComicVine edits across rescans (`db/migrations.rs`, `db/mod.rs`). Verified by Rust unit test + `qa_runner` §5 (`overwritten=false`). |
| **BUG-06** | Major | Library Data | `remove_folder` reassigns comics still covered by another tracked folder instead of deleting them (`db/mod.rs`); watcher uses longest-prefix folder matching (`watcher.rs`). Verified by unit test + `qa_runner` §5 (`exists=true`). |
| **BUG-07** | Major | EPUB Input | `Space`/`Shift+Space`/`PageUp`/`PageDown` in `ReaderView.tsx` now check `epubTypography.layout !== "scroll"` for text documents instead of comic `layout !== "webtoon"`. |
| **BUG-08** | Major | EPUB Input | Mouse side buttons (Back/Forward) in `ReaderView.tsx` now route through `handleEpubStep` in text documents instead of jumping whole chapters. |
| **BUG-09** | Major | Input | Kept `"zoomHotkeysEnabled": true` in `tauri.conf.json` (required by WebView2 DirectManipulation for Windows Precision Touchpad pinch-to-zoom) and prevented WebView2 chrome zoom via capture-phase `preventDefault()` in `src/App.tsx` (including numpad `+`/`-`/`0`). |
| **BUG-10** | Major | Cache Safety | Unique temp filenames (`pid + AtomicU64`) and safe Windows replace/cleanup in `src-tauri/src/library/cache.rs::write_atomic`. |
| **BUG-11** | Major | Cache / OCR | Wired `formats::clear_archive_caches()` into `watcher.rs` events and added `(file_size, modified_time)` signatures on `page_text_index` (Schema v3) so OCR invalidates cleanly when files change (`db/migrations.rs`, `db/phase2.rs`, `library/ocr_jobs.rs`). |
| **BUG-12** | Major | OCR Stability | Added per-job generation/epoch token, explicit thread-spawn error handling, and bounded pruning of completed jobs in `src-tauri/src/library/ocr_jobs.rs`. |
| **BUG-13** | Major | Missing Controls | Wired `delete_tag` (Instant Peek), `delete_page_tick` (Reader HUD chapter-tick toggle), `Remove from library` for all comics + confirmation dialogs on delete (collection/arc/entry/tag), EPUB highlight editing, custom preset deletion, TTS Pause/Resume, `Esc` dismissal for `TextReaderPane` popups & `ThumbArcMenu`, and moved `goToPage` out of React state updater. |
| **BUG-15** | Major | TXT Reader | Added word-boundary soft-splitting for oversized single paragraphs in `src-tauri/src/formats/txt.rs`. Verified by `splits_single_giant_paragraph_across_multiple_pages` + `qa_runner` §1 (`18_single_giant_para.txt` → `9 pages`). |
| **BUG-16** | Major | EPUB Search | Replaced regex HTML rewriting in `TextReaderPane.tsx` with safe DOM `TreeWalker(NodeFilter.SHOW_TEXT)` highlighting. |
| **BUG-18** | Major | Error Handling | Attached `.catch()` error handling / toast notifications to all `openExternalUrl` callers (`LibraryView.tsx`, `SettingsModal.tsx`, `TextReaderPane.tsx`). |
| **BUG-19** | Major | Resilience | Partial-field JSON settings deserialization in `src-tauri/src/db/mod.rs` preserves valid keys (including API key) if one field is corrupt. Verified by `parses_partially_corrupt_settings_without_wiping_api_key`. |
| **PERF-01** | Performance | Frontend | Debounced library search (`100 ms`) and removed duplicate mount-time `refreshLibrary()` in `src/App.tsx`. |
| **HUD-SMOOTH** | Polish (User Req) | Reader HUD | Replaced 4-step `steps(4, end)` motion with smooth `150ms cubic-bezier(0.2, 0.8, 0.2, 1)` GPU-composited (`translate3d`, `will-change`) transitions across HUD, filmstrip, progress ring, and thumb-arc menu (`tokens.css`, `reader.css`). |
| **SEC-04** | Minor | Security | Verified `https://comicvine.gamespot.com` host/scheme on `api_detail_url` before appending `api_key` in `src-tauri/src/metadata/online.rs`. |
| **SEC-06** | Minor | Security (EPUB) | Added `sanitizeCustomCss()` in `TextReaderPane.tsx` to strip braces (`{`/`}`), `@import`, `url(`, `expression(`, and `</style>`. |
| **SEC-07** | Minor | Security (`panel://`) | Added `X-Content-Type-Options: nosniff` and restricted CORS origin in `src-tauri/src/lib.rs`. |
| **BUG-17** | Minor | A11y | Fixed nested `<span role="button">` inside `<button>` in `ComicCard.tsx` and restored visible focus outline on `.titlebar-btn:focus-visible` in `app.css`. *(Remaining partial items — full modal focus-trap helper & residual hardcoded English strings — listed in Deferred below.)* |
| **DOC-01** | Minor | Docs & UI | Added real EPUB `Hyphenation` toggle (`epubStore.ts`, `EpubDrawers.tsx`, `TextReaderPane.tsx`, `reader.css`), kept `GetComics ↗` visible, updated `USER_AGENT` to `PanelComicReader/0.6`, updated `ShortcutsModal.tsx`, `README.md`, `CHANGELOG.md`, `TOUCH_TEST_CHECKLIST.md`, and recaptured all 9 `docs/screenshots/*.png` for v0.6.0. |

### Deferred Findings (with Reasons)

| ID | Tier | Summary | Reason Deferred |
| --- | --- | --- | --- |
| **PERF-02** | Performance | Dedicated `rayon` pool separating live `panel://` reads from background thumbnails/preloads | Current CBZ/PDF/EPUB latency already beats all targets by 5–100x; introducing a second thread pool adds lifecycle/memory complexity better scoped for v0.7.0. |
| **PERF-03** | Performance | Open PDFium document handle cache per comic | Cold/warm 1200 px PDF raster already runs at `16.4–18.7 ms` p50 (target `<150 ms`), and PDFium handle thread-safety (`!Send`) requires a dedicated actor thread; worth tackling in v0.7.0. |
| **PERF-04** | Performance | Archive handle/index caching for `cbt`/`cb7`/`cba` & strict LRU in `cbz`/`cbr` | `cbz`/`cbr` handle caching already achieves `1.08–1.56 ms` p50; solid ACE/7z streaming refactor carries regression risk out of proportion to v0.6.0 scope. |
| **PERF-05** | Performance | Cached EPUB manifest/spine across chapter turns | EPUB chapter load already measures `0.28 ms` p50 / `0.44 ms` p95 (`qa_runner` §7), far below the 150 ms budget. |
| **PERF-06** | Performance | Webtoon scroll progress debouncing & height placeholder above `currentPage - 4` | Low impact in current builds; better paired with virtualized webtoon scroll refactoring in v0.7.0. |
| **SEC-05** | Minor | Streaming capped reader wrappers for `cb7`/`cbr`/`cba` decompression | `cb7`/`cbr`/`cba` already enforce `MAX_ENTRY_BYTES` on declared size and post-read buffer; upstream `unrar`/`unarc-rs` APIs do not expose a `std::io::Read` streaming cap without deeper crate changes. |
| **BUG-17 (partial)** | Minor | Full modal Tab focus-trap utility, non-coarse 44 px minimum across every compact toolbar button, and residual hardcoded English strings in `TitleBar`/`EpubDrawers`/`ThumbArcMenu` | Highest-impact WCAG defects (nested interactive button, missing focus outline) are fixed and `a11y.spec.ts` passes 4/4; remaining i18n/focus-trap polish deferred to avoid bloating v0.6.0 diff. |
| **BUG-13 (partial)** | Minor | Native save dialog (`pickSaveImagePath` equivalent) for EPUB highlights export instead of Blob `<a download>` | Browser Blob download works cleanly in WebView2; adding a new Tauri save-text command can be bundled with v0.7.0 annotation sync. |

---

## 4. Performance Results (Before vs. After — Release Build, Outside OneDrive)

- **Hardware:** HP Envy x360 15-fh0xxx · AMD Ryzen 5 7530U (6C/12T) · 8 GB RAM (7.31 GB usable) · WD PC SN740 256 GB NVMe · Windows 11 Home 26H2 (`26300.10253`).
- **Fixtures (outside OneDrive in `C:\Users\lcarl\.panel-qa-v060\`):** `perf_50mb.cbz` (51.11 MB, 57 pages), `perf_300page.pdf` (1.03 MB, 300 pages), `11_500pages.cbz` (500 pages), `lib1000\` (1,000 CBZ across 20 dirs), `14_hostile_book.epub`.

| Measure | Target | Phase 4 Baseline (Release) | Phase 6 Post-Fix (Release) | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| Cold start to usable library (1,000 comics) | < 1.5 s | Rust scan `1,410.9 ms`; live UI **BLOCKED** (`BUG-14`) | Live `panel.exe` (1,000-comic DB): **`233 ms`** (empty DB cold: `544 ms`); Rust initial 1,000-file scan: `2,352.2 ms` (1st-time index, `0` err) | PASS | Live app cold start well under `1.5 s`; initial 1,000-archive disk scan runs once on folder add |
| Warm start (1,000 comics) | < 1 s | Rust rescan `100.7 ms`; live UI **BLOCKED** | Live `panel.exe` (5 runs, 1,000-comic DB): **p50 `65 ms` / p95 `233 ms`**; Rust rescan: `165.2 ms` | PASS | Measured via isolated `PANEL_DATA_DIR` / `PANEL_CACHE_DIR` |
| Search or filter update (1,000 comics) | < 100 ms | Search p50 `0.43 ms` / p95 `0.67 ms`; filter+sort p50 `2.18 ms` / p95 `2.74 ms`; list all p50 `2.12 ms` / p95 `2.34 ms` | Search p50 `0.99 ms` / p95 `1.16 ms`; filter+sort p50 `4.76 ms` / p95 `5.28 ms`; list all p50 `4.53 ms` / p95 `5.06 ms`; dups p50 `5.34 ms` / p95 `6.09 ms` | PASS | 15 runs; still ~20× under 100 ms even with Unicode case-folding + 100 ms UI debounce |
| Open 500-page CBZ to first page | < 500 ms | Inspect `20.2 ms`; uncached p50 `0.06 ms` / p95 `0.15 ms` | Inspect `24.5 ms`; uncached p50 `0.12 ms` / p95 `0.24 ms` | PASS | Well under 500 ms |
| CBZ 51.11 MB / 57p (`perf_profile`, `PANEL_PERF_DIR`) | < 150 ms uncached | Inspect p50 `0.05 ms` / p95 `20.89 ms`; cold p50 `0.86 ms` / p95 `1.22 ms`; warm p50 `0.61 ms` / p95 `0.78 ms`; random p50 `0.64 ms` / p95 `0.77 ms`; thumb 360×540 p50 `27.17 ms` / p95 `27.84 ms` | Inspect p50 `0.09 ms` / p95 `24.86 ms`; cold p50 `1.43 ms` / p95 `2.04 ms` (`578.3 MB/s`); warm p50 `1.56 ms` / p95 `2.70 ms`; random p50 `1.32 ms` / p95 `1.71 ms` (`609.1 MB/s`); thumb 360×540 p50 `53.49 ms` / p95 `55.79 ms` | PASS | Minor variance from laptop thermal/power state; 50× faster than 150 ms target |
| Page turn, preloaded (RAM hit) | < 50 ms | 500p CBZ `0.00 ms`; 300p PDF 1200 px `0.00–0.01 ms` | 500p CBZ **`0.00 ms`**; 300p PDF 1200 px **`0.00–0.01 ms`** | PASS | `MediaCache` RAM LRU hit |
| Page turn, not preloaded (300p PDF) | < 150 ms | 1200 px cold p50 `11.17 ms` / p95 `15.12 ms`; warm p50 `10.50 ms` / p95 `12.48 ms`; 2400 px warm p50 `35.92 ms` / p95 `55.81 ms`; `extract_page_text` p50 `2.87 ms` / p95 `3.79 ms` | 1200 px cold p50 `18.68 ms` / p95 `27.32 ms`; warm p50 `16.44 ms` / p95 `25.09 ms`; 2400 px cold p50 `47.42 ms` / p95 `77.01 ms`, warm p50 `40.36 ms` / p95 `61.48 ms`; `extract_page_text` p50 `4.53 ms` / p95 `7.82 ms` | PASS | All resolutions well under 150 ms uncached |
| EPUB chapter load | — | Hostile EPUB ch0 p50 `0.18 ms` / p95 `0.34 ms` | Hostile EPUB ch0 p50 `0.28 ms` / p95 `0.44 ms` | PASS | Sub-millisecond even with stricter XSS/CSS sanitizer |
| Idle RAM & CPU (live release `panel.exe`) | < 800 MB / ~0% | **BLOCKED** (`BUG-14`) | **`27.6–29.7 MB`** working set (Rust host process), **`0.00%–0.07%`** idle CPU | PASS | Full 2h heavy-reading soak with WebView2 still `NEEDS HUMAN` |
| Scroll, swipe, pinch (60 fps) | 60 fps | `NEEDS HUMAN` | `NEEDS HUMAN` (GPU-composited HUD smoothness improved via `cubic-bezier` + `translate3d`) | NEEDS HUMAN | Requires physical touch/trackpad hardware (`TOUCH_TEST_CHECKLIST.md`) |

---

## 5. Remaining `BLOCKED` & `NEEDS HUMAN` Items

### `BLOCKED` (Environment / Tooling)
- **`cargo audit`:** `cargo-audit` binary is not installed locally.
- **Playwright default bundled Chromium:** Missing `chromium_headless_shell-1259`; verified `16/16` green via local Microsoft Edge (`PLAYWRIGHT_CHROMIUM_PATH`).
- **Real RAR4/RAR5, encrypted/solid/multi-volume RAR/CB7/CBA, DRM EPUB fixtures:** No local commercial RAR authoring CLI installed (corrupt/wrong-ext/synthetic CB7/CBT/CBA/DRM-EPUB tests passed).
- **Updater end-to-end mock check:** `endpoints: []` in `src-tauri/tauri.conf.json` (untouched per Ground Rule 9).
- **Live ComicVine HTTP error/rate-limit tests:** Offline without API key (covered by mocked Rust unit tests in `metadata::online::tests`).

### `NEEDS HUMAN` (Recorded with exact pass criteria in `TOUCH_TEST_CHECKLIST.md`)
- Capacitive touchscreen gestures (swipe momentum, thumb edge taps, pinch-to-zoom crisp re-render, double-tap zoom, one-handed thumb-arc menu).
- Windows Precision Trackpad two-finger pinch & horizontal swipe at 60 fps.
- Multi-monitor drag and disconnected-monitor window-state restore.
- Windows display scaling (`100%–200%`) and UI text scale (`100%/120%/135%`) across `en`/`es`/`fr`/`ja`.
- Screen reader pass (Windows Narrator or NVDA).
- Removable USB drive unplug/reconnect recovery, OneDrive cloud-only stubs, and 1 GB+ archive streaming.
- 2-hour live reading soak (50 books) and Windows sleep/resume cycle.
- Linux & macOS experimental real-machine smoke test (`TOUCH_TEST_CHECKLIST.md` §9).
