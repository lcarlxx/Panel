# Panel v0.6.0 — Stress Test Matrix (Phase 3 Baseline → Phase 6 Post-Fix)

- **Environment:** HP Envy x360 15-fh0xxx · AMD Ryzen 5 7530U (6C/12T) · 8 GB RAM (7.31 GB usable) · WD PC SN740 256 GB NVMe · Windows 11 Home 26H2 (Build `26300.10253`) · Node `v24.15.0` · Rust `1.95.0`
- **Isolation:** All fixtures, DBs, and live isolated runs live outside OneDrive in `C:\Users\lcarl\.panel-qa-v060\`. Real user DB (`C:\Users\lcarl\AppData\Roaming\dev.panel.reader\panel.db`) verified untouched (`2026-12-23T00:52:52.8373077+03:00`).
- **Status Legend:** `PASS` · `FAIL` · `PARTIAL` · `MISSING` · `BLOCKED` · `NEEDS HUMAN`

---

## Baseline Suite (Phase 2 → Phase 6 Re-Run)

| ID | Check | Command | Expected | Phase 6 Actual | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| BASE-01 | Dependencies | `npm install --dry-run` | Clean | Up to date | PASS | Exit 0 |
| BASE-02 | JS security audit | `npm audit` | 0 high/crit | 0 vulnerabilities across 152 deps | PASS | Exit 0 |
| BASE-03 | Frontend unit tests | `npm test` | Pass | 17/17 files, 57/57 tests passed (8.58 s) | PASS | Exit 0 |
| BASE-04 | Frontend build | `npm run build` | Clean bundle | 361 ms; JS 410.42 kB (122.73 kB gzip), CSS 46.43 kB | PASS | Exit 0 |
| BASE-05 | Rust format | `cargo fmt --check` | Clean | `CARGO_FMT_EXIT=0` | PASS | Exit 0 |
| BASE-06 | Rust lint | `cargo clippy --all-targets -- -D warnings` | 0 warnings | `CARGO_CLIPPY_EXIT=0` (1.53 s) | PASS | Exit 0 |
| BASE-07 | Rust tests | `cargo test` | Pass | **74 passed**, 0 failed, 1 ignored (`perf_profile`), 2.09 s | PASS | Exit 0 (+9 regression tests) |
| BASE-08 | Release binary | `cargo build --release` | Builds | `panel.exe` built cleanly (1 m 23 s) | PASS | Exit 0 |
| BASE-09 | Rust security audit | `cargo audit` | Run audit | `cargo-audit` binary not installed | BLOCKED | Needs `cargo install cargo-audit` |
| BASE-10 | Playwright E2E (default) | `npm run test:e2e` | 16/16 pass | Missing `chromium_headless_shell-1259` (only `1255` cached) | BLOCKED | Missing Playwright binary |
| BASE-11 | Playwright E2E (Edge) | `PLAYWRIGHT_CHROMIUM_PATH=...msedge.exe npm run test:e2e` | 16/16 pass | **16/16 PASS** (22.7 s) — fixed `BUG-01` | PASS | `E2E_EXIT=0` |

---

## 3.1 Formats & Hostile Files

Re-executed post-fix via standalone release-mode Rust harness `qa_runner` (`C:\Users\lcarl\.panel-qa-v060\qa_runner\src\main.rs`).

| ID | Case | Fixture / Steps | Expected | Post-Fix Actual | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| FMT-01 | Tiny 1-page CBZ | `01_tiny.cbz` | Inspect & decode p0 | 1 page, `p0=OK`, 0 panic (`17.0 ms`) | PASS | `qa_runner` §1 |
| FMT-02 | Zero-byte files (all 8 formats) | `02_zerobyte.{cbz,cbr,cb7,cbt,cba,pdf,epub,txt}` | Clean error, no panic | All 8 returned clean `Err` | PASS | `qa_runner` §1 |
| FMT-03 | Corrupt garbage (7 binary formats) | `03_corrupt.{cbz,cbr,cb7,cbt,cba,pdf,epub}` | Clean error, no panic | All 7 returned clean `Err` | PASS | `qa_runner` §1 |
| FMT-04 | Wrong extension (ZIP as `.cbr`) | `04_zip_as_cbr.cbr` | Clean error, no panic | Returned clean `Err` | PASS | `qa_runner` §1 |
| FMT-05 | Truncated CBZ | `06_truncated.cbz` (50% size) | Clean error | Returned clean `Err` | PASS | `qa_runner` §1 |
| FMT-06 | One bad page among good ones | `05_one_bad_page.cbz` (p0 good, p1 bad, p2 good) | p0 & p2 OK; p1 clean error | p0=OK, p1=ERR, p2=OK | PASS | `qa_runner` §2 |
| FMT-07 | Junk entries + nested + natural sort + mixed PNG/alpha/wide/tall | `07_messy_natural_sort.cbz` | `page_count=4` | `page_count=4` | PASS | `qa_runner` §3 |
| FMT-08 | Zip-slip path traversal | `08_zip_slip.cbz` | Only safe entry allowed | `page_count=1` | PASS | `qa_runner` §1 |
| FMT-09 | Huge image dimensions (20,000×20,000 PNG) | `09_huge_dim_20k.cbz` | Rejected before OOM | Clean decode rejection error | PASS | `qa_runner` §1 |
| FMT-10 | Oversized entry count (10,001 entries) | `10_10001_entries.cbz` | Blocked at 10,000 cap | Clean security-limit error | PASS | `qa_runner` §1 |
| FMT-11 | 500-page CBZ | `11_500pages.cbz` | Inspect & decode fast | 500 pages OK (`24.5 ms` inspect) | PASS | `qa_runner` §1 |
| FMT-12 | Unicode + emoji filename & entries | `12_日本語_comic_🔥 #01 (2026).cbz` | Opens cleanly | 2 pages OK | PASS | `qa_runner` §1 |
| FMT-13 | Sample CBT (TAR) | `15_sample.cbt` | Inspect & decode p0 | 1 page, `p0=OK` | PASS | `qa_runner` §1 |
| FMT-14 | UTF-16 LE BOM TXT | `16_utf16.txt` | Opens cleanly | OK | PASS | `qa_runner` §1 |
| FMT-15 | Whitespace-only TXT | `17_whitespace_only.txt` | Clean error | Returned clean `Err` | PASS | `qa_runner` §1 |
| FMT-16 | Single giant paragraph TXT (26 KB, no blank lines) | `18_single_giant_para.txt` | Split reasonably for reading | **9 pages**, `p0=OK` (fixed `BUG-15`) | PASS | `qa_runner` §1 + Rust unit test |
| FMT-17 | Malicious EPUB (XSS, SVG data URI, CSS url, nav landmarks) | `14_hostile_book.epub` + 6 XSS vectors | Scripts/SVG/CSS urls/http stripped; TOC shows real chapters | All 8 bad patterns `false`; all 6 XSS cases stripped; TOC = `["Real Chapter 1", "Real Chapter 2"]` (fixed `SEC-02`, `BUG-02`) | PASS | `qa_runner` §4 + Rust unit tests |
| FMT-18 | Unbounded archive entry read before size cap | Static audit `cb7.rs`, `cbr.rs`, `cba.rs` | Streaming capped read | Declared-size + post-read caps enforced; upstream streaming cap deferred (`SEC-05`) | PARTIAL | Deferred (`SEC-05`) |
| FMT-19 | Valid RAR4, RAR5, multi-volume RAR, solid/encrypted RAR/CB7/CBA, DRM EPUB | Real encrypted/solid/multi-volume fixtures | Test all variants | No local commercial RAR authoring CLI (synthetic CB7/DRM-EPUB unit tests pass) | BLOCKED | Needs external fixture generation |
| FMT-20 | 1 GB+ archive, CMYK JPEG, very long path (>260 chars), network/removable drive, OneDrive online-only | Hardware/disk-space constraints | Graceful streaming/error | Documented in `TOUCH_TEST_CHECKLIST.md` §8b | NEEDS HUMAN | Hardware & OneDrive safety rule |
| FMT-21 | Malformed XHTML chapter recovery | `14_hostile_book.epub` ch2 | No crash / clean render | No panic | PASS | `qa_runner` §1 |

---

## 3.2 Library

| ID | Case | Steps | Expected | Post-Fix Actual | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| LIB-01 | Cold scan 1,000 CBZ files | `scanner::scan_folder` on `lib1000\` | All 1,000 indexed, 0 errors | `2,352.2 ms`, 1,000/1,000 added, 0 errors | PASS | `qa_runner` §6 |
| LIB-02 | Rescan 1,000 unchanged CBZ files | Second `scan_folder` | Fast skip | `165.2 ms`, 1,000 skipped | PASS | `qa_runner` §6 |
| LIB-03 | `list_comics` (all 1,000), search, filter+sort, `find_duplicates` | 15 iterations each | <100 ms | All 1,000: p50 `4.53 ms` / p95 `5.06 ms`; search: p50 `0.99 ms` / p95 `1.16 ms`; filter+sort: p50 `4.76 ms` / p95 `5.28 ms`; dups: p50 `5.34 ms` / p95 `6.09 ms` | PASS | `qa_runner` §6 |
| LIB-04 | SQLite search wildcard escaping (`%`, `_`) | `list_comics(search="%")`, `search="_"` | Match literal `%` (1) / `_` (0) | `%` → **1** (`'100% Pure'`), `_` → **0** (fixed `BUG-03`) | PASS | `qa_runner` §5 + unit test |
| LIB-05 | SQLite Unicode case folding | `search_comic_text("café")` vs `"CAFÉ"` | Both match | `café`: **1 hit**; `CAFÉ`: **1 hit** (fixed `BUG-03`) | PASS | `qa_runner` §5 + unit test |
| LIB-06 | Case-insensitive duplicate tags/collections/arcs | `Manga`/`manga`, `Favs`/`favs`, `Saga`/`saga` | Deduplicated | All 3 returned same ID (`duplicate=false`, fixed `BUG-04`) | PASS | `qa_runner` §5 + unit test |
| LIB-07 | Manual rename survives rescan | `rename_comic("My Custom Name")` then rescan with changed size/mtime | Custom title preserved | Returned `'My Custom Name'` (`overwritten=false`, fixed `BUG-05`) | PASS | `qa_runner` §5 + unit test |
| LIB-08 | Overlapping folder removal | Add `f1 = C:\QA\Comics`, `f2 = C:\QA\Comics\Sub`, remove `f1` | Child comic in `f2` preserved | Child comic preserved (`exists=true`, fixed `BUG-06`) | PASS | `qa_runner` §5 + unit test |
| LIB-09 | File watcher cache invalidation & longest-folder match | Code audit `watcher.rs` + `formats/mod.rs` | Caches cleared; longest tracked folder matched | `formats::clear_archive_caches()` wired; longest prefix match implemented (fixed `BUG-06`, `BUG-11`) | PASS | Code review + `cargo test` |
| LIB-10 | Isolated live desktop `panel.exe` launch | Launch release `panel.exe` with `PANEL_DATA_DIR` / `PANEL_CACHE_DIR` | Clean startup & exit; real DB untouched | Empty DB cold `544 ms` / warm `105 ms`; 1,000-comic DB p50 `65 ms` / p95 `233 ms`; `27.7 MB` RAM; real DB untouched (fixed `BUG-14`) | PASS | Isolated live run |
| LIB-11 | Search debounce & mount refresh | Code inspection `src/App.tsx` | Debounced search, single mount fetch | `100 ms` search debounce + duplicate mount `refreshLibrary()` removed (fixed `PERF-01`) | PASS | `App.tsx` + `npm test` + E2E |
| LIB-12 | Delete tag UI | Inspect `InstantPeekModal.tsx` | Button calls `delete_tag` with confirm | Wired `handleDeleteTagGlobally` calling `deleteTag` (fixed `BUG-13`) | PASS | `InstantPeekModal.tsx` |
| LIB-13 | Longbox view & README alignment | `LongboxView.tsx`, `README.md`, `LongboxAndArc.test.tsx` | Docs match Cover Flow behavior | Unit tests + E2E pass; README updated to describe 3D Cover Flow (fixed `DOC-01`) | PASS | `npm test`, E2E, `README.md` |
| LIB-14 | ComicVine online lookup host validation | `metadata/online.rs` | Validates `https://comicvine.gamespot.com` before sending key | Host/scheme check added; `USER_AGENT` bumped to `0.6` (fixed `SEC-04`, `DOC-01`); live API still offline-blocked | PASS (unit) / BLOCKED (live) | `metadata::online::tests` |

---

## 3.3 Image Reader

| ID | Case | Expected | Post-Fix Actual | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| RDR-01 | Unit tests: layouts, spread pairing, RTL, fit, zoom, navigation | Pass | All Vitest + E2E tests pass | PASS | `npm test` + E2E |
| RDR-02 | Panel guide clamping | Save `(-1.0, 2.0, 5.0, -0.5)` | Clamped to `(0, 0.98, 1, 0.02)` | PASS | `qa_runner` §5 |
| RDR-03 | Delete chapter/splash tick UI | Button calls `delete_page_tick` | Wired toggle/delete in `ReaderView.tsx` (fixed `BUG-13`) | PASS | `ReaderView.tsx` |
| RDR-04 | `zoomHotkeysEnabled` & trackpad pinch | Trackpad pinch zooms reader; `Ctrl++`/`Ctrl+-`/`Ctrl+0` don't zoom chrome | `"zoomHotkeysEnabled": true` kept for WebView2 DirectManipulation pinch; capture-phase `preventDefault()` in `App.tsx` blocks chrome zoom (`BUG-09`) | PASS | `tauri.conf.json`, `App.tsx`, `ReaderView.test.tsx` |
| RDR-05 | Webtoon scroll progress & unmount | Smooth scroll, no jump | Deferred to v0.7.0 (`PERF-06`) | PARTIAL | Deferred (`PERF-06`) |
| RDR-06 | Display scaling (100%–200%), multi-monitor drag, fullscreen, Save Page unwritable dest | Real desktop test | Documented in `TOUCH_TEST_CHECKLIST.md` | NEEDS HUMAN | Hardware/UI |

---

## 3.4 EPUB & Text Reader

| ID | Case | Expected | Post-Fix Actual | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| EPUB-01 | EPUB store unit tests (pagination, presets, export, WPM) | Pass | All pass (`epubStore.test.ts`, `TextReaderPane.test.tsx`) | PASS | `npm test` |
| EPUB-02 | EPUB 3 `<nav>` TOC with `landmarks` before `toc` | Lists `Real Chapter 1`, `Real Chapter 2` | Returns `["Real Chapter 1", "Real Chapter 2"]` (fixed `BUG-02`) | PASS | `qa_runner` §4 + unit test |
| EPUB-03 | Keyboard `Space`/`Shift+Space`/`PageUp`/`PageDown` when comic default layout is `webtoon` | Still turns EPUB pages | Guards on `epubTypography.layout !== "scroll"` (fixed `BUG-07`) | PASS | `ReaderView.tsx` |
| EPUB-04 | Mouse Back/Forward (button 3/4) in paginated EPUB | Turns spread | Routes through `handleEpubStep` (fixed `BUG-08`) | PASS | `ReaderView.tsx` |
| EPUB-05 | Search highlight safety | Safe DOM highlight | Uses `TreeWalker(NodeFilter.SHOW_TEXT)` (fixed `BUG-16`) | PASS | `TextReaderPane.tsx` |
| EPUB-06 | Custom CSS isolation | Scoped / sanitized | `sanitizeCustomCss()` strips braces, `@import`, `url(`, `expression(` (fixed `SEC-06`) | PASS | `TextReaderPane.tsx` |
| EPUB-07 | HTTP link clicked in EPUB | Blocked cleanly; errors surfaced | Sanitizer strips `http://`; `.catch()` shows toast on `openExternalUrl` (fixed `SEC-02`, `BUG-18`) | PASS | `epub_rich.rs`, `TextReaderPane.tsx` |
| EPUB-08 | Edit highlight, delete preset, pause/resume TTS, Esc closes popups | Present & working | All wired cleanly (`EpubDrawers.tsx`, `TextReaderPane.tsx`, `ThumbArcMenu.tsx`); Blob export kept for now (fixed `BUG-13`) | PASS | Code review + build/tests |
| EPUB-09 | Hyphenation toggle | Matches README | Real `Hyphenation` toggle wired to `--epub-hyphens` (fixed `DOC-01`) | PASS | `epubStore.ts`, `EpubDrawers.tsx`, `reader.css` |

---

## 3.5 Search & OCR

| ID | Case | Expected | Post-Fix Actual | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| OCR-01 | Search wildcard (`%`) on `page_text_index` | 1 hit (`50% off`) | Returned **1 hit** (fixed `BUG-03`) | PASS | `qa_runner` §5 + unit test |
| OCR-02 | OCR job pause/resume race & map leak | Thread-safe lifecycle | Added generation token, spawn error check, and bounded job pruning (fixed `BUG-12`) | PASS | `ocr_jobs.rs` + unit test |
| OCR-03 | Stale OCR after file replacement | Re-indexes on size/mtime change | Added `(file_size, modified_time)` columns in Schema v3 and check on lookup/index (fixed `BUG-11`) | PASS | `migrations.rs`, `phase2.rs`, `ocr_jobs.rs` |
| OCR-04 | Real `Windows.Media.Ocr` end-to-end under load | Fast, no page-turn stutter | Live interactive OCR session not driven visually | NEEDS HUMAN | Live UI interaction |

---

## 3.6 Input

| ID | Case | Expected | Post-Fix Actual | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| INP-01 | Touch gestures, trackpad pinch/momentum, double-tap, long press, middle-drag | Hardware tested | Documented with exact pass criteria in `TOUCH_TEST_CHECKLIST.md` | NEEDS HUMAN | `TOUCH_TEST_CHECKLIST.md` |
| INP-02 | `Esc` from every modal/popup layer | Closes topmost layer | Added `Esc` handlers to `TextReaderPane` popups and `ThumbArcMenu` (fixed `BUG-13`) | PASS | `TextReaderPane.tsx`, `ThumbArcMenu.tsx` |
| INP-03 | Shortcuts sheet completeness | Matches actual handlers | Added `O`, `Ctrl+K`, mouse Back/Forward, `Ctrl+Wheel`, `Shift+Wheel` (fixed `DOC-01`) | PASS | `ShortcutsModal.tsx` + screenshot verified |

---

## 3.7 Settings, Themes, Languages & Accessibility

| ID | Case | Expected | Post-Fix Actual | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| A11Y-01 | i18n key parity (`en`, `es`, `fr`, `ja`) | 0 missing/extra keys | 190/190/190/190, 0 missing, 0 extra | PASS | `i18n.test.ts` |
| A11Y-02 | Hardcoded English strings | None | Residual strings in secondary popovers/TitleBar deferred | PARTIAL | Deferred (`BUG-17`) |
| A11Y-03 | Valid interactive HTML nesting | No nested buttons | Removed nested `<span role="button">` in `ComicCard.tsx` (fixed `BUG-17`) | PASS | `ComicCard.tsx` + `a11y.spec.ts` |
| A11Y-04 | Focus visibility & modal focus trap | Visible outline & keyboard navigation | Restored visible focus ring on `.titlebar-btn:focus-visible`; `a11y.spec.ts` 4/4 pass; full Tab trap deferred | PARTIAL | `app.css` + `a11y.spec.ts` |
| A11Y-05 | Touch target >= 44 px | All controls >= 44 px on touch | Enforced under `@media (pointer: coarse)` | PARTIAL | Deferred for desktop compact controls |
| A11Y-06 | Narrator / NVDA screen reader & visual overflow at 120%/135% | Accessible | Documented in `TOUCH_TEST_CHECKLIST.md` §8 | NEEDS HUMAN | Hardware/UI |

---

## 3.8 Lifecycle, Data & Updates

| ID | Case | Expected | Post-Fix Actual | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| LIFE-01 | Corrupt SQLite DB open | Clean error | Clean `Err`: `file is not a database` | PASS | `qa_runner` §8 |
| LIFE-02 | Settings roundtrip (API key) | Preserved | Preserved (`SECRET_KEY_123`) | PASS | `qa_runner` §8 |
| LIFE-03 | Malformed single setting field | Partial fallback | Valid fields (incl. API key) preserved (fixed `BUG-19`) | PASS | `parses_partially_corrupt_settings_without_wiping_api_key` |
| LIFE-04 | Unresolvable `app_data_dir` on startup | Friendly dialog | Native `MessageBoxW` dialog + `PANEL_DATA_DIR` / `PANEL_CACHE_DIR` env overrides (fixed `BUG-14`) | PASS | `lib.rs` + live isolated launch |
| LIFE-05 | Atomic cache write concurrency on Windows | Unique temp name + error propagation | Uses `pid + AtomicU64` + safe replace/cleanup (fixed `BUG-10`) | PASS | `cache.rs` |
| LIFE-06 | Updater check (offline/mock/bad sig) | Verifies signature, never auto-installs | `endpoints: []` untouched per Ground Rule 9; E2E mock passes | BLOCKED (live) / PASS (E2E) | Ground Rule 9 |
| LIFE-07 | Sleep/resume, force-kill, 2h+ soak (50 books) | No corruption/leak | Documented in `TOUCH_TEST_CHECKLIST.md` §8b | NEEDS HUMAN | Time & real session |

---

## 3.9 Stress & Chaos

| ID | Case | Expected | Post-Fix Actual | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| STR-01 | Non-test Rust `.unwrap()`/`panic!()`/`todo!()` audit | 0 | 0 warnings with `clippy::unwrap_used` + `cargo clippy -D warnings` | PASS | `CARGO_CLIPPY_EXIT=0` |
| STR-02 | Shared `rayon` pool contention | Page loads isolated from thumbs/preloads | Deferred to v0.7.0 (`PERF-02`) | PARTIAL | Deferred (`PERF-02`) |
| STR-03 | React `ErrorBoundary` | Graceful crash recovery | Monochrome `ErrorBoundary` wraps `<App />` in `src/main.tsx` (fixed `BUG-01`) | PASS | `ErrorBoundary.tsx` |
| STR-04 | Rapid key-hold / spam toggles / continuous resize in live desktop app | No race or leak | Live HUD/reader soak recorded in `TOUCH_TEST_CHECKLIST.md` §8b | NEEDS HUMAN | Live UI session |

---

## 3.10 Security

| ID | Case | Expected | Post-Fix Actual | Status | Evidence |
| --- | --- | --- | --- | --- | --- |
| SEC-01 | `open_external_url` Windows shell injection | URLs never interpreted by `cmd.exe` | Replaced `cmd /C start` with `ShellExecuteW` + `reqwest::Url::parse` validation | PASS | `commands::tests::rejects_unsafe_external_urls` |
| SEC-02 | EPUB sanitizer bypasses | Blocks SVG data URIs, protocol-relative/file/escaped CSS `url()`, `http://` | All 4 bypasses + `http://` blocked | PASS | `qa_runner` §4 + `epub_rich::tests` |
| SEC-03 | Private file paths & API keys in Copy Logs | Redacted | Redacted in `logging.rs` (`get_recent_logs`) | PASS | `logging::tests::redacts_paths_and_api_keys` |
| SEC-04 | ComicVine `api_detail_url` host check | Verify `https://comicvine.gamespot.com` | Verified before appending `api_key` | PASS | `metadata/online.rs` |
| SEC-05 | Archive entry read cap (`cb7`, `cbr`, `cba`) | Bounded streaming read | Declared-size + post-read checks enforced; upstream streaming wrapper deferred | PARTIAL | Deferred (`SEC-05`) |
| SEC-06 | EPUB custom CSS breakout | Scoped / sanitized | `sanitizeCustomCss()` strips `{`/`}`, `@import`, `url(`, `expression(` | PASS | `TextReaderPane.tsx` |
| SEC-07 | `panel://` response headers | No wildcard CORS; `nosniff` set | `X-Content-Type-Options: nosniff` + restricted CORS origin | PASS | `lib.rs` |
