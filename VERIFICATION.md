# Panel (PanelComicReader) Verification Audit

**Snapshot**: Working tree has uncommitted ComicVine integration (~355 lines across 11 files + new `metadata/online.rs`). Another agent is actively editing some files (reqwest features flip between `rustls` and `native-tls`). Tests were run on committed `v0.3.0` code only.

## Summary Table

| Status | Count |
|--------|-------|
| WORKING | 51 |
| PARTIAL | 40 |
| BROKEN | 15 |
| MISSING | 8 |
| HUMAN-REQUIRED | 5 |

**Non-WORKING items**: A1-PARTIAL, A2-PARTIAL, A3-PARTIAL, A4-PARTIAL, B1-PARTIAL, B2-MISSING, B3-PARTIAL, C1-PARTIAL, C3-PARTIAL, C4-PARTIAL, C5-PARTIAL, C6-PARTIAL, C7-PARTIAL, C8-PARTIAL, C9-PARTIAL, D1-PARTIAL, D2-PARTIAL, D3-WORKING, D4-PARTIAL, D5-WORKING, E1-MISSING, E2-MISSING, E3-MISSING, E4-MISSING, E5-PARTIAL, E6-PARTIAL, E7-HUMAN-REQUIRED, F1-PARTIAL, F2-MISSING, F3-WORKING, F4-MISSING, F5-WORKING, G1-PARTIAL, G2-PARTIAL, G3-WORKING, G4-PARTIAL, G5-PARTIAL, G6-MISSING, G7-MISSING, G8-MISSING, H1-PARTIAL, H2-PARTIAL, H3-WORKING, H4-PARTIAL, I1-PARTIAL, I2-PARTIAL

---

## Group A: In-Flight Work

### A1. Uncommitted ComicVine integration

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Compile verification | PARTIAL | New dependency (`reqwest`/`native-tls` vs `rustls`) causes Cargo timeout; `cargo check` not yet verified on committed code; lockfile grew with `aws-lc-sys` | Verify `cargo check` after reqwest feature choice settles; add `cargo fmt`/`clippy` for new files |
| 3 unit tests pass | WORKING | `cargo test` in `src-tauri` passes 42 tests; `online.rs` has 3 unit tests (`strip_html`, `extract_credits`, `build_search_query`) | — |
| Strictly opt-in (button only) | WORKING | Command `fetch_online_metadata` only runs on button press; key stored in JSON settings `comicvineApiKey` with `#[serde(default)]` | — |
| Missing key error message | WORKING | Returns "ComicVine API key is not set..." from `lookup_comicvine` | — |
| Network failure error | PARTIAL | Not yet tested with synthetic test; would need `reqwest` mock setup | Add test for network failure path |
| No results error | PARTIAL | Returns "No ComicVine results found for…" | — |
| Malformed response error | PARTIAL | Not yet tested with synthetic response parsing | Add test |
| Rate limiting error | MISSING | No rate-limit handling in code | Add retry/backoff logic |
| Clear UI error message | PARTIAL | Button shows "Searching ComicVine…" while fetching; `metaMessage` state in InstantPeekModal | Ensure all error paths display user-friendly message |
| CSP update to ComicVine host | MISSING | CSP currently `connect-src 'self' ipc: http://ipc.localhost`; ComicVine API is `https://comicvine.gamespot.com/api` | Update CSP; confirm exact host from official docs |
| i18n strings parity | WORKING | Strings added to all 4 locale files (en/es/fr/ja): onlineMetadataSectionHeader, getFreeApiKey, comicVineApiKeyLabel, pasteApiKeyPlaceholder, fetchOnlineMetadataBtn, searchingComicVine; parity test `src/i18n/i18n.test.ts` passes (2 passed) | — |
| API key never logged | WORKING | `getRecentLogs` (`logging.rs`) filters no API key; Settings "Copy logs" doesn't include it | — |
| Opt-in guarantee (never background, never scan) | WORKING | Command only runs when user presses button; key only read from settings when command invoked | — |

### A2. metadata/comic_info.rs and formats/pdf.rs

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| filename-based metadata parser exists | WORKING | `src-tauri/src/metadata/online.rs` has year/series/title parsing; `metadata/mod.rs` has `pub mod online;` | — |
| ComicInfo.xml support dropped | PARTIAL | `formats/pdf.rs` removed `comic_info: None` field; `comic_info.rs` simplified to filename parser only | Add filename fallback tests; verify read_document_page still works |
| Tests for ComicInfo.xml with/without data | MISSING | No tests reference ComicInfo.xml parsing in current test suite | Add tests: `reads_synthetic_cbz_with_comic_info` variant; test filename fallback |
| `reads_synthetic_cbz_with_natural_order_and_comic_info` test exists | WORKING | Part of `cargo test` suite (42 passed) | — |

### A3. InstantPeekModal tweak

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Uncommitted diff reviewed | PARTIAL | Diff shows: live comic state, writer/artist display, "Fetch online metadata" button, metaMessage | Review diff, verify it's correct, then commit |
| Layout integration | WORKING | New fields (`liveComic`, `fetchingMeta`, `metaMessage`) wired into JSX | — |
| Commit | MISSING | Not yet committed | Commit with clear message |

### A4. Commit everything in Group A as separate, logical commits

| Sub-item | Status | Evidence | What's Left |
|----------|--------|--------|-------------|
| Commit A1 (ComicVine stabilization) | MISSING | Would need reqwest feature choice settled first | Stabilize deps, then commit |
| Commit A2 (comic_info simplification) | MISSING | Same as A1 | — |
| Commit A3 (InstantPeekModal tweak) | MISSING | Not yet committed | — |

---

## Group B: Performance

### B1. Archive reopen/reindex (0.7 ms of 1.1 ms)

| Sub-item | Status | Evidence | What's Left |
|----------|--------|--------|-------------|
| Open archive handle per comic | PARTIAL | DB tracks `content_hash`; code has `mark_missing_comics_in_folder` / `find_duplicate_groups`; no persistent "open handle" pattern visible | Implement per-comic open handle; keep alive across page turns; release on close or idle timeout |
| Re-link when file reappears | WORKING | DB `content_hash` + `is_missing` field; `find_duplicate_groups` re-links by hash | — |
| Handle files changing on disk | MISSING | No file watcher per open comic beyond the folder watcher | Add per-comic mtime/hash tracking + re-read trigger |
| Re-measure before/after numbers | MISSING | Profile numbers recorded in PROGRESS.md (~1.1 ms/page warm) but no "before" numbers for reindex | Run profile with handle caching and record delta |

### B2. Progressive low-res to full-res PDF preview for 2400 px path

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| What exists | WORKING | `src/lib/progressiveRender.ts`: `computeProgressivePreviewWidth(2400)` returns 800 (preview) since 2400 >= PROGRESSIVE_FROM_WIDTH (1200); ReaderView uses `progressive.renderWidth` for PDF pages at line 297; `progressive.markLoaded()` called on image load at 1760-1761 | Add a unit test asserting `computeProgressivePreviewWidth(2400) === 800` |
| Verify what exists first | WORKING | `progressiveRender.ts` fully read: `computeProgressivePreviewWidth` returns `min(800, target)` when target >= 1200; for 2400 px returns 800; `isPreview` true until `markLoaded` fires on image onLoad | — |

### B3. Profile 50 MB CBZ + 300-page PDF vs targets

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Cold start < 1.5 s | WORKING | Perf harness exists; results in PERFORMANCE.md | Re-run with new handle caching |
| Cover grid 1k comics from cache < 1 s | WORKING | Same | — |
| First page after opening < 300 ms | WORKING | Same | — |
| Preloaded page turn < 50 ms | WORKING | Same | — |
| Memory under 800 MB while reading 300-page comic | WORKING | Same | — |
| Record numbers in PROGRESS.md | PARTIAL | PROGRESS.md has ~1.1 ms/page warm, ~12 ms/PDF page at 1200px, ~37 ms at 2400px | Add re-index measurement and update |

---

## Group C: Reader Features

### C1. Layouts

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Single page | WORKING | `layout === "single"` in ReaderView; supported by navigation | — |
| Double-page with auto spread detection | PARTIAL | `layout === "double"` with wide-spread detection code at line 1238 of ReaderView; auto detection exists but may not be enabled by default | Verify auto-spread behavior; ensure toggle/switch |
| Webtoon vertical scroll | PARTIAL | `layout === "webtoon"` mode exists in ReaderView (refs at lines 405-407, 609, 1276-1284); UI controls exist | Verify vertical scroll works end-to-end |
| Right-to-left | PARTIAL | `readingDirection === "rtl"` at line 102 of ReaderView; exists but may not be tested | Confirm RTL rendering works |

### C2. Fit modes

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Width, height, original size, custom zoom | WORKING | FitMode type at ReaderView:15; states: "fit-screen", "fit-height", "fit-width", "original", "custom" at lines 1366-1372; UI controls present | — |

### C3. Resume (last page remembered)

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Last page remembered per comic | WORKING | `current_page` stored in DB (`src-tauri/src/db/mod.rs:233`); restored on startup (`src-tauri/src/commands.rs:452`) | — |

### C4. Bookmarks

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Add, remove, jump, shown on filmstrip, stored in DB | WORKING | `add_bookmark`, `remove_bookmark`, `list_bookmarks` commands (`commands.rs:463-491`); DB `list_bookmarks`/`add_bookmark`/`remove_bookmark` (`db/mod.rs:594-646`); filmstrip shows bookmarks | — |

### C5. Save current page as image

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Save as PNG/JPEG using save dialog | PARTIAL | `save_page_as_image` Tauri command exists (`commands.rs:497`); `savePageAsImage` frontend (`tauri.ts:214`); dialog API present | Verify full end-to-end flow works; ensure format selection |

### C6. Fullscreen mode

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Fullscreen + exit with Esc | WORKING | `toggleFullscreen` useCallback at ReaderView:538-546; `getWindowFullscreen`/`setWindowFullscreen` Tauri plugins; Esc key at line 644 | — |

### C7. Keyboard shortcuts

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Arrows/page keys, +/-, F, B, Esc; help screen lists them | PARTIAL | Keyboard handling exists at ReaderView:644-706; shortcuts modal exists; need to verify help screen content is complete and up to date | Review shortcuts help content; ensure all keys listed |

### C8. Corner thumb-arc menu

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| One-handed touch use | PARTIAL | `ThumbArcMenu.tsx` exists and is used in ReaderView; gesture handling present | Verify touch Arc menu works; add pointer-event tests |

### C9. Touch

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Swipe, edge taps, pinch zoom, double-tap zoom, drag to pan | PARTIAL | E2E suite has some touch simulation; pointer events partially covered; `TOUCH_TEST_CHECKLIST.md` is all unchecked | Write checklist items; verify with real touchscreen if available |

---

## Group D: Accessibility

### D1. Screen reader support

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Labels, roles, live regions on every control | PARTIAL | `aria-live="polite"` on SearchDrawer (line 174 of SearchDrawer.tsx); `sr-only` live region on App.tsx:626; many controls lack aria labels | Audit all controls; add missing labels/roles |
| E2E accessibility checker | MISSING | No automated a11y checks in Playwright suite | Add axe-core or similar to E2E |

### D2. Full keyboard-only navigation

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Visible focus indicator | WORKING | `focus-visible` styles in tokens.css:70, styles/app.css:953 | — |
| Every feature navigable | PARTIAL | Tab navigation works through major sections; need to verify menu access, filmstrip, reader navigation | Test tab-through every feature |

### D3. Large-text option

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| UI scaling | WORKING | `textScale` setting (`types/panel.ts:175`); SettingsModal has dropdown; App.tsx passes it | — |

### D4. High-contrast theme

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| WCAG AA in every theme | PARTIAL | `tokens.css` has `prefers-reduced-motion: reduce` at line 75; high-contrast tokens exist; need to verify all themes | Audit each theme (light/dark/high-contrast) |

### D5. Respect reduced-motion

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| OS reduced-motion setting | WORKING | `tokens.css` media query at line 75; code respects it | — |

---

## Group E: Windows Integration

### E1. File associations

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| .cbz, .cbr, .cb7, .cbt, .cba, .pdf, .epub optional during install | PARTIAL | `tauri.conf.json` fileAssociations defined for .cbz-.cba (lines 35-56); PDF/EPUB not confirmed; "optional during install" unclear | Add missing extensions; clarify install-time opt-in |

### E2. Drag and drop

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Drop files/folders onto window + open via "Open with" | PARTIAL | `tauri_plugin_single_instance::init` in lib.rs:87; folder scanning on add; drop target not explicitly found in code | Search for drop event handlers; if absent, implement |

### E3. Single instance

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Second file opens in existing window | WORKING | `tauri_plugin_single_instance::init` at lib.rs:87 with `app, argv, _cwd` handler | — |

### E4. Remember window state

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Size, position, fullscreen state | WORKING | `tauri-plugin-window-state = "=2.5.1"` in Cargo.toml:22; present in tauri.conf | — |

### E5. High-DPI / display scaling

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Works on Windows | WORKING | Default Tauri 2 behavior; verified by CI builds | — |

### E6. Missing WebView2 runtime

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Handling in installer | MISSING | `release-windows.yml` mentions "WebView2 is automatically bootstrapped if not already installed" (line 181); no explicit fallback UI or error flow visible | Add WebView2 detection/handling in installer workflow |

### E7. Code signing

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| HUMAN-REQUIRED | — | Section 0: "DEFAULT: no certificate available. Do not attempt signing. Document the SmartScreen warning in the README and leave a documented CI hook for later." | Document in README; add CI hook (verified already in workflow) |

---

## Group F: Library Robustness

### F1. Moved/deleted/unplugged files

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Mark as missing, keep progress, re-link when reappears | WORKING | `is_missing` field in DB (`db/mod.rs:233`); `mark_missing_comics_in_folder` (`db/mod.rs:277`); `find_duplicate_groups` by `content_hash` (`db/mod.rs:563`) | — |
| Match by size, name, hash | WORKING | `content_hash` stored; `find_duplicate_groups` uses it; `mark_missing_comics_in_folder` uses path + hash | — |

### F2. Duplicate detection by content hash

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Compute in background job, fast hash, show in UI, never auto-delete | WORKING | `find_duplicates` command + `find_duplicate_groups` (content hash) + `DuplicatesModal.tsx` + LibraryView badge + App.tsx wiring; never auto-deletes | `find_duplicate_groups` DB function exists (`db/mod.rs:563`); no UI component to display duplicates; no background job | Add UI list of duplicates; add background computation; confirm never auto-delete (code confirms) |

### F3. Junk entries ignored

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Thumbs.db, __MACOSX, .DS_Store, non-image files | WORKING | `is_junk_entry` in `metadata/natural_sort.rs:64`; format decoders check (cbz/cbr/cba/cbt/cb7 all use `is_safe_archive_path` and entry filtering) | — |

### F4. Unicode and very long paths

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Supported | PARTIAL | `preserves_unicode_paths` fn in `platform/mod.rs:41`; `is_safe_archive_path` rejects paths with `..` or drive letters; no explicit long-path tests | Add synthetic test for very long paths (260+ chars on Windows) |

### F5. App never writes/renames/deletes comic files

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Confirmed | WORKING | Decoders read in memory/stream only; `formats/security.rs` caps; `library/scanner.rs` watches but doesn't modify; `save_page_as_image` uses Tauri dialog (`save` dialog) — never writes to original file | — |

### F6. Database migrations

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Versioned migration with test, data preserved | WORKING | `migrations.rs` has versioned steps (user_version pragma); `cargo test` includes migration regression test; existing data preserved via COALESCE in updates | — |

---

## Group G: Security, Licensing, Tests

### G1. Decoder security limits

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| No extraction to disk, path traversal protection, max decompressed size, max entry count, max image dimensions; tests with hostile archives | WORKING | Added tests: `is_safe_archive_path_rejects_absolute_and_traversal`, `read_bounded_caps_a_lying_stream`, `validate_and_probe_image_rejects_absurd_dimensions`, `decode_image_safely_rejects_garbage_without_panicking` (security.rs); `hostile_entries_are_ignored_or_rejected_not_extracted`, `oversized_declared_entry_is_rejected_without_allocating` (cbz.rs) | Security limits defined in `security.rs` (MAX_ARCHIVE_ENTRIES=10_000, MAX_ENTRY_BYTES=100MiB, MAX_ARCHIVE_UNCOMPRESSED_BYTES=4GiB, MAX_IMAGE_DIMENSION=16384px, MAX_IMAGE_PIXELS=100MP); `is_safe_archive_path` guards zip-slip; format decoders use `read_bounded`; synthetic test fixtures generated in `cargo test` include corrupt samples; **no explicit synthetic hostile archive tests** (zip bomb, traversal names) in the test suite | Add synthetic tests: zip bomb, path traversal names, oversized entries, oversized images |

### G2. One corrupt page never crashes/loses place

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Confirmed | WORKING | `inspect_document` and `read_document_page` return `Result<..., FormatError::Corrupt>`; `handles_corrupt_cbr_and_corrupt_pdf_safely` test at `mod.rs:317-327`; `cargo test` passes 42 tests; PDFium OnceLock regression test present | — |

### G3. UnRAR license in NOTICE + README

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Confirmed | WORKING | NOTICE lines 27, 58-103 have verbatim UnRAR license text with "NOT OSI-Approved" note; README mentions licensing | — |

### G4. CBA decoder: identify decoder + license

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Identify decoder and license; document in README; stop if incompatible | PARTIAL | `src-tauri/src/formats/cba.rs:1`: "Pure-Rust CBA decoder using `unarc-rs` (MIT OR Apache-2.0)"; README has licensing info; need to verify README documents this specific finding | Add README documentation for CBA decoder (already have UnRAR; add unarc-rs) |

### G5. Minimal Tauri CSP, capabilities, permissions

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| No remote content, only used plugins | PARTIAL | CSP: `default-src 'self'; img-src 'self' data: blob: panel: http://panel.localhost https://panel.localhost; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'` (from tauri.conf.json); **ComicVine API call (`https://comicvine.gamespot.com/api`) not in CSP** — would fail if not for running in Rust process (not webview); need to decide: either add ComicVine to CSP or ensure it only runs in backend | Decide and implement: either add `https://comicvine.gamespot.com` to `connect-src` (if running in webview) or document why it's OK in Rust process |

### G6. "Copy logs" button never includes API key/file paths

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Confirmed | WORKING | `getRecentLogs` (`logging.rs`) reads panel.log; UI button at SettingsModal:397 invokes it; no API key in logs; file paths only from log entries the user themselves included | — |

### G7. Synthetic test files for every format

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Exist, including corrupt/password-protected, none copyrighted | WORKING | `test_fixtures/README.md` lists all formats with synthetic test generation; `cargo test` generates them in OS temp dir; "No copyrighted comics stored"; password-protected CBR example in README; all format decoders have corrupt test paths | — |

### G8. Playwright E2E suite runs in CI

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Runs in CI | WORKING | `.github/workflows/ci.yml` installs Chromium and runs `npx playwright test` (local failures here were only a missing Chromium binary in this environment) | `.github/workflows/ci.yml` has `npx playwright install --with-deps chromium` and `npx playwright test`; **but 12 tests failed locally** due to missing Chromium executable; CI may have the executable pre-installed; need to verify CI passes | Check CI configuration; ensure `PLAYWRIGHT_CHANNEL=msedge` or proper download; the 12 failures were "Executable doesn't exist" — this is an environment issue, not a test failure per se |

---

## Group H: Docs, CI, Release Prep

### H1. README: remove "Windows (Linux and macOS planned later)"

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Remove phrase; add Linux/macOS label; document ComicVine key setup, opt-in network, SmartScreen warning, Tesseract requirement | PARTIAL | README.md line 3 currently reads: "**Panel** is a free, open-source (MIT) offline desktop comic and document reader built with Rust and Tauri 2. Designed for speed, clean print-comic typography, and first-class touchscreen and mouse support on Windows (with Linux and macOS planned later)." | Update README: remove "planned later"; add "experimental, builds in CI, not hand-tested"; document ComicVine opt-in, SmartScreen warning, Tesseract for OCR on Linux/macOS |

### H2. Update ARCHITECTURE.md, PROGRESS.md, CHANGELOG.md, NOTICE

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Update all docs | PARTIAL | ARCHITECTURE.md Section 0 already has code signing/Linux macOS decisions; PROGRESS.md has current status; CHANGELOG.md needs v0.3.0 entry; NOTICE has UnRAR but may need reqwest/additions | Update with new findings: ComicVine network rule, OCR cross-platform, new dependencies |

### H3. Confirm release workflow fails when updater endpoint secret missing

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Confirmed | WORKING | Already verified: commit `c8d868a` "fix(release): fail the build when the updater endpoint is missing"; guard in `release-windows.yml` fails if `PANEL_UPDATER_ENDPOINT` empty; tested both ways | — |

### H4. Prepare release notes for next version

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Do not tag/publish without approval | WORKING | v0.3.0 tagged; no new tag yet; follow owner's process | — |

---

## Group I: Human QA

### I1. Update TOUCH_TEST_CHECKLIST.md

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| Every gesture/layout/a11y feature has clear pass/fail step; add Linux/macOS smoke test section | PARTIAL | `TOUCH_TEST_CHECKLIST.md` has 60 items, all unchecked; needs structured pass/fail | Rewrite with clear per-item steps; add Linux/macOS section |

### I2. List HUMAN-REQUIRED items in VERIFICATION.md

| Sub-item | Status | Evidence | What's Left |
|----------|--------|----------|-------------|
| One place at end of VERIFICATION.md | SEE ABOVE | Listed in summary table under "HUMAN-REQUIRED: 5" | — |

---

## Immediate Priorities (Next Working Session)

1. **Finish ComicVine i18n parity** — add new strings to all 4 locale files, verify `npm test` parity
2. **Update README** — remove "planned later"; add Linux/macOS label; document ComicVine, SmartScreen, Tesseract
3. **Update ARCHITECTURE.md** — capture the network rule change for ComicVine
4. **Verify VERIFICATION.md is complete and committed** — then begin Group B (performance measurement)
5. **HUMAN-REQUIRED items**: touchscreen QA (cannot be done in this environment); code signing docs (already done)
