# Panel — Architecture

> Read this file and `PROGRESS.md` first at the start of any session to orient quickly.

## Overview
**Panel** is an offline-first, open-source (MIT) desktop comic and document reader built with **Rust + Tauri 2** (backend) and **React + TypeScript + Vite** (frontend). Windows is the initial target; OS-specific hooks (including Windows OCR) are isolated in `src-tauri/src/platform/`.

## Directory Structure
```text
.
├── .github/workflows/
│   ├── ci.yml                  # Push/PR verification (Vitest, Vite, fmt, clippy, cargo test)
│   └── release-windows.yml     # Tagged Windows NSIS/MSI release build + BSD pdfium.dll bundling
├── src/                        # React + TypeScript + Vite frontend
│   ├── main.tsx                # Entry point
│   ├── App.tsx                 # Top-level shell (Library / Longbox / Arcs / Reader / Settings)
│   ├── types/panel.ts          # Shared TypeScript DTOs matching Rust IPC models
│   ├── i18n/                   # Externalized UI strings (en, es, fr, ja + parity tests)
│   ├── lib/                    # Tauri IPC bridge, panel:// URLs, metadata, reader, panel-guide & imageEffects
│   ├── components/
│   │   ├── library/            # LibraryView, ComicCard, LongboxView, ArcStrip, InstantPeekModal, DuplicatesModal
│   │   ├── reader/             # ReaderView, Filmstrip, GuidedPanelOverlay, DisplayEffectsPopover, SearchDrawer, ThumbArcMenu, TextReaderPane, ShortcutsModal
│   │   └── settings/           # SettingsModal (themes, scale, defaults, folders, updater, Copy Logs)
│   └── styles/                 # tokens.css (themes), app.css (Library/Longbox/Arcs/Peek), reader.css (Reader/Guided/Search)
├── src-tauri/                  # Rust + Tauri 2 backend
│   ├── tauri.conf.json         # App identity, strict CSP, Windows file associations, bundler
│   ├── capabilities/           # Least-privilege Tauri 2 capability definitions
│   ├── icons/                  # App PNG/ICO icons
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
│       ├── metadata/           # ComicInfo.xml parser (credits, summary, <Pages> ticks), filename parser, natural sort
│       ├── formats/            # Hostile-safe CBZ/CBR/CB7/CBT/CBA/PDF/EPUB/TXT decoders + PDF text extraction
│       └── library/            # Recursive scanner, notify watcher, bounded RAM/disk cache, pausable OcrJobManager
├── test_fixtures/README.md     # Synthetic fixture docs (incl. local CBR creation steps)
├── ARCHITECTURE.md             # This file
├── PROGRESS.md                 # Current status, bugs, next tasks
├── TOUCH_TEST_CHECKLIST.md     # Manual touchscreen verification checklist
├── NOTICE                      # Third-party dependency licenses (incl. verbatim UnRAR license)
└── CHANGELOG.md                # Release changelog
```

## Data Flow & Security Boundaries
- **Zero telemetry / offline by default:** Strict CSP blocks all remote origins. The only network call is the user-approved Tauri updater check triggered manually from Settings, which never installs silently.
- **Hostile archives:** All archives are read in memory or as streams—never extracted to disk—with strict zip-slip path validation, entry count (`10,000`), per-entry byte (`100 MiB`), total uncompressed (`4 GiB`), and image dimension (`16,384px` / `100 MP`) caps. UnRAR C++ code is isolated in `formats/cbr.rs` behind `std::panic::catch_unwind`.
- **Fast binary delivery & bounded RAM:** Pages, cover thumbnails, and filmstrip thumbnails are served off-thread via Tauri's async `panel://` URI scheme (`http://panel.localhost/...` on Windows WebView2) backed by a disk cache keyed by `(path, size, mtime)` and a 192 MiB RAM LRU cache with `rayon` 3-page lookahead preloading.
- **Offline text search & OCR:** PDFs with text layers and EPUB/TXT files are searched directly; scanned comic/PDF pages are OCR'd offline on a background thread via `Windows.Media.Ocr`, cached per page in SQLite (`page_text_index`), and pausable/resumable with live `panel://ocr-progress` updates.
