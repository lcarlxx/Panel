# Changelog

All notable changes to **Panel** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - Unreleased (Phase 1 Complete)

### Added
- **Desktop Shell & Windows Integration:** Tauri 2 + React + TypeScript + Vite shell with strict offline CSP, optional Windows file associations (`.cbz`, `.cbr`, `.cb7`, `.cbt`, `.cba`, `.pdf`, `.epub`), single-instance handling, window-state persistence, drag-and-drop, high-DPI readiness, bounded local file logging with Copy Logs, and WebView2 bootstrapper config.
- **SQLite Library & Metadata:** Versioned SQLite migrations (`rusqlite` bundled, WAL mode), recursive multi-folder scanning, `notify` auto-watcher, `ComicInfo.xml` + filename metadata extraction, natural page sorting, move/rename re-linking by SHA-256 fingerprint preserving progress and bookmarks, and hash-based duplicate detection.
- **Hostile-Safe Decoders (All 8 Formats):** In-memory streaming decoders with zip-slip, zip-bomb, and max-dimension guards for CBZ (`zip`), CBR (`unrar` behind panic-isolated wrapper + verbatim RARLAB license in `NOTICE`/`README`), CB7 (`sevenz-rust2`), CBT (`tar`), CBA (`unarc-rs`), PDF (`pdfium-render` dynamic loader), EPUB (XSS-safe XHTML text extraction), and TXT.
- **Caching & Preloading:** On-disk thumbnail/filmstrip/PDF cache keyed by `(path, size, mtime)`, bounded 192 MiB RAM LRU page cache, background worker-thread lookahead preloading (`rayon`), and async `panel://` URI scheme delivery.
- **Library & Reader UI:** Print-Comic (`#111111`), High-Contrast (WCAG AA), and Light themes; scalable UI text size; externalized English i18n; progressive cover grid; single/double-page spread (with automatic wide-spread detection), webtoon vertical scroll, and RTL manga layouts; fit modes; stepped zero-chrome HUD; windowed filmstrip scrubber with bookmark ticks; bookmarks; save page as PNG/JPEG; fullscreen; EPUB/TXT chapter view; unified Pointer Events gestures (inertial swipe, thumb edge taps, pinch-to-zoom crisp re-render, double-tap zoom, drag-to-pan), one-handed corner thumb-arc menu, mouse wheel/`Ctrl+Wheel`, and keyboard shortcuts help modal.
- **Settings, User-Approved Updater & CI:** Settings modal with user-approved Tauri updater check, local log export, GitHub Actions CI + tagged Windows NSIS/MSI release installer workflow, and `TOUCH_TEST_CHECKLIST.md`.
