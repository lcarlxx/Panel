# Changelog

All notable changes to **Panel** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.6.0] - 2026-12-22

### Added
- **EPUB horizontal pagination:** new *Single Page* and *2-Page Spread* layouts that turn pages horizontally instead of scrolling down. Navigate with arrow keys, PageUp/PageDown, Space, Home/End, edge buttons, a bottom Prev/Next bar, mouse wheel, or horizontal swipe. Press `L` or use the HUD button to cycle Scroll / Single Page / 2-Page Spread.
- **New Panel logo:** applied to the app icon (exe, taskbar, installers), favicon, library header, and README.

### Changed
- In paginated EPUB modes the chapter title lives in the fixed bottom bar and cover images are sized to fit one page, so title, cover, and navigation stay together.

## [Unreleased] - Next release (draft)

### Added
- **ComicVine online metadata (opt-in):** Instant Peek can fetch series, issue number, year, writer, penciller, and synopsis from ComicVine using your own free API key. It only runs when you press "Fetch online metadata", never in the background or during scans.
- **Cross-platform OCR backend:** text extraction on Linux and macOS now drives a Tesseract-compatible binary as a subprocess (engine from `PANEL_OCR_ENGINE`, else `tesseract` on `PATH`), so the build needs no native OCR dev packages.
- **Per-comic archive handle caching:** page turns reuse an open archive handle and index instead of reopening and re-indexing the file on every read, with a 30 s idle timeout, LRU eviction, and size+mtime change detection.

### Changed
- Linux and macOS are now labeled *experimental*: they build and pass CI but are not hand-tested.
- The light theme accent was darkened so accent text meets WCAG AA (4.5:1) on the canvas in every theme.

### Security
- New hostile-archive tests cover path-traversal entry names, oversized declared entries, and absurd image dimensions; none are ever extracted to disk.

## [0.3.0] - Unreleased (Phase 3 Complete)

### Added
- **Paper-Stock Looks:** Lightweight hardware-friendly reader toggle for Raw Digital (default), warm matte Newsprint, and Glossy modern looks, configurable per session and as a Settings default.
- **Image Adjustments:** Live reader popover (`Look`) with brightness (50%–150%), contrast (50%–150%), grayscale, invert colors, and one-click reset.
- **WCAG-Safe Spot Color Sampling:** Enforced >= 4.5:1 WCAG AA contrast on cover-sampled spot colors against `#111111`, plus a Settings toggle (`Sample Cover Spot Color`) that always defers to the High-Contrast theme.
- **Additional UI Languages:** Complete Spanish (`es`), French (`fr`), and Japanese (`ja`) translation bundles with automated key/placeholder parity tests and dynamic `<html lang>` synchronization.
- **Signed Windows Releases:** Release builds now produce update artifacts signed with a Tauri Minisign key plus a signed `latest.json` manifest, and Authenticode-sign the NSIS/MSI installers when a certificate is configured. See [`docs/RELEASING.md`](./docs/RELEASING.md).
- **Performance Profiling Harness:** Deterministic 50 MB CBZ and 300-page PDF fixture generator (`npm run perf:fixtures`) and a release-mode benchmark (`npm run perf:run`). Results in [`PERFORMANCE.md`](./PERFORMANCE.md).
- **Playwright UI Smoke Suite:** 12 end-to-end tests driving the real UI in Chromium against an in-memory Tauri IPC mock (`npm run test:e2e`), wired into CI.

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
