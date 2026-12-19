# Panel — Progress Tracker

## Current Phase
**Phase 3 (v0.3)** — Complete and hardened. All Windows v0.1–v0.3 features are delivered;
release signing, performance profiling, and the Playwright UI smoke suite are now in place.

## Done (Phase 1 / v0.1)
- **Commits 1–7:** Tauri 2 + React + TypeScript scaffold, SQLite v1 library/bookmarks/settings, hostile-safe decoders for all 8 formats (CBZ, CBR, CB7, CBT, CBA, PDF, EPUB, TXT), recursive scanner + `notify` watcher + bounded cache + `panel://` protocol, print-comic/high-contrast/light themes + English i18n + Library UI, zero-chrome Reader UI with unified Pointer Events gestures + ThumbArcMenu + ShortcutsModal, SettingsModal + user-approved updater + Windows CI.

## Done (Phase 2 / v0.2)
- **Commits 8–13:** SQLite v2 migration (credits, summary, collections, reading arcs, panel guides, page ticks, text/OCR index), Tags & Collections bar, hold/right-click Instant Peek with scrubbable interior page strip, 3D perspective Longbox view with hover-thickness spines, Arc Strip reading-order timelines, Guided Panel View with 25% dim mask + drag-to-draw panel editor + filmstrip chapter/splash ticks, in-page text search (direct PDF/EPUB/TXT + pausable offline `Windows.Media.Ocr` cached in SQLite), and Phase 2 docs.

## Done (Phase 3 / v0.3)
- **Commit 14 (WCAG Spot Color & Settings):** Upgraded `sample_spot_color` to guarantee WCAG AA (>= 4.5:1) contrast against `#111111` charcoal (with clean fallback to neutral accent), and added backwards-compatible `defaultPaperStock` and `spotColorSampling` settings.
- **Commit 15 (Paper-Stock Looks & Image Adjustments):** Added hardware-friendly Paper Stock toggle (`Raw Digital`, warm matte `Newsprint`, `Glossy`), live `DisplayEffectsPopover` (brightness, contrast, grayscale, invert, reset), and dynamic cover spot-color toggle honoring High-Contrast accessibility override.
- **Commit 16 (Multi-Language i18n):** Added complete Spanish (`es`), French (`fr`), and Japanese (`ja`) translation bundles with dynamic `<html lang>` sync and automated Vitest key/placeholder parity checks.
- **Commit 17 (Phase 3 Docs & Final Verification):** Updated `ARCHITECTURE.md`, `PROGRESS.md`, `CHANGELOG.md`, and `README.md`; verified all 30 Rust tests, 28 Vitest tests, `cargo fmt`, `cargo clippy -- -D warnings`, `tsc -b && vite build`, and `panel.exe` build.
- **Post-v0.3 Desktop Polish:** Fixed updater plugin default config (`19b13ff`), fit-to-screen full-page default & midpoint pinch / non-conflicting edge taps (`7b461d0`), native-resolution zoomed rendering & raised PDFium render caps (`2f9cba2`), native Windows Precision Touchpad & mouse wheel/side-button support (`76a5713`), and WebView2 trackpad pinch-to-zoom with the small-delta zoom deadlock fixed (`61b357d`).

## Done (Roadmap item: Release signing)
- **Code signing + signed updater manifest:** `release-windows.yml` now imports an optional Authenticode `.pfx` (thumbprint + SHA-256 + timestamp), always produces `bundle.createUpdaterArtifacts`, injects the updater endpoint from `${{ github.repository }}` via a merged `--config`, fails fast when the updater key is missing, and verifies `*.sig` + `signtool /pa` on every installer. A local Minisign keypair was generated into `.tauri/` (gitignored) and its public key embedded in `tauri.conf.json`. Full procedure in [`docs/RELEASING.md`](./docs/RELEASING.md).

## Done (Roadmap item: Performance profiling)
- **Perf harness:** `scripts/gen-perf-fixtures.mjs` (dependency-free, deterministic) builds a 51.11 MB CBZ (57 pages @ 1600×2400) and a 300-page vector PDF; `src-tauri/tests/perf_profile.rs` (`#[ignore]`d, release-only) reports index, sequential/random read, thumbnail, rasterization, and text-extraction timings. Results and methodology in [`PERFORMANCE.md`](./PERFORMANCE.md): **~1.1 ms/page warm on the 50 MB CBZ**, **~12 ms/page rasterizing PDF at 1200 px**, **~37 ms at 2400 px**.

## Done (Roadmap item: E2E smoke suite)
- **Playwright UI smoke suite:** `tests/e2e/smoke.spec.ts` (12 tests) drives the real React app in Chromium against in-memory Tauri mocks (`src/e2e/`, aliased by `vite.config.ts` only when `PANEL_E2E=1`). Covers library render/search/filter/longbox/Instant Peek, reader resume + keyboard paging + progress persistence + bookmarks + shortcuts + in-page search, and settings theme/language/updater. Runs in CI after the Rust job.

## Bugs fixed during this pass
- **PDFium bind path:** `bind_pdfium` handed a *directory* to `LoadLibraryExW` (fails with `ERROR_MOD_NOT_FOUND`/126); it now appends the platform library name when given a directory.
- **PDFium lifecycle:** PDFium was re-bound and dropped on every call. Because `FPDF_DestroyLibrary` is process-global, the *second* PDF page render/thumbnail/OCR pass in a session failed with "pdfium.dll not found". PDFium is now bound once into a `OnceLock` and shared (`formats::pdf::shared_pdfium`), with a regression test.

## Current verification status
| Check | Result |
| --- | --- |
| `cargo fmt --check` | clean |
| `cargo clippy --all-targets -- -D warnings` | clean |
| `cargo test` | **31 passed** (added the pdfium lifecycle regression test) |
| `npm test` (Vitest) | **34 passed** across 13 files |
| `npx playwright test` (E2E) | **12 passed** |
| `npm run build` (`tsc -b && vite build`) | clean |
| `npm run perf:run` | CBZ + PDF sections complete, 300/300 PDF pages rendered |

## In Progress
- None.

## Known Bugs / Notes
- Offline OCR targets Windows 10/11 via `Windows.Media.Ocr` (`src-tauri/src/platform/ocr.rs`); non-Windows targets return a clear message until Linux/macOS builds are added.
- The perf PDF fixture is vector-only (1 MB); a real scanned 300-page PDF is disk/image-bound and will rasterize slower than the numbers in `PERFORMANCE.md`.
- Playwright's pinned Chromium download can fail behind a proxy; set `PLAYWRIGHT_CHROMIUM_PATH` (or `PLAYWRIGHT_CHANNEL=msedge`) to use a local browser.
- Run `npm run tauri dev` on Windows to verify trackpad/mouse input interactively, and complete `TOUCH_TEST_CHECKLIST.md` on a real touchscreen — the E2E suite runs in a browser and cannot cover native input.

## Done (post-v0.3 hardening)
- **Cross-platform OCR:** Tesseract-backed backend (`platform/ocr_external`) for Linux/macOS; Windows keeps `Windows.Media.Ocr`. Linux/macOS CI is green (labeled experimental, not hand-tested).
- **Per-comic archive handle caching:** CBZ page reads reuse an open handle + index (30 s idle timeout, LRU cap of 4, size+mtime invalidation).
- **ComicVine online metadata (opt-in):** search by title/series/issue, credits, summary; API key in Settings; never runs in the background. Error paths covered by 11 unit tests against a local HTTP server (missing key, network failure, 429 rate limit, 401/403, no results, malformed JSON, API-level error, success mapping).
- **Progressive PDF preview:** low-res render while the full 2400 px raster completes.
- **Security:** hostile-archive tests (traversal names, oversized declared entries, absurd dimensions, 1 MiB "bomb" entry) plus a WCAG AA theme-contrast regression test.
- **Performance profile (50 MB CBZ / 300-page PDF):** CBZ warm sequential ≈ 1.4 ms/page (pass 1) and ≈ 0.9 ms/page (pass 2, warm OS cache); PDF 1200 px ≈ 13.4 ms/page, 2400 px ≈ 38.6 ms/page; memory stays under the 800 MB target for the 300-page PDF.

## Next Tasks (Later Roadmap — Awaiting User Direction)
1. **HUMAN-REQUIRED QA:** finish `TOUCH_TEST_CHECKLIST.md` on a real touchscreen/trackpad, and run the Linux/macOS smoke section on real machines.
2. **Code signing:** no certificate yet. Installers are unsigned (SmartScreen warns) but updates are Minisign-verified. Add `WINDOWS_CERTIFICATE` / `WINDOWS_CERTIFICATE_PASSWORD` when a certificate is purchased — no workflow change needed.
3. **Next release:** the CHANGELOG has a draft "Unreleased" entry; tag and publish on owner approval.
4. Optional polish: axe-core style automated a11y checks (currently covered by a dependency-free Playwright guard), deeper webtoon/touch feel tuning.
