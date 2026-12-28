<p align="center"><img src="docs/logo.png" alt="Panel logo" width="160" /></p>

# Panel

**Panel** is a free, open-source (MIT), lightweight, offline comic and book reader for desktop. It's built for speed, clean design, and easy touchscreen or mouse reading on Windows (with Linux and macOS builds available through GitHub Releases).

- **Private by default:** No accounts, no ads, no tracking, and no paywalls.
- **Works offline:** Panel only goes online if you click to check for updates or look up comic info on ComicVine.
- **Safe for your library:** Your comic and book files are never changed or moved.

---

## Features
- **Supported files:** CBZ, CBR, CB7, CBT, CBA, PDF, EPUB, and plain text (`.txt`).
- **Organized library:** Add one or more folders to scan automatically (including subfolders). Watch folders for new files, view as **Issues**, grouped **Series**, or **3D Longbox**, sort and filter by read status, resume where you left off, and spot duplicate or missing files.
- **Tags, Collections & Reading Arcs:** Tag issues, group them into custom collections, or arrange reading-order timelines across folders. You can toggle **GetComics**, **Reading Arcs**, and **Collections** on or off in Settings.
- **Instant Peek:** Right-click or press and hold any cover to check credits, synopsis, tags, collections, and preview interior pages. You can also **set any page as the comic's cover**.
- **Comic Reader:** Single page, double-page spread (with a cover offset toggle), vertical webtoon scroll, right-to-left manga mode, zoom and fit controls, auto-crop white margins, bookmarks, **Up Next** prompts, **Save Page**, fullscreen, and a quick thumbnail strip.
- **Book & EPUB Reader:** Clean chapters with images, table of contents, **Dark / Light / Sepia** reading modes, dyslexia-friendly fonts (**Atkinson Hyperlegible** and **OpenDyslexic**), adjustable spacing and layout (scroll, 1-page, or 2-page), highlights and notes (with export), read-aloud (`Speak`), and automatic page resume.
- **Search & Text Recognition (OCR):** Search text inside PDF, EPUB, and TXT files right away. For scanned comics, run offline OCR in the background to make pages searchable (`Ctrl+F` or `/`).
- **Display Looks:** Switch between **Raw Digital**, **Newsprint**, and **Glossy** paper styles, apply per-series **Scan Cleanup** (de-yellow, deep blacks, balanced), or adjust brightness, contrast, grayscale, and invert colors.
- **Touch, Mouse & Keyboard:** Swipe, tap page edges, pinch-to-zoom, drag to pan, double-tap to zoom, or use customizable keyboard shortcuts (press `?` inside the reader to see them).
- **Reading Stats & Backups:** Track your reading streak and export/import library backups in Settings.
- **Themes & Languages:** **Print Comic (dark)**, **High-Contrast**, and **Light** themes; adjustable text size; and full support for **English**, **Spanish**, **French**, and **Japanese**.

---

## Install (Windows)
1. Download the latest `.exe` or `.msi` installer from the GitHub Releases page.
2. Run the installer. (If WebView2 is missing on Windows 10, the installer downloads it automatically.)
3. If Windows SmartScreen pops up on an unsigned build, click **More info → Run anyway**.
4. To check for updates later, open **Settings → Check for Updates**. Nothing installs without your approval.

*(See [`docs/RELEASING.md`](./docs/RELEASING.md) if you want details on release signing.)*

---

## Optional: Online Comic Info (ComicVine)
You can pull writer, artist, year, and synopsis details from **ComicVine** using your own free key:

1. Create a free API key at [comicvine.gamespot.com/api](https://comicvine.gamespot.com/api/) (or click **Get free API key ↗** in Settings).
2. Open **Panel → Settings → Online Metadata (ComicVine)** and paste your key. It stays on your computer.
3. Open **Instant Peek** on any comic and click **Fetch Online Metadata**, or use **Missing Only** / **Refresh All** in Settings to update your library.

---

## Screenshots

Taken directly from **Panel** on Windows using real **Invincible** comics in the default dark theme.

### Library — Grid View
![Panel Library Grid View](./docs/screenshots/library-grid.png)

Search on the left, **Issues / Series / Longbox** in the center, and **+ Add Folder / Rescan / Settings** on the right. Filter by read status, sort your library, and browse custom collections like `INVINCIBLE (25)`.

### Library — Longbox View
![Panel Longbox 3D Perspective View](./docs/screenshots/library-longbox.png)

Flip through covers in a 3D stack with arrow keys, the slider, or the **Pull Forward / Flip Back** buttons, then jump straight into **Read Issue** or **Instant Peek**.

### Instant Peek
![Panel Instant Peek Modal](./docs/screenshots/instant-peek.png)

Quickly view credits and synopsis, fetch metadata, rename issues, edit **Collections** and **Tags**, scrub through interior pages, and **Set as cover** (or right-click any page tile).

### Reader — Distraction-Free Mode
![Panel Reader Zero-Chrome Mode](./docs/screenshots/reader-zero-chrome.png)

Click the center of the page (or press `H`) to hide the controls. Includes a toggleable progress ring in the bottom-left and a fullscreen button in the top titlebar.

### Reader — Full Controls & Filmstrip
![Panel Reader HUD and Filmstrip Scrubber](./docs/screenshots/reader-hud.png)

Single-row toolbar with layout, reading direction, zoom, **Save Page**, **Look**, bookmarks, chapter ticks, **Search**, progress **Ring**, **Fullscreen**, and **`?`** shortcuts, plus a bottom thumbnail scrubber.

### Reader — Look Menu
![Panel Reader Look Popover](./docs/screenshots/reader-look.png)

Adjust paper style, per-series scan cleanup, brightness, contrast, grayscale, invert colors, and auto-crop. **Save Page** always saves the original image.

### Reader — Search & Offline OCR
![Panel Reader Search and OCR Drawer](./docs/screenshots/reader-search.png)

Press `Ctrl+F` or `/` to search text directly, or run offline OCR to index scanned comic pages in the background.

### Reader — Shortcuts
![Panel Keyboard and Gesture Shortcuts Overlay](./docs/screenshots/reader-shortcuts.png)

Press **`?`** inside the reader anytime for a quick list of keyboard, mouse, trackpad, and touch controls.

### Settings
![Panel Settings Modal](./docs/screenshots/settings.png)

Switch themes, text size, language, cover spot colors, and toggle **GetComics**, **Reading Arcs**, and **Collections** in the library. Reader defaults, shortcuts, ComicVine lookup, backups, and updates are right below.

---

## Building from Source

**You'll need:** Rust (stable, with Visual Studio C++ Build Tools on Windows) and Node.js 20+.

```powershell
npm install
npm test
npm run build
cd src-tauri
cargo test
```

Start the app in dev mode:
```powershell
npm run tauri dev
```

*(For offline OCR on Linux and macOS, install [Tesseract](https://tesseract-ocr.github.io/). Windows uses built-in Windows OCR automatically.)*

| Check | Command |
| --- | --- |
| Frontend tests | `npm test` |
| Backend tests | `cargo test` (in `src-tauri`) |
| UI end-to-end tests | `npm run test:e2e` |
| Benchmarks | See [`PERFORMANCE.md`](./PERFORMANCE.md) |

---

## Licensing Notes

Panel is licensed under the [MIT License](./LICENSE). See [`NOTICE`](./NOTICE) for all third-party libraries.

- **`.cba` (ACE) files:** Handled by the open-source `unarc-rs` library (`MIT OR Apache-2.0`).
- **`.cbr` (RAR) files:** Uses the official freeware **RARLAB UnRAR** library (`unrar` crate). Its license is free to use for reading RAR files, **but does not allow using its source code to build a RAR compressor or recreate the RAR format.**

Verbatim UnRAR license (also in [`NOTICE`](./NOTICE)):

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
