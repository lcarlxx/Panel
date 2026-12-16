# Panel — Architecture

> Read this file and `PROGRESS.md` first at the start of any session to orient quickly.

## Overview
**Panel** is an offline-first, open-source (MIT) desktop comic and document reader built with **Rust + Tauri 2** (backend) and **React + TypeScript + Vite** (frontend). Windows is the initial target; OS-specific hooks are isolated in `src-tauri/src/platform/`.

## Directory Structure
```text
.
├── src/                        # React + TypeScript + Vite frontend
│   ├── main.tsx                # Entry point
│   ├── App.tsx                 # Top-level shell (Library / Reader / Settings)
│   ├── types/panel.ts          # Shared TypeScript DTOs matching Rust IPC models
│   ├── i18n/                   # Externalized UI strings (English complete)
│   ├── lib/                    # Tauri IPC bridge, panel:// URL helpers, metadata formatting
│   ├── components/library/     # LibraryView, ComicCard, DuplicatesModal
│   ├── components/reader/      # ReaderView, Filmstrip, ThumbArcMenu, TextReaderPane, ShortcutsModal
│   └── styles/                 # CSS variables (tokens.css), Library (app.css), Reader (reader.css)
├── src-tauri/                  # Rust + Tauri 2 backend
│   ├── tauri.conf.json         # App identity, strict CSP, Windows associations, bundler
│   ├── capabilities/           # Least-privilege Tauri 2 capability definitions
│   ├── icons/                  # App PNG/ICO icons
│   └── src/
│       ├── main.rs             # Binary entry point
│       ├── lib.rs              # Tauri builder, plugins, commands, launch queue
│       ├── logging.rs          # Bounded local file logger + recent-logs reader
│       ├── platform/mod.rs     # Isolated OS-specific helpers (Windows first)
│       ├── db/                 # SQLite library DB, versioned migrations, models, hashing
│       ├── metadata/           # ComicInfo.xml parser, filename parser, natural sort
│       ├── formats/            # Hostile-safe CBZ/CBR/CB7/CBT/CBA/PDF/EPUB/TXT decoders
│       ├── library/            # Recursive scanner, notify watcher, bounded RAM/disk cache
│       └── commands.rs         # Tauri IPC commands + panel:// protocol integration
├── ARCHITECTURE.md             # This file
├── PROGRESS.md                 # Current status, bugs, next 3 tasks
├── TOUCH_TEST_CHECKLIST.md     # Manual touchscreen verification checklist
├── NOTICE                      # Third-party dependency licenses (incl. UnRAR)
└── CHANGELOG.md                # Release changelog
```

## Planned Phase 1 Modules
- `src-tauri/src/db/` — SQLite (`rusqlite`) schema, versioned migrations, library/bookmark/settings queries, missing-file re-linking, SHA-256 duplicate detection.
- `src-tauri/src/metadata/` — `ComicInfo.xml` parser, filename parser, natural page ordering.
- `src-tauri/src/formats/` — Hostile-safe archive & document readers (CBZ, CBR via isolated UnRAR wrapper, CB7 via `sevenz-rust2`, CBT, CBA via `unarc-rs`, PDF via `pdfium-render`, EPUB, TXT).
- `src-tauri/src/library/` — Recursive scanner, `notify` watcher, bounded on-disk thumbnail & page cache keyed by `(path, size, mtime)`, worker-thread preloader.
- `src/i18n/` — Externalized translation strings (English complete).
- `src/components/library/` — Cover grid, progressive thumbnails, sort/filter, folder manager, duplicate resolver.
- `src/components/reader/` — Single/double/webtoon/RTL layouts, fit modes, zero-chrome HUD, filmstrip scrubber, bookmarks, EPUB/TXT reader, unified Pointer Events gestures + thumb-arc menu, keyboard shortcuts.
- `src/components/settings/` — Theme/scale/defaults, folder list, language, Copy Logs, user-approved updater.

## Data Flow & Security Boundaries
- **Zero telemetry / offline by default:** Strict CSP blocks all remote origins; the only outbound network call is the user-approved Tauri updater check.
- **Hostile archives:** All archives are read in memory or as streams—never extracted to disk—with strict entry-count, per-entry size, total archive size, and image-dimension caps.
- **Fast image delivery:** Pages and thumbnails are served from bounded caches over a custom Tauri URI scheme (`panel://`) to avoid Base64 JSON overhead.
