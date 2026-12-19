# Panel — Architecture

> Read this file and `PROGRESS.md` first at the start of any session to orient quickly.

## Overview
**Panel** is an offline-first, open-source (MIT) desktop comic and document reader built with **Rust + Tauri 2** (backend) and **React + TypeScript + Vite** (frontend). Windows is the initial target; OS-specific hooks (including Windows OCR) are isolated in `src-tauri/src/platform/`.

## Directory Structure
```text
.
├── .github/workflows/
│   ├── ci.yml                  # Push/PR verification (Vitest, Vite, Playwright, fmt, clippy, cargo test)
│   └── release-windows.yml     # Tagged Windows release: Authenticode signing, updater key signing, latest.json
├── docs/
│   ├── RELEASING.md            # Key management, GitHub secrets, release procedure, troubleshooting
│   └── tauri.release.example.json  # Merged config used for local signed builds
├── scripts/
│   ├── e2e-dev-server.mjs      # Vite dev server with the E2E IPC mocks enabled
│   └── gen-perf-fixtures.mjs   # Deterministic 50 MB CBZ + 300-page PDF fixtures
├── tests/e2e/smoke.spec.ts     # Playwright UI smoke suite (real UI, mocked IPC)
├── src/                        # React + TypeScript + Vite frontend
│   ├── main.tsx                # Entry point
│   ├── App.tsx                 # Top-level shell (Library / Longbox / Arcs / Reader / Settings)
│   ├── types/panel.ts          # Shared TypeScript DTOs matching Rust IPC models
│   ├── e2e/                    # Browser mocks for @tauri-apps/* (aliased only when PANEL_E2E=1)
│   ├── i18n/                   # Externalized UI strings (en, es, fr, ja + parity tests)
│   ├── lib/                    # Tauri IPC bridge, panel:// URLs, metadata, reader, panel-guide & imageEffects
│   ├── components/
│   │   ├── library/            # LibraryView, ComicCard, LongboxView, ArcStrip, InstantPeekModal, DuplicatesModal
│   │   ├── reader/             # ReaderView, Filmstrip, GuidedPanelOverlay, DisplayEffectsPopover, SearchDrawer, ThumbArcMenu, TextReaderPane, ShortcutsModal
│   │   └── settings/           # SettingsModal (themes, scale, defaults, folders, updater, Copy Logs)
│   └── styles/                 # tokens.css (themes), app.css (Library/Longbox/Arcs/Peek), reader.css (Reader/Guided/Search)
├── src-tauri/                  # Rust + Tauri 2 backend
│   ├── tauri.conf.json         # App identity, strict CSP, Windows file associations, bundler, updater pubkey
│   ├── capabilities/           # Least-privilege Tauri 2 capability definitions
│   ├── icons/                  # App PNG/ICO icons
│   ├── tests/perf_profile.rs   # #[ignore]d benchmark harness (50 MB CBZ + 300-page PDF)
│   └── src/
│       ├── main.rs             # Binary entry point
│       ├── lib.rs              # Tauri builder, plugins, async panel:// protocol, state setup
│       ├── commands.rs         # Full Tauri IPC command layer (Phase 1 & Phase 2)
│       ├── logging.rs          # Bounded local file logger + recent-logs reader
│       ├── platform/
│       │   ├── mod.rs          # Isolated OS-specific helpers (Windows first)
│       │   └── ocr.rs          # Offline Windows.Media.Ocr engine (isolated for cross-OS future)
│       ├── db/
│       │   ├── migrations.rs   # Versioned SQLite migrations (schema v2)
│       │   ├── models.rs       # Shared DB/IPC models
│       │   ├── mod.rs          # Core library, bookmarks, duplicates, settings queries
│       │   └── phase2.rs       # Tags, collections, reading arcs, panel guides, page ticks, text/OCR index
│       ├── metadata/           # Filename metadata parser, natural sort, online ComicVine lookup
│       ├── formats/            # Hostile-safe CBZ/CBR/CB7/CBT/CBA/PDF/EPUB/TXT decoders + PDF text extraction
│       └── library/            # Recursive scanner, notify watcher, bounded RAM/disk cache, pausable OcrJobManager
├── test_fixtures/README.md     # Synthetic fixture docs (incl. local CBR creation steps)
├── ARCHITECTURE.md             # This file
├── PERFORMANCE.md              # Benchmark methodology + measured numbers
├── PROGRESS.md                 # Current status, bugs, next tasks
├── TOUCH_TEST_CHECKLIST.md     # Manual touchscreen verification checklist
├── NOTICE                      # Third-party dependency licenses (incl. verbatim UnRAR license)
├── playwright.config.ts        # E2E config (Chromium, single worker, Windows UA)
└── CHANGELOG.md                # Release changelog
```

## Test Layers
| Layer | Command | Covers |
| --- | --- | --- |
| Rust unit/integration | `cargo test` (in `src-tauri`) | Decoders, SQLite, scanner, cache, OCR jobs, security limits |
| Frontend unit | `npm test` (Vitest + jsdom) | Components, i18n parity, reader navigation, image effects |
| UI end-to-end | `npm run test:e2e` (Playwright) | Real React app in Chromium against mocked IPC: library → reader → settings |
| Performance | `npm run perf:fixtures && npm run perf:run` | 50 MB CBZ and 300-page PDF decode/render throughput |

The E2E layer needs no native window: `vite.config.ts` aliases the five `@tauri-apps/*` packages to `src/e2e/` mocks when `PANEL_E2E=1`, and `src/e2e/mockBackend.ts` answers every `invoke(...)` from deterministic fixture data. Tests can read the mutated backend state through `window.__PANEL_E2E__` (used to assert that reading progress and bookmarks are persisted).

## Release & Signing
- **Two independent signatures.** Authenticode covers the installers and `panel.exe` (SmartScreen trust); the Minisign updater key covers `latest.json` and every updater artifact (update authenticity). The public updater key is compiled into the app at `plugins.updater.pubkey`.
- **No placeholders in committed config.** `release-windows.yml` derives the updater endpoint from `${{ github.repository }}` and injects it, together with `bundle.createUpdaterArtifacts` and the signing thumbprint, through a merged `--config` file. A normal `npm run tauri build` therefore stays unsigned and offline, and cannot accidentally advertise a bogus update channel.
- **Local secrets never enter git.** The updater keypair lives in `.tauri/` (gitignored); CI reads both keys from repository secrets. See `docs/RELEASING.md`.

## Data Flow & Security Boundaries
- **Zero telemetry / offline by default:** Strict CSP blocks all remote origins. The only network call is the user-approved Tauri updater check triggered manually from Settings, which never installs silently.
- **Hostile archives:** All archives are read in memory or as streams—never extracted to disk—with strict zip-slip path validation, entry count (`10,000`), per-entry byte (`100 MiB`), total uncompressed (`4 GiB`), and image dimension (`16,384px` / `100 MP`) caps. UnRAR C++ code is isolated in `formats/cbr.rs` behind `std::panic::catch_unwind`.
- **Network boundary (CSP):** the webview CSP (`connect-src 'self' ipc: http://ipc.localhost`) intentionally lists no remote host. The only outbound calls are the user-approved update check and the opt-in ComicVine lookup, and both run in the Rust backend via `reqwest`, never from the webview. Adding `https://comicvine.gamespot.com` to `connect-src` would widen what injected web content could reach without enabling anything the backend does not already do, so it stays out.
- **Fast binary delivery & bounded RAM:** Pages, cover thumbnails, and filmstrip thumbnails are served off-thread via Tauri's async `panel://` URI scheme (`http://panel.localhost/...` on Windows WebView2) backed by a disk cache keyed by `(path, size, mtime)` and a 192 MiB RAM LRU cache with `rayon` 3-page lookahead preloading.

- **Offline text search & OCR:** PDFs with text layers and EPUB/TXT files are searched directly; scanned comic/PDF pages are OCR'd offline on a background thread via `Windows.Media.Ocr` (Windows) or a Tesseract-compatible subprocess (`PANEL_OCR_ENGINE` / `tesseract` on PATH, cross-platform OCR backend at `src-tauri/src/platform/ocr_external`). **Optional:** the user can look up series, issue number, year, writer, penciller, and synopsis from ComicVine by pressing the "Fetch online metadata" button in Instant Peek — this sends a single request to `https://comicvine.gamespot.com/api` using the user's own API key, stored locally and never sent in the background.

