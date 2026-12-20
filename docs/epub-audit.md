# EPUB Reader Audit — Panel

End-to-end audit of Panel's current EPUB and text-ebook implementation (`v0.5.0`, commit `8b92c5f`), before implementing upgrades.

## Architecture Summary

Today, Panel's EPUB path is a minimal **plain-text paragraph extractor**:

- **Parsing (`src-tauri/src/formats/epub.rs`):** Reads `META-INF/container.xml`, parses the OPF manifest/spine with `zip` + `quick-xml`, and strips each XHTML chapter down to `(title: String, paragraphs: Vec<String>)`. Every `read_chapter()` re-opens and re-parses the ZIP and OPF from scratch.
- **Transport (`src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`):** `get_text_chapter` returns `TextChapterDto { title, paragraphs, chapterIndex, totalChapters }`. The `panel://` custom URI scheme serves `/thumb/:id`, `/page/:id/:p`, and `/filmstrip/:id/:p`, with no route for EPUB internal resources (images, CSS, fonts, SVG).
- **Rendering (`src/components/reader/TextReaderPane.tsx`, `src/styles/reader.css`):** Renders the chapter title and `<p>` tags inside a single vertically scrolling `.text-reader-sheet` card styled with global app CSS variables.
- **Integration (`src/components/reader/ReaderView.tsx`):** Reuses `currentPage` as `chapterIndex`, bookmarks (keyed by chapter index only), chapter ticks, `SearchDrawer` (via `ocr_jobs.rs` indexing plain text into `page_text_index`), fullscreen, shortcuts modal, and the circular progress ring. `ThumbArcMenu` and `DisplayEffectsPopover` are hidden when `isTextDoc` is `true`.

Status legend: **PRESENT** (works end-to-end), **PARTIAL** (exists but incomplete/buggy), **MISSING** (not implemented).

---

## Required Feature: EPUB-Only Light Mode Toggle in HUD

| Item | Status | Notes / File References |
| --- | --- | --- |
| EPUB/text-only light/dark surface toggle in HUD | MISSING | `src/components/reader/ReaderView.tsx` has no text-surface theme control; `src/styles/tokens.css` only has app-wide `comic`, `high-contrast`, and `light` themes. |
| Scoped only to EPUB/text reading area & reading chrome | MISSING | Needs dedicated `data-epub-theme` / CSS custom properties on the EPUB reader root and reading sheet without mutating `html[data-theme]`. |
| Override book hard-coded colors (text, bg, links, blockquote, code) while preserving italics/bold/scene breaks | MISSING | Currently moot while stripped to plain text; required once rich XHTML/CSS is rendered. |
| Image dimming in dark mode & legible line-art/diagrams | MISSING | No EPUB image rendering yet. |
| Persisted global default (+ optional per-book override) with no flash on open | MISSING | `AppSettings` (`src-tauri/src/db/models.rs`, `src/types/panel.ts`) has no `epubTheme` field yet; per-book override can be stored in `settings` table or `comics` column. |
| Respect high-contrast & large-text accessibility settings | PARTIAL | `--text-scale` and `data-theme="high-contrast"` exist globally in `src/styles/tokens.css` and `src/App.tsx`; EPUB theme must defer to `high-contrast` and scale with `--text-scale`. |
| Keyboard shortcut (`T`) & screen-reader label stating current mode | MISSING | `ReaderView.tsx` `keydown` handler has no `T` binding. |
| Minimal transition honoring `prefers-reduced-motion` | PARTIAL | Global `@media (prefers-reduced-motion: reduce)` rule already exists in `src/styles/tokens.css`. |
| Optional 3rd `sepia` state | MISSING | Clean to support in the same single-button cycle (`dark → light → sepia`) once implemented. |

---

## Tier 1: Baseline (Must Be Solid)

### Core rendering

| Item | Status | Notes / File References |
| --- | --- | --- |
| EPUB 2 & EPUB 3: `container.xml`, OPF parse, spine reading order, manifest resolution | PARTIAL | `src-tauri/src/formats/epub.rs` (`parse_container_opf_path`, `parse_opf`, `load_spine`) handles basic `rootfile`, `manifest` `<item>`, and `spine` `<itemref>`. Missing: percent-decoded hrefs (`My%20Ch1.xhtml`), `linear="no"` handling, case-insensitive attribute matching, media-type tracking, `properties="nav"` / `spine toc="..."` tracking, and `page-progression-direction`. |
| XHTML and CSS rendering with embedded fonts, images, SVG, inline styles, Unicode | MISSING | `extract_xhtml_chapter()` (`src-tauri/src/formats/epub.rs`) strips all tags, styles, images, SVGs, links, and formatting into plain `Vec<String>`. No `panel://` EPUB resource route exists in `src-tauri/src/lib.rs`. |
| Reflowable and fixed-layout books | MISSING | Fixed-layout (`rendition:layout="pre-paginated"`, `viewport` meta) is not detected or rendered. |
| Clean reflow on resize or font change without clipped lines, split images, or lost position | MISSING | Only single scrolling `<p>` stack exists; no font/pagination/reflow controls or position-anchor preservation. |
| Graceful tolerance of malformed/non-compliant EPUBs | PARTIAL | `epub.rs` catches invalid ZIP, missing entries, broken XML (`quick_xml` loop breaks on `Err`), and falls back to `"(Empty chapter)"`. Missing: skipping broken/unlisted spine items gracefully rather than failing the whole book, handling HTML5 entities (`&nbsp;`, `&mdash;`, etc.) robustly, and percent-encoded paths. |

### Navigation

| Item | Status | Notes / File References |
| --- | --- | --- |
| Nested table of contents (EPUB 3 `nav`, EPUB 2 NCX fallback) | MISSING | Neither `properties="nav"` XHTML nor `toc.ncx` is parsed or exposed to the UI. |
| Chapter jump, reading progress (% and pages/time left in chapter), scrubbable progress bar | PARTIAL | `ReaderView.tsx` + `Filmstrip.tsx` provide chapter jump by index, `chapterIndicator` (`Chapter X / Y`), and a scrubbable range slider + numbered tiles (`isTextDocument` branch). Missing: percentage readout, pages/time left in chapter, and chapter titles on the scrubber/TOC. |
| Internal links and footnotes/endnotes in inline popup | MISSING | All `<a>` tags and `id`s are stripped by `extract_xhtml_chapter()`. |
| Back/forward navigation history after following links | MISSING | No history stack in `ReaderView.tsx` or `TextReaderPane.tsx`. |
| Full-text search across the book with snippet previews and jump-to-match highlighting | PARTIAL | `src-tauri/src/library/ocr_jobs.rs` (`index_single_page`) indexes EPUB chapters as plain text into SQLite `page_text_index`, `src-tauri/src/db/phase2.rs` (`search_comic_text`, `make_snippet`) returns hits + snippets, and `src/components/reader/SearchDrawer.tsx` jumps to the chapter. Missing: automatic/on-demand indexing UX tuned for EPUB (no OCR wording), Unicode-aware case folding (currently uses `to_ascii_lowercase()`), and in-chapter match highlighting on jump. |
| External links open safely (confirmation or system browser) | PARTIAL | Backend `open_external_url` exists in `src-tauri/src/commands.rs` (restricted to `https://`, uses `cmd start` / `open` / `xdg-open`), but EPUB links are stripped so no click handling or confirmation dialog exists. |

### Reading comfort

| Item | Status | Notes / File References |
| --- | --- | --- |
| Font family (including publisher fonts toggle), size, line height, margins, paragraph spacing, alignment & hyphenation | MISSING | Hard-coded CSS in `src/styles/reader.css` (`.text-reader-sheet`, `.text-reader-para`: `max-width: 70ch`, `line-height: 1.72`, `font-size: 1.05rem`). |
| Themes: dark, light, optional sepia | MISSING | Only inherits app theme (`comic` / `high-contrast` / `light`); no EPUB-specific HUD toggle or sepia mode. |
| Paginated mode (single column, two-column spread on wide screens) and continuous scroll | MISSING | Continuous scroll only (`TextReaderPane.tsx`). |
| Option to use publisher styles or override them | MISSING | Publisher CSS is currently discarded completely. |
| Images fit viewport with tap-to-zoom/lightbox | MISSING | Images are not rendered in EPUB chapters yet. |

### State

| Item | Status | Notes / File References |
| --- | --- | --- |
| Resume at exact position after restart, resize, and font change (EPUB CFI or DOM anchors) | PARTIAL | `comics.current_page` persists `chapter_index` in SQLite (`src-tauri/src/db/mod.rs` `update_reading_progress`), but scroll/reading position inside a chapter is lost on restart, resize, or font change. |
| Bookmarks, multi-color highlights, notes, and sidebar listing them in order | PARTIAL | Chapter-level bookmarks exist (`bookmarks` table in `src-tauri/src/db/migrations.rs`, `list_bookmarks`/`add_bookmark`/`remove_bookmark`, popover in `ReaderView.tsx`). Missing: intra-chapter anchor/CFI bookmarks, multi-color text highlights, notes, and unified annotations sidebar. |
| Per-book and global settings remembered | PARTIAL | Global `AppSettings` persisted in SQLite `settings` table (`key = 'app_settings'`), and `comics.reading_direction` is stored per book. No per-book EPUB reader settings (theme, font, layout, margin, etc.) exist. |

### Library and files

| Item | Status | Notes / File References |
| --- | --- | --- |
| Read metadata (title, author, series, language, cover, description) without modifying the file | PARTIAL | `parse_opf()` in `src-tauri/src/formats/epub.rs` parses `title`, `creator`, and `year` into `EpubSpine`, **but `EpubSpine` fields are marked `#[allow(dead_code)]` and discarded**! `scanner.rs` only calls `parse_from_filename()`. Missing: wiring OPF `dc:title`, `dc:creator`, `dc:language`, `dc:description`, series (`calibre:series` / EPUB 3 `belongs-to-collection`), and cover image extraction. |
| Cover thumbnails cached; fast library loading | MISSING | `generate_cover_thumbnail()` (`src-tauri/src/formats/mod.rs:158`) returns `Err(FormatError::UnsupportedFormat)` for `TextChapter`, `src/App.tsx:157` excludes `epub`/`txt` from `queueThumbnails`, and `ComicCard.tsx:113` always renders a text poster for EPUBs. |
| Open `.epub` directly (double-click, file association, drag-and-drop) with no forced import flow | PRESENT | `src-tauri/tauri.conf.json:77-82` registers `.epub` file association; `src-tauri/src/lib.rs` handles single-instance launch args (`take_launch_files`, `panel://open-paths`); `src/App.tsx` handles `listenDragDrop` + `listenOpenPaths` via `open_external_path`. |
| Read/unread status and reading-progress indicator in library | PRESENT | `ComicCard.tsx` + `src/lib/formatMeta.ts` (`readingProgressPercent`, `formatComicSubmeta`) show `unread`/`reading`/`completed` and inline progress bar based on `current_page` / `page_count`. (Note: percentage currently reflects chapter index rather than intra-chapter progress.) |

### Input

| Item | Status | Notes / File References |
| --- | --- | --- |
| Keyboard: arrows, `Space`/`Shift+Space`, `PageUp`/`PageDown`, `Home`/`End`, search, TOC, theme toggle | PARTIAL | `ReaderView.tsx:647-742` supports `ArrowRight`/`ArrowLeft`, `PageDown`/`Space`, `PageUp`, `F`, `B`, `H`, `Ctrl+F`/`/`, `?`, `Esc`. Missing: `Shift+Space` (previous page/scroll), `Home`/`End`, `T` (EPUB theme toggle), and TOC shortcut (e.g., `O` or `G`). |
| Touch: edge taps, center tap HUD, swipe, pinch font size, no accidental turns while selecting text/zooming | PARTIAL | Image/comic reader has full unified Pointer Events (`ReaderView.tsx:770-1045`). However, `TextReaderPane.tsx:52-55` only has an `onClick` handler that toggles HUD everywhere (no edge taps, no swipe, no pinch font-size, and selecting text accidentally toggles HUD). |
| Mouse and trackpad: smooth scroll wheel, no accidental turns while selecting | PARTIAL | Continuous scroll uses native browser wheel scrolling inside `.text-reader-scroll`; however, clicking after selecting text toggles the HUD. |

### Security and robustness

| Item | Status | Notes / File References |
| --- | --- | --- |
| Do not execute book scripts unless sandboxed; block remote resource loading by default | PRESENT | `extract_xhtml_chapter()` strips `<script>` and `<style>`, and `src-tauri/tauri.conf.json:28` enforces strict offline CSP (`default-src 'self'; img-src 'self' data: blob: panel: http://panel.localhost https://panel.localhost; connect-src 'self' ipc: http://ipc.localhost`). Any future rich XHTML renderer MUST keep scripts stripped/blocked and sanitize HTML/SVG/CSS without relaxing CSP. |
| Reject ZIP path traversal and decompression bombs; cap resource sizes | PARTIAL | `epub.rs` checks `MAX_ARCHIVE_ENTRIES`, `is_safe_archive_path()`, `encrypted()`, and `read_bounded(entry, MAX_TEXT_ENTRY_BYTES)`. Missing: enforcing `MAX_ARCHIVE_UNCOMPRESSED_BYTES` across total declared ZIP sizes in `load_spine()` (and bounding image/font resources when added), plus validating percent-decoded paths with `is_safe_archive_path()`. |
| Huge chapters and image-heavy books must not freeze UI | PARTIAL | Chapters are read on demand (`get_text_chapter`), not all at once. However, `read_chapter()` re-opens and re-parses the ZIP + OPF on every chapter turn, and large plain-text chapters render thousands of DOM nodes with no virtualization/pagination. |
| Clear message when file is DRM-protected | PARTIAL | `epub.rs:243` detects `META-INF/encryption.xml` and returns `FormatError::PasswordProtected` ("This file is password-protected or DRM-encrypted and cannot be opened."). **Bug:** it rejects *every* EPUB containing `META-INF/encryption.xml`, including valid DRM-free EPUBs that only obfuscate embedded fonts (`http://www.idpf.org/2008/embedding` / `http://ns.adobe.com/pdf/enc#RC`). Should inspect `encryption.xml` and only treat non-font-obfuscation encrypted entries as DRM. |

### Accessibility

| Item | Status | Notes / File References |
| --- | --- | --- |
| Screen reader support, keyboard-only navigation, large-text & high-contrast respect, fullscreen, dyslexia-friendly font | PARTIAL | `data-theme="high-contrast"`, `--text-scale`, ARIA labels, keyboard navigation, and fullscreen exist globally (`src/styles/tokens.css`, `ReaderView.tsx`). Missing: bundled dyslexia-friendly font option (e.g., Atkinson Hyperlegible / OpenDyslexic with licenses), explicit `role="document"` / chapter announcement on change, and EPUB-specific keyboard controls. |
| Minimal chrome: HUD hides while reading, returns on tap/pointer nudge, optional light footer | PARTIAL | HUD hides/shows cleanly with `H` or click/tap (`ReaderView.tsx`). Missing: subtle pointer-edge nudge reveal (optional) and optional light footer showing chapter title, %, and pages left in chapter when HUD is hidden. |

---

## Tier 2: Strong Upgrades

| Item | Status | Notes / File References |
| --- | --- | --- |
| Right-to-left and vertical writing (Arabic, Hebrew, Japanese), including ruby/furigana | PARTIAL | Global reader has LTR/RTL page-turn direction toggle (`readingDirection` on `ComicRecord`), though `ReaderView.tsx:1341` hides the toggle when `isTextDoc` is `true`. Vertical writing (`writing-mode`), `dir="rtl"` text layout, and `<ruby>`/`<rt>` preservation are missing. |
| MathML rendering for technical books | MISSING | MathML tags are currently stripped by `extract_xhtml_chapter()`. |
| Dictionary or translate on text selection (system dictionary / offline StarDict / optional web lookup) | MISSING | Not implemented. |
| Export highlights & notes to plain text, Markdown, JSON with chapter headings and deep link | MISSING | Highlights/notes storage does not exist yet. |
| Chapter-length ticks on progress bar & accurate "time left in chapter/book" based on actual pace | PARTIAL | Manual `page_ticks` exist in `src-tauri/src/db/phase2.rs` and `Filmstrip.tsx`, but automatic EPUB chapter-length weighting and reading-pace timing are missing. |
| Saved reading presets (e.g., "Bedtime", "Textbook") & optional custom CSS override | MISSING | Not implemented. |
| Text-to-speech using system voices with word highlighting | MISSING | Not implemented. |
| Reading statuses beyond read/unread (Want to Read, Reading, Paused, DNF) & filters | PARTIAL | Only `unread`, `reading`, `completed` exist (`ReadStatus` in `src/types/panel.ts`, `update_reading_progress` in `src-tauri/src/db/mod.rs`). |
| Search library by title, author, and series; "Recently Read" sort | PARTIAL | `"Recently Read"` (`last_read`) sort already exists (`src-tauri/src/db/mod.rs:482-484`, `LibraryView.tsx:286`). Search (`src-tauri/src/db/mod.rs:460-462`) only matches `title`, `series`, and `file_name` — **missing `writer`/author search**. |

---

## Tier 3: Stretch (Evaluate & Propose)

| Item | Status | Notes |
| --- | --- | --- |
| Spoiler-free entity lookup & per-book glossary | MISSING | Needs indexed full text + position-bounded query. |
| Split view (two locations in same book side by side) | MISSING | Dual-pane reader state. |
| Knuth-Plass justification, hanging punctuation, ligatures, OpenType controls | MISSING | CSS `font-variant-ligatures`, `hanging-punctuation`, OpenType settings are cheap; true Knuth-Plass requires a layout engine. |
| Reading ruler / line-focus dimming, RSVP mode | MISSING | Lightweight overlay / RSVP modal feasible without heavy deps. |
| Margin drawing / stylus support | MISSING | Requires SVG/canvas overlay tied to CFI anchors. |
| Media overlays (audio-synced text) & external audiobook pairing | MISSING | SMIL parsing + audio playback. |
| Anki / Obsidian / Readwise export templates | MISSING | Depends on highlights/notes export from Tier 2. |
| Local reading analytics & optional streaks (private, no telemetry) | MISSING | Can build locally on SQLite session timestamps. |
| OPDS catalog support | MISSING | Network feature; keep strictly optional/user-triggered to preserve offline-first contract. |
| Command palette (`Ctrl+K`) | MISSING | Clean progressive-disclosure target for jumping anywhere or toggling any setting. |

---

## Recommended Implementation Plan

1. **Immediate (Required + Core Tier 1 Backend & Surface):**
   - **EPUB/text-only HUD background toggle** (`dark` / `light` / `sepia` cycle, single click/tap, `T` shortcut, ARIA label stating current mode, scoped strictly to EPUB/text surface and chrome, persisted globally with per-book override, respects `high-contrast` & `prefers-reduced-motion`, zero flash on open).
   - **EPUB parser & metadata hardening (`src-tauri/src/formats/epub.rs`, `scanner.rs`, `formats/mod.rs`, `lib.rs`):**
     - Properly distinguish font obfuscation from DRM in `META-INF/encryption.xml`.
     - Decode percent-encoded paths and guard `MAX_ARCHIVE_UNCOMPRESSED_BYTES` + `is_safe_archive_path()`.
     - Extract and persist OPF metadata (`dc:title`, `dc:creator`, `dc:language`, `dc:description`, series, year, `page-progression-direction`) and cover image into Panel's thumbnail cache.
     - Parse nested TOC (EPUB 3 `nav` XHTML with EPUB 2 `toc.ncx` fallback).
     - Cache parsed EPUB spine/manifest metadata in memory so chapter turns don't re-parse the container/OPF.
     - Render sanitized rich XHTML/HTML (preserving `h1–h6`, `p`, `em`, `strong`, `i`, `b`, `blockquote`, `pre`, `code`, `ul`/`ol`/`li`, `hr`, `img`, `svg`, `a`, `sup`/`sub`, `table`, `ruby`/`rt`, footnotes, inline `id`s) while stripping `<script>`, event handlers, and blocking remote URLs; serve local EPUB assets (images, fonts, CSS) safely via `panel://epub/:id/...`.
   - **Reader UX (`TextReaderPane.tsx`, `ReaderView.tsx`, `reader.css`):**
     - Theme override CSS forcing readable text, background, links, blockquotes, and code blocks in dark/light/sepia modes, plus optional image dimming and smart diagram handling in dark mode.
     - Typography drawer (font family + publisher font toggle + bundled Atkinson Hyperlegible / system serif/sans, size, line height, margins, paragraph spacing, left/justify + `hyphens: auto`, paginated single/two-column vs continuous scroll).
     - TOC drawer, footnote inline popup, link back/forward history, image tap-to-zoom lightbox.
     - Exact position persistence via DOM/scroll/CFI anchor (survives restart, resize, font change).
     - Bookmarks + multi-color highlights + notes sidebar anchored to chapter + text range/CFI.
     - Touch & keyboard polish (edge taps, swipe, center tap HUD without breaking text selection, pinch font size, `Shift+Space`, `Home`/`End`, `T`, `O`).
     - Library author search (`writer`) and optional reading statuses in Tier 2.

2. **Pause for review before Tier 2 & Tier 3** — confirm scope, dependencies (e.g., whether to bundle Atkinson Hyperlegible / KaTeX-free MathML / TTS), and any Tier 3 priorities.
