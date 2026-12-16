# Panel — Progress Tracker

## Current Phase
**Phase 3 (v0.3)** — Complete! All Windows v0.1–v0.3 phases are delivered and verified.

## Done (Phase 1 / v0.1)
- **Commits 1–7:** Tauri 2 + React + TypeScript scaffold, SQLite v1 library/bookmarks/settings, hostile-safe decoders for all 8 formats (CBZ, CBR, CB7, CBT, CBA, PDF, EPUB, TXT), recursive scanner + `notify` watcher + bounded cache + `panel://` protocol, print-comic/high-contrast/light themes + English i18n + Library UI, zero-chrome Reader UI with unified Pointer Events gestures + ThumbArcMenu + ShortcutsModal, SettingsModal + user-approved updater + Windows CI.

## Done (Phase 2 / v0.2)
- **Commits 8–13:** SQLite v2 migration (credits, summary, collections, reading arcs, panel guides, page ticks, text/OCR index), Tags & Collections bar, hold/right-click Instant Peek with scrubbable interior page strip, 3D perspective Longbox view with hover-thickness spines, Arc Strip reading-order timelines, Guided Panel View with 25% dim mask + drag-to-draw panel editor + filmstrip chapter/splash ticks, in-page text search (direct PDF/EPUB/TXT + pausable offline `Windows.Media.Ocr` cached in SQLite), and Phase 2 docs.

## Done (Phase 3 / v0.3)
- **Commit 14 (WCAG Spot Color & Settings):** Upgraded `sample_spot_color` to guarantee WCAG AA (>= 4.5:1) contrast against `#111111` charcoal (with clean fallback to neutral accent), and added backwards-compatible `defaultPaperStock` and `spotColorSampling` settings.
- **Commit 15 (Paper-Stock Looks & Image Adjustments):** Added hardware-friendly Paper Stock toggle (`Raw Digital`, warm matte `Newsprint`, `Glossy`), live `DisplayEffectsPopover` (brightness, contrast, grayscale, invert, reset), and dynamic cover spot-color toggle honoring High-Contrast accessibility override.
- **Commit 16 (Multi-Language i18n):** Added complete Spanish (`es`), French (`fr`), and Japanese (`ja`) translation bundles with dynamic `<html lang>` sync and automated Vitest key/placeholder parity checks.
- **Commit 17 (Phase 3 Docs & Final Verification):** Updated `ARCHITECTURE.md`, `PROGRESS.md`, `CHANGELOG.md`, and `README.md`; verified all 30 Rust tests, 28 Vitest tests, `cargo fmt`, `cargo clippy -- -D warnings`, `tsc -b && vite build`, and `panel.exe` build.
- **Post-v0.3 Desktop Polish:** Fixed updater plugin default config (`19b13ff`), fit-to-screen full-page default & midpoint pinch / non-conflicting edge taps (`7b461d0`), native-resolution zoomed rendering & raised PDFium render caps (`2f9cba2`), and native Windows Precision Touchpad & mouse wheel/side-button support.

## In Progress
- None (Phases 1, 2, and 3 complete; ready for physical touchscreen testing via `TOUCH_TEST_CHECKLIST.md`, real-file performance profiling, and future Linux/macOS builds).

## Known Bugs / Notes
- Offline OCR targets Windows 10/11 via `Windows.Media.Ocr` (`src-tauri/src/platform/ocr.rs`); non-Windows targets return a clear message until Linux/macOS builds are added.
- Run `npm run tauri dev` on Windows to verify interactively, and complete `TOUCH_TEST_CHECKLIST.md` on a touchscreen device.

## Next 3 Tasks (Later Roadmap — Awaiting User Direction)
1. Linux and macOS target builds + cross-platform OCR backend (`ocrs` or Tesseract) inside `src-tauri/src/platform/ocr.rs`.
2. Windows code signing setup and signed Tauri updater manifest publishing on GitHub Releases.
3. Benchmark profiling on a 50 MB CBZ and 300-page PDF + Playwright E2E UI smoke suite.
