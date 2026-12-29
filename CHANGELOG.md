# Changelog

All notable changes to **Panel** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.7.5] - 2026-12-29

### Added
- **Custom cover page selector (`75ce8d5`):** schema v6 adds `cover_page_index` on `comics` and a `set_comic_cover_page` command so any non-EPUB/TXT page can be set (or reset) as a comic's cover with regenerated thumbnails and accent sampling.
- **Library visibility toggles (`7470cc9`):** Settings toggles for **Show Reading Arcs in library** and **Show Collections bar in library** (with `en`/`es`/`fr`/`ja` translations).
- **Light-mode Cover Flow stage (`de7ba4c`):** styled Cover Flow / Longbox stage for the Light theme.

### Changed
- **Deterministic ComicVine metadata lookup (`75ce8d5`):** derives search hints from the filename (including optional year), prefers two-step `/volumes/` + `/issues/` matching before `/search/`, and single-pass decodes HTML entities and tags in descriptions.
- **Library header & README polish (`7470cc9`, `4e57264`):** refined library header spacing, card badges, README wording, and refreshed screenshots; removed obsolete verification, progress, EPUB audit, and `QA-v0.6.0` docs.
- Updated `USER_AGENT` to `PanelComicReader/0.7.5`.

### Fixed
- **QA, collections, and reader UX fixes (`de7ba4c`, `75ce8d5`, `7470cc9`):** stabilized the Instant Peek scrubber, improved collections/arcs UX, EPUB HUD, CB7/EPUB/PDF handling, scanner/watcher edge cases, filename normalization (preserving decimal issues like `#1.5` and `vol.`/`ch.`), and progressive rendering navigation.

## [0.7.0] - 2026-12-24

### Added
- **Schema v5, unambiguous relink & Backup v2 (`f28e48c`):** two-pass unambiguous file relinking preserving state on moves/renames, cloud-placeholder attribute guard so OneDrive/cloud-only files aren't accidentally triggered, and transactional backup v2 without storing API keys.
- **Safe `.cbl` reading-list import (`2e78e61`):** XXE-safe bounded `.cbl` parser preserving reading order, matched/uncertain/missing classification, preview modal with manual override, and volume extraction from `ComicInfo.xml`/filenames.
- **Per-series GPU scan cleanup presets (`113bfba`):** intensity slider and before/after toggle for scan cleanup applied per series without altering saved page bytes.
- **Multi-match in-book & OCR text search (`7671ebd`):** returns up to 300 total / 50 per-page hits with `match_index`, chapter headings in `SearchDrawer`, and targeted match highlighting and scrolling.
- **EPUB width & highlight toolbar (`7671ebd`):** configurable screen-width slider (`35%–100%` or `Auto`) in the typography drawer, inline chapter highlight rendering, and a draggable selection highlight toolbar.

### Changed
- **File associations & CLI/URI hardening (`5349b9d`):** dropped `.pdf` default file association (PDF reading remains supported in-app) and hardened Windows CLI, verbatim-prefix, URI, and Unicode path argument handling.
- **Removed Guided Panel View UI (`7671ebd`):** removed `GuidedPanelOverlay`, `panelGuide` helpers, unused panel RPC bindings, and related reader/settings/i18n controls.
- Updated `USER_AGENT` to `PanelComicReader/0.7`.

### Fixed
- **Webtoon zoom & scroll tracking (`5319428`, `7671ebd`):** anchored vertical and horizontal scroll position during webtoon zoom and pinch gestures, and added `computeWebtoonActivePage` with pending scroll alignment for continuous reading.

## [0.6.0] - 2026-12-24

### Added
- **Schema v4 & Recommendations 1–10 (`6316dfb`, `e597202`):** added **Series** grouping toggle with stacked series cards and bulk **Apply credits to series**, two-page **spread offset** toggle, **Auto-Crop** margin detection, **Auto Detect** guided panels, `IntersectionObserver` library grid windowing, SQLite-synced EPUB highlights/presets/prefs, **Up Next** next-issue card, configurable **tap zones** and **custom keymap**, offline **reading stats**, **JSON backup/restore** (v1 — note: API-key redaction and full tag/collection/arc/progress export tracked for follow-up), modal **focus traps**, dedicated background thread pool, single-thread PDFium LRU actor cache, CB7/CBT bounded index caches, and optional read-only `ComicInfo.xml` parsing (off by default).
- **Custom right-click page context menu (`34d3ded`):** replaced WebView2's browser `Save as` menu on comic/PDF pages with Panel's own menu (**Save Page…**, **Add/Remove Bookmark**, **Show/Hide Controls**).
- **Native Windows `IFileSaveDialog` (`7cfc566`):** replaced silent `rfd 0.18.0` save dialog with explicit `HRESULT` logging and unowned retry for **Save Page**, **Export Highlights**, and **Export Backup**.
- **EPUB horizontal pagination:** new *Single Page* and *2-Page Spread* layouts that turn pages horizontally instead of scrolling down. Navigate with arrow keys, PageUp/PageDown, Space, Home/End, edge buttons, a bottom Prev/Next bar, mouse wheel, or horizontal swipe. Press `L` or use the HUD button to cycle Scroll / Single Page / 2-Page Spread.
- **New Panel logo:** applied to the app icon (exe, taskbar, installers), favicon, library header, and README.
- **EPUB typography & annotation controls:** real hyphenation toggle (`Hyphenation`), inline highlight note editing, custom preset deletion, and TTS Pause/Resume.
- **Library & reader control wiring:** global tag deletion (`delete_tag`), chapter-tick toggle/removal (`delete_page_tick`), confirmation dialogs on collection/arc/entry deletion, and `Remove from library` in Instant Peek.
- **Crash recovery & isolated env overrides:** monochrome React `ErrorBoundary`, native Windows startup error dialog, and optional `PANEL_DATA_DIR` / `PANEL_CACHE_DIR` overrides.

### Changed
- **Smooth GPU-composited HUD transitions:** replaced choppy 4-step `steps(4, end)` transitions on the reader HUD, filmstrip, progress ring, and thumb-arc menu with smooth `cubic-bezier(0.2, 0.8, 0.2, 1)` animations using `translate3d` and `will-change`.
- **Debounced library search** (100 ms) and removed duplicate mount-time `refreshLibrary()` call.
- **TXT reader pagination:** oversized single paragraphs now split cleanly at word boundaries.
- **Schema v3 (non-destructive):** added `title_manual` and `metadata_source` columns to protect manual renames and ComicVine edits across rescans, plus `(file_size, modified_time)` signatures on `page_text_index` to invalidate stale OCR.
- In paginated EPUB modes the chapter title lives in the fixed bottom bar and cover images are sized to fit one page, so title, cover, and navigation stay together.
- Updated `USER_AGENT` to `PanelComicReader/0.6`, Shortcuts modal (`O`, `Ctrl+K`, mouse side buttons, `Ctrl+Wheel`/`Shift+Wheel`), README (`v0.6.0`, 16 E2E tests), and refreshed screenshots.

### Fixed
- **Playwright E2E mock:** added missing `isMaximized`, `onResized`, `minimize`, `toggleMaximize`, and `close` methods to `src/e2e/tauriWindow.ts` (`BUG-01`).
- **EPUB 3 nav TOC:** stopped latching onto `<nav epub:type="landmarks">` before `<nav epub:type="toc">` (`BUG-02`).
- **SQLite search & Unicode:** escaped `LIKE` wildcards (`%`, `_`, `\`) and added Unicode-safe case folding (`BUG-03`).
- **Case-insensitive dedup:** tags, collections, and reading arcs now deduplicate case-insensitively (`BUG-04`).
- **Overlapping folder deletion:** removing a parent folder now reassigns child comics to the longest remaining tracked folder instead of deleting them (`BUG-06`).
- **Trackpad pinch-to-zoom & EPUB zoom (`d8e285d`):** restored `"zoomHotkeysEnabled": true` so WebView2 forwards DirectManipulation `wheel + ctrlKey` pinch gestures on Windows while preventing chrome zoom via capture-phase JS listeners; added EPUB pinch and font-size zoom (`+`/`-`/`0`); fixed pinch settle race and `ComicCard` focus ring.
- **Reader HUD layout (`68c2c73`, `b3791d5`, `7cfc566`):** aligned wrapped top HUD controls underneath `Single`, word-wrapped long HUD titles while keeping `← LIBRARY` on one line, and moved the **Up Next** card clear of both the bottom filmstrip and the `☰` Thumb-Arc button.
- **File-writing safety (`7cfc566`):** hardened `save_page_as_image` with empty-path validation, parent directory creation, and logging; fixed `save_text_file` calling `create_dir_all("")` on bare filenames.
- **EPUB keyboard & mouse input:** fixed `Space`/`PageUp`/`PageDown` when comic layout is `webtoon` (`BUG-07`), mouse Back/Forward now step EPUB spreads (`BUG-08`), and initial zoom-hotkey guard (`BUG-09`, refined in `d8e285d`).
- **Cache, watcher & OCR reliability:** unique atomic temp names (`BUG-10`), cache invalidation and longest-folder matching in watcher (`BUG-11`), generation token/pruning/spawn error handling in `OcrJobManager` (`BUG-12`).
- **EPUB search highlight & popups:** replaced regex HTML rewriting with safe DOM `TreeWalker` highlighting (`BUG-16`), closed popups/`ThumbArcMenu` on `Esc`, moved `goToPage` out of state updater, and attached `.catch()` handlers to `openExternalUrl` (`BUG-18`).
- **Settings resilience:** partial-field JSON fallback preserves valid settings including API key (`BUG-19`).
- **Accessibility:** removed nested `<span role="button">` inside `ComicCard` button and restored visible focus outline on `.titlebar-btn:focus-visible` (`BUG-17`).

### Security
- **Fixed OS command injection in `open_external_url` (`SEC-01`):** replaced `cmd /C start` on Windows with direct `ShellExecuteW` and strict `reqwest::Url::parse` HTTPS validation.
- **Hardened EPUB sanitizer (`SEC-02`):** blocked `data:image/svg+xml`, CSS-escaped/protocol-relative/`file:`/`url()` inline styles, and insecure `http://` external links.
- **Redacted Copy Logs (`SEC-03`):** scrubs full local paths and `api_key=` query parameters in `get_recent_logs`.
- **Validated ComicVine `api_detail_url` host (`SEC-04`)** before appending `api_key`.
- **Sanitized EPUB custom CSS (`SEC-06`)** to prevent `}` rule breakout and strip `@import`/`url()`/`expression()`.
- **Hardened `panel://` headers (`SEC-07`):** added `X-Content-Type-Options: nosniff` and restricted CORS origin.

## [0.5.0] - Unreleased (Historical)

*(See git history for v0.4.0–v0.5.0 changes.)*

## [0.3.0] - Unreleased (Phase 3 Complete)

### Added
- **Paper-Stock Looks:** Lightweight hardware-friendly reader toggle for Raw Digital (default), warm matte Newsprint, and Glossy modern looks, configurable per session and as a Settings default.
- **Image Adjustments:** Live reader popover (`Look`) with brightness (50%–150%), contrast (50%–150%), grayscale, invert colors, and one-click reset.
- **WCAG-Safe Spot Color Sampling:** Enforced >= 4.5:1 WCAG AA contrast on cover-sampled spot colors against `#111111`, plus a Settings toggle (`Sample Cover Spot Color`) that always defers to the High-Contrast theme.
- **Additional UI Languages:** Complete Spanish (`es`), French (`fr`), and Japanese (`ja`) translation bundles with automated key/placeholder parity tests and dynamic `<html lang>` synchronization.
- **Signed Windows Releases:** Release builds now produce update artifacts signed with a Tauri Minisign key plus a signed `latest.json` manifest, and Authenticode-sign the NSIS/MSI installers when a certificate is configured. See [`docs/RELEASING.md`](./docs/RELEASING.md).
- **Performance Profiling Harness:** Deterministic 50 MB CBZ and 300-page PDF fixture generator (`npm run perf:fixtures`) and a release-mode benchmark (`npm run perf:run`). Results in [`PERFORMANCE.md`](./PERFORMANCE.md).
- **Playwright UI Smoke Suite:** 16 end-to-end tests driving the real UI in Chromium against an in-memory Tauri IPC mock (`npm run test:e2e`), wired into CI.

### Fixed
- **PDF pages failing to render after the first one:** PDFium was re-bound and destroyed on every call, so the second PDF render, thumbnail, or OCR pass in a session reported "pdfium.dll not found". PDFium is now bound once per process and shared.
- **PDFium not found from a directory path:** library lookup passed a directory to `LoadLibraryExW`, which fails on Windows; the platform library name is now appended.
- **Trackpad & mouse input:** Native Windows Precision Touchpad pinch/pan/swipe, mouse wheel and side buttons, WebView2 pinch-to-zoom, small-delta zoom deadlock, fit-to-screen full-page default, and native-resolution zoomed rendering.

### Changed
- **Filename-only metadata:** Removed `ComicInfo.xml` parsing. Comic details now come from the filename and the optional ComicVine lookup.

## [0.2.0] - Unreleased (Phase 2 Complete)

### Added
- **SQLite Schema v2:** Non-destructive migration adding `writer`/`penciller`/`summary` credits, `collections`, `reading_arcs`, `panel_guides`, `page_ticks`, and `page_text_index`.
- **Tags & Collections:** Create/assign/filter tags and collections from the Library toolbar or Instant Peek.
- **Instant Peek:** Long-press (hold) or right-click any cover to inspect credits, synopsis, tags/collections, and a scrubbable interior page strip with direct page jump.
- **Longbox View:** Stacked 3D perspective cover browser with touch/wheel/keyboard flicking and hover-visible spines scaled by page count so trades and omnibuses look visibly thicker.
- **Arc Strip:** Horizontal reading-order timelines linking issues across folders with progress tracking, 1-click Continue Arc, and inline reordering.
- **Guided Panel View & Filmstrip Ticks:** Panel-by-panel camera framing dimming surrounding artwork to 25% opacity with a spot-color active border, manual drag-to-draw panel editor + LTR/RTL grid presets saved in SQLite, and chapter (`CH`) / splash-page (`SP`) ticks on the filmstrip and progress bar.
- **In-Page Text Search & Pausable Offline OCR:** Direct text search on PDF text layers and EPUB/TXT files, plus a pausable background OCR job (native offline `Windows.Media.Ocr`, cached in SQLite with live progress) and in-reader `SearchDrawer` (`Ctrl+F` / `/`).

## [0.1.0] - Unreleased (Phase 1 Complete)

### Added
- **Desktop Shell & Windows Integration:** Tauri 2 + React + TypeScript + Vite shell with strict offline CSP, optional Windows file associations (`.cbz`, `.cbr`, `.cb7`, `.cbt`, `.cba`, `.pdf`, `.epub`), single-instance handling, window-state persistence, drag-and-drop, high-DPI readiness, bounded local file logging with Copy Logs, and WebView2 bootstrapper config.
- **SQLite Library & Metadata:** Versioned SQLite migrations (`rusqlite` bundled, WAL mode), recursive multi-folder scanning, `notify` auto-watcher, filename metadata extraction, natural page sorting, move/rename re-linking by SHA-256 fingerprint preserving progress and bookmarks, and hash-based duplicate detection.
- **Hostile-Safe Decoders (All 8 Formats):** In-memory streaming decoders with zip-slip, zip-bomb, and max-dimension guards for CBZ (`zip`), CBR (`unrar` behind panic-isolated wrapper + verbatim RARLAB license in `NOTICE`/`README`), CB7 (`sevenz-rust2`), CBT (`tar`), CBA (`unarc-rs`), PDF (`pdfium-render` dynamic loader), EPUB (XSS-safe XHTML text extraction), and TXT.
- **Caching & Preloading:** On-disk thumbnail/filmstrip/PDF cache keyed by `(path, size, mtime)`, bounded 192 MiB RAM LRU page cache, background worker-thread lookahead preloading (`rayon`), and async `panel://` URI scheme delivery.
- **Library & Reader UI:** Print-Comic (`#111111`), High-Contrast (WCAG AA), and Light themes; scalable UI text size; externalized English i18n; progressive cover grid; single/double-page spread (with automatic wide-spread detection), webtoon vertical scroll, and RTL manga layouts; fit modes; stepped zero-chrome HUD; windowed filmstrip scrubber with bookmark ticks; bookmarks; save page as PNG/JPEG; fullscreen; EPUB/TXT chapter view; unified Pointer Events gestures (inertial swipe, thumb edge taps, pinch-to-zoom crisp re-render, double-tap zoom, drag-to-pan), one-handed corner thumb-arc menu, mouse wheel/`Ctrl+Wheel`, and keyboard shortcuts help modal.
- **Settings, User-Approved Updater & CI:** Settings modal with user-approved Tauri updater check, local log export, GitHub Actions CI + tagged Windows NSIS/MSI release installer workflow, and `TOUCH_TEST_CHECKLIST.md`.
