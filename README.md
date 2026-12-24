<p align="center"><img src="docs/logo.png" alt="Panel logo" width="160" /></p>

# Panel

**Panel** is a free, open-source (MIT) offline desktop comic and document reader built with Rust and Tauri 2. Designed for speed, clean print-comic typography, and first-class touchscreen and mouse support on Windows, with CI-built Linux and macOS packages.

- **No accounts, no sign-in, no telemetry, no ads, no paywalls.**
- **Offline-first.** Network calls are strictly optional and user-triggered (update checks and optional ComicVine metadata lookup).
- **Never modifies your files.** Your comics stay untouched on disk.

---

## Features
- **Formats:** CBZ, CBR (RAR4/RAR5), CB7, CBT, CBA (ACE), PDF, EPUB, and plain text (`.txt`).
- **Library:** Multi-folder recursive scanning, automatic file watching, progressive background thumbnails, natural page ordering, filename metadata parsing (plus optional read-only `ComicInfo.xml`, off by default), **Issues / Series** grouping toggle with bulk **Apply credits to series**, sorting, read-status filters, resume reading, missing-file recovery, windowed grid rendering, and hash-based duplicate detection.
- **Tags & Collections:** Tag issues and group them into custom collections with instant toolbar filtering.
- **Longbox View:** Flip through covers stacked in 3D perspective Cover Flow with keyboard, wheel, touch, and scrubber navigation.
- **Arc Strip:** Build horizontal reading-order timelines across folders with per-arc progress bars and 1-click Continue Arc.
- **Instant Peek:** Right-click or hold any cover to view credits, synopsis, quick tag/collection editors, and a scrubbable interior page strip.
- **Reader:** Single page, double-page spread (with automatic wide-spread detection and **spread offset** toggle), webtoon vertical scroll, right-to-left manga mode, fit modes (width, height, original, custom zoom), zero-chrome HUD, filmstrip scrubber, bookmarks, **Auto-Crop** margins, **Up Next** card, **Save Page** (native Save As dialog + custom right-click page menu), fullscreen, and multi-threaded page preloading.
- **Guided Panel View & Filmstrip Ticks:** Panel-by-panel camera framing (dimming surrounding artwork to 25% opacity), **Auto Detect** gutter-projection panel detection (LTR/RTL), drag-to-draw panel editor with grid presets, and chapter/splash-page ticks on the filmstrip.
- **EPUB & Ebook Reader:** Rich sanitized XHTML/CSS rendering with local images, SVG, MathML, and ruby/furigana; nested Table of Contents (`nav` / `toc.ncx`, shortcut `O`); scoped EPUB-only HUD **Dark / Light / Sepia** toggle (shortcut `T`); bundled **Atkinson Hyperlegible** (default) and **OpenDyslexic** fonts; typography drawer (font size, line height, margins, paragraph spacing, alignment/hyphenation, 1-col/2-col paginated or scroll, vertical CJK writing, presets, custom CSS); inline footnote popups, back/forward link history, image tap-to-zoom lightbox; intra-chapter position resume; multi-color highlights & notes with Markdown/TXT/JSON export; system TTS (`Speak`); per-book reading pace & light footer; and OPF metadata + cached cover extraction.
- **In-Page Text Search & Offline OCR:** Direct search on PDF text layers and EPUB/TXT files, plus a pausable background Windows OCR job (`Windows.Media.Ocr`) cached in SQLite with live progress (`Ctrl+F` or `/` inside the reader).
- **Paper-Stock Toggle:** Switch between Raw Digital (default), warm matte Newsprint, and Glossy modern paper looks with lightweight composited rendering.
- **Image Adjustments:** Live brightness, contrast, grayscale, and invert toggles inside the reader (`Look` menu) with instant reset.
- **Touch, Mouse & Keyboard:** Unified Pointer Events—swipe with momentum, configurable tap zones, custom keymap editor, crisp trackpad/touch pinch-to-zoom, double-tap zoom, drag-to-pan, one-handed corner thumb-arc menu, scroll wheel / `Ctrl+Wheel`, and full keyboard navigation with a shortcut overlay.
- **Reading Stats & Local Backup:** Offline reading stats & streak tracking plus JSON backup export/import in Settings.
- **Accessibility & Themes:** Print-Comic (`#111111`), High-Contrast (WCAG AA), and Light themes; scalable text size; reduced-motion support; full keyboard navigation and ARIA labels.
- **WCAG-Safe Spot Color Controls:** Cover spot-color sampling guarantees >= 4.5:1 contrast on `#111111` charcoal, falls back cleanly on monochrome covers, can be toggled in Settings, and always defers to the High-Contrast theme.
- **Multi-Language UI:** Complete English, Spanish (`Español`), French (`Français`), and Japanese (`日本語`) localization.

---

## Installation (Windows)
1. Download the latest NSIS (`.exe`) or MSI (`.msi`) installer from the GitHub Releases page.
2. **WebView2:** Panel requires Microsoft Edge WebView2 Runtime (pre-installed on Windows 11 and modern Windows 10). The installer automatically bootstraps WebView2 if missing.
3. **Code signing:** Release installers are Authenticode-signed when a signing certificate is configured for the build. If a build ships unsigned, Windows SmartScreen may warn ("Windows protected your PC" → *More info* → *Run anyway*).
4. **Updates:** Settings → *Check for Updates* verifies a signed manifest before offering an update; nothing downloads or installs without your approval. See [`docs/RELEASING.md`](./docs/RELEASING.md) for how releases are signed.
5. **PDF Rendering (`pdfium.dll`):** Release installers bundle the BSD-licensed `pdfium.dll` (from `bblanchon/pdfium-binaries`). For local development, see **Building from Source** below.

---

## Online Metadata Lookup (Optional — ComicVine)
Panel can look up series, issue number, year, writer, penciller, and synopsis from **ComicVine** using your own free API key:

1. Get a free API key at [comicvine.gamespot.com/api](https://comicvine.gamespot.com/api/) (or click **Get free API key ↗** in Panel's Settings).
2. Open **Panel → Settings → Online Metadata (ComicVine)** and paste your key directly into **ComicVine API Key** (stored locally in your app database — never committed to git).
3. Click **`+`** (or right-click / hold) on any comic cover to open **Instant Peek**, then click **Fetch online metadata**.

---

## Building from Source

### OCR Backend
- **Windows:** Uses `Windows.Media.Ocr` (offline, no external dependencies).
- **Linux & macOS:** Requires [Tesseract](https://tesseract-ocr.github.io/) installed via system package manager (`apt-get install tesseract-ocr`, `brew install tesseract`, etc.). The cross-platform OCR backend (`platform/ocr_external`) drives a Tesseract-compatible binary as a subprocess. The engine resolves from `PANEL_OCR_ENGINE`, else `tesseract` on `PATH`. An error message guides the user how to install it.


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

## Testing

| Suite | Command | Scope |
| --- | --- | --- |
| Frontend unit | `npm test` | Components, i18n parity, reader navigation, image effects (Vitest + jsdom) |
| Rust unit/integration | `cargo test` (in `src-tauri`) | Decoders, SQLite, scanner, cache, OCR jobs, PDFium lifecycle |
| UI end-to-end | `npm run test:e2e` | 16 Playwright tests of the real UI in Chromium against mocked IPC |
| Performance | `npm run perf:fixtures`, then `npm run perf:run` | 50 MB CBZ + 300-page PDF throughput |

The E2E suite needs a Chromium build (`npm run test:e2e:install`). Behind a proxy, point it at a local browser instead:
`PLAYWRIGHT_CHROMIUM_PATH="C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" npm run test:e2e`.

Measured performance and methodology live in [`PERFORMANCE.md`](./PERFORMANCE.md).

---

## Format & Licensing Notes

### CBA (ACE) Licensing Investigation
Before implementing `.cba` (ACE) support, I evaluated available decoding options for compatibility with an MIT-licensed project:
1. **`unarc-rs` (Selected — `MIT OR Apache-2.0`):** Actively maintained pure-Rust archive extraction library supporting ACE 1.0 and ACE 2.0 (Stored, LZ77, Blocked compression, solid archives, and Blowfish encryption detection). All transitive dependencies are permissively licensed (MIT / Apache-2.0 / BSD).
2. **`acefile` (`BSD-2-Clause`):** Clean-room Python 3 ACE 1.0/2.0 decoder. License-compatible, but requires bundling a Python runtime; not suitable for a lightweight Rust desktop app.
3. **`unace` / `unace.dll` (Rejected — Non-free / Proprietary):** Original WinACE extractors carry restrictive, non-OSI licenses and cannot be shipped in an MIT open-source project.

### CBR (RAR) & UnRAR License Disclosure
CBR decoding uses the official **RARLAB UnRAR** C++ library via the `unrar` Rust crate (unmodified source).
- **Important:** The RARLAB UnRAR license is **not OSI-approved** (it is source-available freeware). Among other terms, **it explicitly prohibits using the UnRAR source code to develop a RAR-compatible archiver (compressor) or recreate the RAR compression algorithm**.
- Full verbatim UnRAR license text (also included in [`NOTICE`](./NOTICE)):

```text
 ******    *****   ******   UnRAR - free utility for RAR archives
 **   **  **   **  **   **  ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
 ******   *******  ******    License for use and distribution of
 **   **  **   **  **   **   ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
 **   **  **   **  **   **         FREE portable version
                                   ~~~~~~~~~~~~~~~~~~~~~

      The source code of UnRAR utility is freeware. This means:

   1. All copyrights to RAR and the utility UnRAR are exclusively
      owned by the author - Alexander Roshal.

   2. UnRAR source code may be used in any software to handle
      RAR archives without limitations free of charge, but cannot be
      used to develop RAR (WinRAR) compatible archiver and to
      re-create RAR compression algorithm, which is proprietary.
      Distribution of modified UnRAR source code in separate form
      or as a part of other software is permitted, provided that
      full text of this paragraph, starting from "UnRAR source code"
      words, is included in license, or in documentation if license
      is not available, and in source code comments of resulting package.

   3. The UnRAR utility may be freely distributed. It is allowed
      to distribute UnRAR inside of other software packages.

   4. THE RAR ARCHIVER AND THE UnRAR UTILITY ARE DISTRIBUTED "AS IS".
      NO WARRANTY OF ANY KIND IS EXPRESSED OR IMPLIED.  YOU USE AT 
      YOUR OWN RISK. THE AUTHOR WILL NOT BE LIABLE FOR DATA LOSS, 
      DAMAGES, LOSS OF PROFITS OR ANY OTHER KIND OF LOSS WHILE USING
      OR MISUSING THIS SOFTWARE.

   5. Installing and using the UnRAR utility signifies acceptance of
      these terms and conditions of the license.

   6. If you don't agree with terms of the license you must remove
      UnRAR files from your storage devices and cease to use the
      utility.

      Thank you for your interest in RAR and UnRAR.


                                            Alexander L. Roshal
```

### Third-Party Licenses
See [`NOTICE`](./NOTICE) for a full list of every direct dependency and its license.

---

## Screenshots

All screenshots below are captured directly from the live **Panel v0.5.0** Windows desktop app in the default **Print Comic (`#111111`)** theme.

### Library — Grid View
![Panel Library Grid View](./docs/screenshots/library-grid.png)

- **Top bar:** Title and item count, live search (`Search titles or series...`), **Grid / Longbox** view switcher, **+ Add Folder**, **Rescan**, optional **GetComics ↗** shortcut, and **Settings**.
- **Filter & sort row:** Reading-status filters (`All`, `Unread`, `Reading`, `Completed`, `Errors`, `Missing`), sort selector (`Name`, etc.), and ascending/descending direction toggle.
- **Collections & Reading Arcs strips:** Create or click custom collections (e.g., `Ben 10 (4)`) for instant filtering, and expand the collapsible **Reading Arcs** timeline strip to order issues across folders.
- **Cover cards:** Display issue title, parsed issue number, year, page count or reading position (`15/30`, `102/144`), and inline reading-progress bars tinted with each cover's WCAG-safe spot color (or monochrome accent when no saturated color is present).

### Library — Longbox View
![Panel Longbox 3D Perspective View](./docs/screenshots/library-longbox.png)

- **3D stacked covers:** Flip through issues like a physical comic longbox using the keyboard (`←` / `→`), the **← Pull Forward** / **Flip Back →** buttons, or the scrubber slider below the stack.
- **Quick actions:** Selected issue summary (issue number, year, page progress, position in stack) with one-click **Read Issue** and **Instant Peek** buttons.

### Instant Peek Modal
![Panel Instant Peek Modal](./docs/screenshots/instant-peek.png)

- Opened via right-click / hold on a cover (or from Longbox view). Shows the cover preview, **Rename** control, format and file size (`CBZ · 61.8 MB`), **Read Issue** button, **Credits** (writer/art), scrollable **Synopsis**, and **Fetch Online Metadata** (ComicVine lookup).
- **Interior Pages strip:** Scrubbable page slider tinted with the issue's sampled cover spot color and clickable thumbnail strip to jump straight to any page (here highlighting `Page 15 / 30`), followed by **Tags** and collection assignment below.

### Reader — Zero-Chrome Mode & Thumb-Arc Menu
![Panel Reader Zero-Chrome Mode with Circular Progress Ring and Thumb-Arc Menu](./docs/screenshots/reader-zero-chrome.png)

- **Distraction-free stage:** Artwork sits centered on the `#111111` charcoal backdrop with top and bottom toolbars hidden (`H` or center tap/click toggles them).
- **Circular progress ring (bottom-left):** Toggleable minimal progress ring tinted with the issue's cover spot color (shown here at 50% — page 15 of 30).
- **Thumb-Arc quick menu (bottom-right):** Expanded one-handed corner menu providing fast reach to layout (`SINGLE`), fit (`FIT`), `FULL`screen, reading direction (`LTR`), bookmark (`★ BM`), and return to `LIB`rary.

### Reader — Full HUD & Filmstrip Scrubber
![Panel Reader HUD and Filmstrip Scrubber](./docs/screenshots/reader-hud.png)

- **Top HUD bar:** `← Library` return button, active title and zoom/page readout (`Page 15 / 30 · 100%`), layout switcher (`Single` / spread / webtoon), Guided **Panels** mode, fit mode (`Fit Screen`), reading direction (`LTR` / `RTL`), zoom controls (`-` / `+`), **Save Page**, **Look** menu, quick bookmark star and `Bookmarks` count, **+ Chapter Tick**, **Search**, circular **Ring** toggle (highlighted green when active), **Fullscreen**, and **`?`** shortcuts sheet.
- **Bottom filmstrip scrubber:** Spot-color progress slider (`15/30`) paired with a horizontally scrollable thumbnail strip highlighting the active page.

### Reader — Look Menu (Paper Stock & Image Adjustments)
![Panel Reader Look Popover](./docs/screenshots/reader-look.png)

- **Paper Stock:** Switch live between **Raw Digital** (default), **Newsprint**, and **Glossy**.
- **Image Adjustments:** Live **Brightness** and **Contrast** sliders plus **Grayscale**, **Invert Colors**, and **Reset** toggles.

### Reader — In-Page Text Search & Offline OCR
![Panel Reader Search and OCR Drawer](./docs/screenshots/reader-search.png)

- Opened with `Ctrl+F`, `/`, or the **Search** button in the reader HUD.
- Searches embedded PDF/EPUB/TXT text layers directly or runs offline OCR (`Index / OCR Pages`) with live indexed page progress (`Indexed 0 / 30 pages`).

### Reader — Keyboard & Gesture Shortcuts
![Panel Keyboard and Gesture Shortcuts Overlay](./docs/screenshots/reader-shortcuts.png)

- Press **`?`** inside the reader for a quick reference covering keyboard shortcuts (navigation, zoom, fullscreen, bookmark, HUD toggle, search) as well as touch, trackpad, and mouse gestures.

### Settings
![Panel Settings Modal](./docs/screenshots/settings.png)

- **Appearance & Accessibility:** Theme (`Print Comic (#111)`, High-Contrast, Light), UI text size, UI language (`English`, `Español`, `Français`, `日本語`), and **Sample Cover Spot Color** toggle.
- **Reader Defaults:** Default layout, fit mode, reading direction, paper stock, **Show file format badge on covers**, and touch gesture sensitivity.
- **Online Metadata (ComicVine):** Optional masked API key field with a direct **Get Free API Key ↗** link (folders, updates, and logs sit further down the dialog).

## License
Panel is licensed under the [MIT License](./LICENSE).
