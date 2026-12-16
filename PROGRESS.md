# Panel — Progress Tracker

## Current Phase
**Phase 1 (v0.1)** — Complete; awaiting user review and approval before starting Phase 2 (v0.2).

## Done (Phase 1 / v0.1)
- **Commit 1 (Scaffold):** Repository initialized (`main` branch, MIT `LICENSE`, `NOTICE`, `README.md`, `CHANGELOG.md`, `TOUCH_TEST_CHECKLIST.md`, `ARCHITECTURE.md`, `PROGRESS.md`), Tauri 2 + React + TypeScript + Vite scaffold with strict CSP, Windows file associations, single-instance handling, window-state persistence, and bounded local file logging.
- **Commit 2 (Database & Metadata):** Bundled SQLite (`rusqlite`) with versioned migrations (`user_version = 1`), WAL mode, SHA-256 content fingerprinting, automatic move/rename re-linking preserving progress and bookmarks, duplicate detection, `ComicInfo.xml` & filename metadata parsers, natural page sorting, and junk-entry filtering.
- **Commit 3 (All 8 Format Decoders):** Hostile-safe in-memory decoders for CBZ, CBR (isolated UnRAR wrapper + verbatim RARLAB license in `NOTICE`/`README`), CB7 (`sevenz-rust2`), CBT, CBA (`unarc-rs`), PDF (`pdfium-render`), EPUB (XSS-safe text chapter extraction), and TXT, with synthetic fixture tests.
- **Commit 4 (Scanner, Watcher, Cache & Commands):** Recursive folder scanner (`walkdir`), debounced `notify` auto-watcher, on-disk cache keyed by `(path, size, mtime)`, bounded 192 MiB RAM LRU page cache with `rayon` lookahead preloading, async `panel://` protocol, save-page-as-image, and Tauri IPC command layer.
- **Commit 5 (Themes, i18n & Library UI):** Print-Comic (`#111111`), High-Contrast (WCAG AA), and Light themes, externalized English i18n, typed Tauri API bridge, progressive `ComicCard` cover grid, sort/filter/folder controls, and `DuplicatesModal`.
- **Commit 6 (Reader UI & Gestures):** Single/double-page spread (auto wide-spread detection), webtoon scroll, RTL manga, fit modes, stepped zero-chrome HUD, windowed `Filmstrip` scrubber with bookmark ticks, bookmarks, save page, fullscreen, EPUB/TXT `TextReaderPane`, unified Pointer Events (swipe momentum, edge taps, pinch zoom, double-tap, drag pan), corner `ThumbArcMenu`, and `ShortcutsModal`.
- **Commit 7 (Settings, Updater, CI & Full Verification):** `SettingsModal` (themes, text scaling, reader defaults, touch sensitivity, folder management, language, Copy Logs, user-approved updater check), full `App.tsx` orchestration (drag-and-drop, OS launch files, live watcher/thumbnail events, ARIA live status), GitHub Actions CI & Windows NSIS/MSI release workflow, and full Rust + frontend build/test verification.

## In Progress
- None (Phase 1 complete — paused for user review & manual touch testing via `TOUCH_TEST_CHECKLIST.md` before Phase 2).

## Known Bugs / Notes
- `pdfium.dll` is downloaded automatically during tagged Windows CI releases (`release-windows.yml`). For local source dev testing of PDF files, place `pdfium.dll` from `bblanchon/pdfium-binaries` next to `panel.exe` or set `PDFIUM_DLL_PATH`; otherwise Panel displays a clear non-crashing message explaining why PDF rendering is unavailable.
- Real touchscreen gestures require physical device verification using `TOUCH_TEST_CHECKLIST.md`.

## Next 3 Tasks (Phase 2 — v0.2, Awaiting Approval)
1. Tags and collections UI backed by the existing `tags` and `comic_tags` SQLite tables.
2. Longbox perspective view, Arc Strip reading-order timeline, and Instant Peek cover popover.
3. Guided panel-by-panel view, filmstrip chapter ticks, PDF text search, and pausable background OCR cached in SQLite.
