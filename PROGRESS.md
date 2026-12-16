# Panel — Progress Tracker

## Current Phase
**Phase 1 (v0.1)** — Foundation & core reader.

## Done
- **Commit 1 (Scaffold):** Repository initialized (`main` branch, MIT `LICENSE`, `NOTICE`, `README.md` with CBA/ACE & UnRAR licensing disclosures, `CHANGELOG.md`, `TOUCH_TEST_CHECKLIST.md`, `ARCHITECTURE.md`, `PROGRESS.md`). Tauri 2 + React + TypeScript + Vite scaffold with strict CSP, Windows file associations, single-instance handling, window state persistence, and bounded local file logger. All checks green (`cargo fmt`, `cargo clippy`, `cargo test`, `vitest`, `tsc`, `vite build`).
- **Commit 2 (Database & Metadata):** SQLite (`rusqlite` bundled) database with versioned migrations (`user_version = 1`), WAL mode, folders/comics/bookmarks/tags/settings tables, fast SHA-256 content fingerprinting, automatic move/rename re-linking preserving progress and bookmarks, hash-based duplicate detection, `ComicInfo.xml` & filename metadata parsers, natural page sorting, and junk-entry filtering. 14 Rust unit tests passing.
- **Commit 3 (All 8 Format Decoders):** Hostile-safe, in-memory decoders for CBZ (`zip`), CBR (`unrar` behind panic-isolated wrapper + verbatim RARLAB license in `NOTICE`/`README`), CB7 (`sevenz-rust2`), CBT (`tar`), CBA (`unarc-rs`), PDF (`pdfium-render`), EPUB (`zip` + XSS-safe XHTML text extractor), and TXT. Zip-slip, zip-bomb, max-dimension, and password/DRM guards plus synthetic fixture tests. 23 Rust unit tests passing.
- **Commit 4 (Scanner, Watcher, Cache & Commands):** Recursive folder scanner (`walkdir`), debounced `notify` auto-watcher, on-disk cover/filmstrip/PDF cache keyed by `(path, size, mtime)`, bounded 192 MiB RAM LRU page cache with worker-thread lookahead preloading (`rayon`), async `panel://` URI scheme protocol for zero-Base64 image streaming, save-page-as-image, and full Tauri IPC command layer. 27 Rust unit tests passing.
- **Commit 5 (Themes, i18n & Library UI):** Print-comic (`#111111`), High-Contrast (WCAG AA), and Light themes via CSS variables with hard zero-blur shadows, 1.5px ink borders, halftone hover/shimmer accents, and >=44px touch targets; externalized English i18n bundle; typed Tauri IPC & `panel://` bridge; `LibraryView`, progressive `ComicCard`, and `DuplicatesModal`. 7 Vitest tests + `tsc` + `vite build` passing.
- **Commit 6 (Reader UI & Gestures):** Zero-chrome `ReaderView` with stepped `<250ms` HUD transitions, single/double-page spread (with automatic wide-spread detection), webtoon vertical scroll, RTL manga mode, fit modes, windowed `Filmstrip` scrubber with bookmark ticks, bookmarks popover, save-current-page as PNG/JPEG, fullscreen, `TextReaderPane` for EPUB/TXT, unified Pointer Events (inertial swipe, thumb edge taps, pinch-to-zoom crisp re-render, double-tap zoom, drag-to-pan), one-handed corner `ThumbArcMenu`, mouse wheel / `Ctrl+Wheel`, and `ShortcutsModal`. 13 Vitest tests + `tsc` + `vite build` passing.

## In Progress
- **Commit 7:** `SettingsModal` (themes, text scaling, reader defaults, touch sensitivity, folder management, language selector, Copy Logs, user-approved Tauri updater check), complete `App.tsx` orchestration (drag-and-drop, OS launch files, live watcher/thumbnail events, ARIA live status), GitHub Actions Windows NSIS/MSI release CI, and final full verification.

## Known Bugs
- None yet.

## Next 3 Tasks
1. **Commit 2:** Implement SQLite library database (`rusqlite`), schema migrations, `ComicInfo.xml` & filename metadata parser, natural sort, and unit tests.
2. **Commit 3:** Implement hostile-safe decoders for CBZ, CBR (isolated UnRAR wrapper + verbatim RARLAB license in `NOTICE`/`README`), CB7 (`sevenz-rust2`), CBT, CBA (`unarc-rs`), PDF (`pdfium-render`), EPUB, and TXT with synthetic test fixtures (valid, corrupt, password-protected).
3. **Commit 4:** Implement recursive folder scanner, `notify` watcher, on-disk thumbnail & page cache, worker-thread preloading, `panel://` custom protocol, and Tauri backend commands.
