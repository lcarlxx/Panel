# Panel — Progress Tracker

## Current Phase
**Phase 2 (v0.2)** — Complete; awaiting user review and approval before starting Phase 3 (v0.3).

## Done (Phase 1 / v0.1)
- **Commits 1–7:** Tauri 2 + React + TypeScript scaffold, SQLite v1 library/bookmarks/settings, hostile-safe decoders for all 8 formats (CBZ, CBR, CB7, CBT, CBA, PDF, EPUB, TXT), recursive scanner + `notify` watcher + bounded cache + `panel://` protocol, print-comic/high-contrast/light themes + English i18n + Library UI, zero-chrome Reader UI with unified Pointer Events gestures + ThumbArcMenu + ShortcutsModal, SettingsModal + user-approved updater + Windows CI.

## Done (Phase 2 / v0.2)
- **Commit 8 (SQLite v2 & Backend Layer):** Versioned SQLite migration `v1 -> v2` adding `writer`/`penciller`/`summary`, `collections`, `collection_comics`, `reading_arcs`, `arc_items`, `panel_guides`, `page_ticks`, and `page_text_index`; extended `ComicInfo.xml` parser to capture credits, synopsis, and `<Pages>` chapter/splash ticks; added full Phase 2 DB IPC commands.
- **Commit 9 (Tags, Collections & Instant Peek):** Tag & Collection creation/filtering bar in `LibraryView`; hold (420ms long-press) or right-click `InstantPeekModal` showing credits, synopsis, quick tag/collection editing, and a scrubbable interior page strip that jumps straight into any page.
- **Commit 10 (Longbox View & Arc Strip):** 3D perspective `LongboxView` with touch/wheel/keyboard flicking and hover-visible spines scaled by page count for trades and omnibuses; horizontal `ArcStrip` timeline linking issues across folders with progress tracking, 1-click Continue Arc, and inline issue reordering.
- **Commit 11 (Guided Panel View & Filmstrip Ticks):** Panel-by-panel Guided View with smooth camera framing, 75% matte veil dimming surrounding panels to 25% opacity, `--spot-color` active panel border, drag-to-draw panel editor with LTR/RTL grid presets persisted in SQLite, and distinct chapter (`CH`) + splash-page (`SP`) ticks on the filmstrip and progress bar.
- **Commit 12 (In-Page Text Search & Pausable Offline OCR):** Direct PDF text-layer extraction (`pdfium-render`) and EPUB/TXT indexing, isolated offline Windows OCR (`Windows.Media.Ocr` via MIT/Apache-2.0 `windows` crate), pausable background `OcrJobManager` cached per page in SQLite with live progress events, and in-reader `SearchDrawer` (`Ctrl+F` / `/`) jumping directly to matched pages.
- **Commit 13 (Phase 2 Docs & Final Verification):** Updated `ARCHITECTURE.md`, `PROGRESS.md`, `CHANGELOG.md`, `NOTICE`, and `README.md`; verified all 29 Rust tests, 21 Vitest tests, `cargo fmt`, `cargo clippy -- -D warnings`, `tsc -b && vite build`, and `panel.exe` build.

## In Progress
- None (Phase 2 complete — paused for user approval before Phase 3).

## Known Bugs / Notes
- Offline OCR currently targets Windows 10/11 via `Windows.Media.Ocr` (isolated in `src-tauri/src/platform/ocr.rs`); non-Windows targets return a clear message until Linux/macOS builds are added.
- Manual touchscreen testing checklist remains in `TOUCH_TEST_CHECKLIST.md`.

## Next 3 Tasks (Phase 3 — v0.3, Awaiting Approval)
1. Paper-stock look toggle (raw digital default, warm matte newsprint, glossy modern) with lightweight hardware-friendly rendering.
2. Reader image adjustments (brightness, contrast, grayscale, invert) with live preview and reset.
3. Enhanced cover spot-color sampling controls and additional UI languages (e.g., Spanish, French, Japanese) in `src/i18n/`.
