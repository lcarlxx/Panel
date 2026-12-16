# Panel

**Panel** is a free, open-source (MIT) offline desktop comic and document reader built with Rust and Tauri 2. Designed for speed, clean print-comic typography, and first-class touchscreen and mouse support on Windows (with Linux and macOS planned later).

- **No accounts, no sign-in, no telemetry, no ads, no paywalls.**
- **100% offline.** The only network call is an optional, user-approved update check.
- **Never modifies your files.** Your comics stay untouched on disk.

---

## Features (Phase 1 / v0.1)
- **Formats:** CBZ, CBR (RAR4/RAR5), CB7, CBT, CBA (ACE), PDF, EPUB, and plain text (`.txt`).
- **Library:** Multi-folder recursive scanning, automatic file watching, progressive background thumbnails, natural page ordering, `ComicInfo.xml` + filename metadata parsing, sorting, read-status filters, resume reading, missing-file recovery, and hash-based duplicate detection.
- **Reader:** Single page, double-page spread (with automatic wide-spread detection), webtoon vertical scroll, right-to-left manga mode, fit modes (width, height, original, custom zoom), zero-chrome HUD, filmstrip scrubber, bookmarks, save current page as PNG/JPEG, fullscreen, and multi-threaded page preloading.
- **Touch, Mouse & Keyboard:** Unified Pointer Events—swipe with momentum, thumb edge taps, crisp pinch-to-zoom, double-tap zoom, drag-to-pan, one-handed corner thumb-arc menu, scroll wheel / `Ctrl+Wheel`, and full keyboard navigation with a shortcut overlay.
- **Accessibility & Themes:** Print-Comic (`#111111`), High-Contrast (WCAG AA), and Light themes; scalable text size; reduced-motion support; full keyboard navigation and ARIA labels.

---

## Installation (Windows)
1. Download the latest NSIS (`.exe`) or MSI (`.msi`) installer from the GitHub Releases page.
2. **WebView2:** Panel requires Microsoft Edge WebView2 Runtime (pre-installed on Windows 11 and modern Windows 10). The installer automatically bootstraps WebView2 if missing.
3. **SmartScreen Notice:** Early releases are unsigned and will trigger a Windows SmartScreen warning ("Windows protected your PC" → *More info* → *Run anyway*). Code signing is planned for a future release.
4. **PDF Rendering (`pdfium.dll`):** Release installers bundle the BSD-licensed `pdfium.dll` (from `bblanchon/pdfium-binaries`). For local development, see **Building from Source** below.

---

## Building from Source
Prerequisites on Windows:
- Rust stable toolchain (`x86_64-pc-windows-msvc`) + Visual Studio C++ Build Tools
- Node.js 20+ and npm

```powershell
npm install
npm test
npm run build
cd src-tauri
cargo fmt --check
cargo clippy --all-targets
cargo test
```

To run in development mode:
```powershell
npm run tauri dev
```

---

## Format & Licensing Notes

### CBA (ACE) Licensing Investigation
Before implementing `.cba` (ACE) support, we evaluated available decoding options for compatibility with an MIT-licensed project:
1. **`unarc-rs` (Selected — `MIT OR Apache-2.0`):** Actively maintained pure-Rust archive extraction library supporting ACE 1.0 and ACE 2.0 (Stored, LZ77, Blocked compression, solid archives, and Blowfish encryption detection). All transitive dependencies are permissively licensed (MIT / Apache-2.0 / BSD).
2. **`acefile` (`BSD-2-Clause`):** Clean-room Python 3 ACE 1.0/2.0 decoder. License-compatible, but requires bundling a Python runtime; not suitable for a lightweight Rust desktop app.
3. **`unace` / `unace.dll` (Rejected — Non-free / Proprietary):** Original WinACE extractors carry restrictive, non-OSI licenses and cannot be shipped in an MIT open-source project.

### CBR (RAR) & UnRAR License Disclosure
CBR decoding uses the official **RARLAB UnRAR** C++ library via the `unrar` Rust crate (unmodified source).
- **Important:** The RARLAB UnRAR license is **not OSI-approved** (it is source-available freeware). Among other terms, **it explicitly prohibits using the UnRAR source code to develop a RAR-compatible archiver (compressor)**.
- The full verbatim UnRAR license text is included in [`NOTICE`](./NOTICE).

### Third-Party Licenses
See [`NOTICE`](./NOTICE) for a full list of every direct dependency and its license.

---

## Screenshots
*(Screenshots will be added once the v0.1 UI is finalized.)*

## License
Panel is licensed under the [MIT License](./LICENSE).
