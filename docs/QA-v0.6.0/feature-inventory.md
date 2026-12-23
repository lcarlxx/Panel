# Panel v0.6.0 — Feature & Surface Inventory (Phase 1)

- **Repository:** `lcarlxx/Panel` (`C:\Users\lcarl\OneDrive\Desktop\CBReader`)
- **HEAD commit:** `4d3e87b` (`fix(window): hide titlebar icon on Windows and capitalize title to PANEL`)
- **Note on working tree:** 25 modified files and 1 untracked file (`src/components/TitleBar.tsx`) were already present before QA began and were left untouched.
- **Target version:** `0.6.0` (Windows priority platform; `src-tauri/tauri.conf.json` reports `"0.6.0"`)
- **App data safety:** Real database `C:\Users\lcarl\AppData\Roaming\dev.panel.reader\panel.db` was never touched (mtime verified unchanged: `2026-12-23 00:52:52`).

---

## 1. User-Facing Features & Entry Points

| Feature | Primary Files | How to Reach It |
| --- | --- | --- |
| Frameless window chrome (minimize, maximize/restore, close, drag region) | `src/components/TitleBar.tsx`, `src-tauri/src/lib.rs` | Top bar buttons (`Minimize`, `Maximize`/`Restore`, `Close`); window drag region. *(No titlebar icon on Windows.)* |
| Multi-folder library scanning & rescan | `src/App.tsx`, `src/components/library/LibraryView.tsx`, `src/components/settings/SettingsModal.tsx`, `src-tauri/src/library/scanner.rs` | **+ Add Folder** button, **Rescan** button, Settings → Folders add/remove, OS drag-and-drop folder onto window, launch argument (`open_external_path`). |
| Automatic file watching | `src-tauri/src/library/watcher.rs` | Automatic for every folder in `folders` table (startup + `add_folder`). Emits `panel://library-updated`. |
| Single-instance file association launch | `src-tauri/src/lib.rs`, `src-tauri/tauri.conf.json` | CLI launch argument (`.cbz`, `.cbr`, `.cb7`, `.cbt`, `.cba`, `.pdf`, `.epub`), second-instance handoff via `panel://open-paths`, `take_launch_files`. |
| Progressive cover thumbnails & spot-color extraction | `src-tauri/src/library/cache.rs`, `src-tauri/src/lib.rs`, `src/components/library/ComicCard.tsx` | Automatic after `refreshLibrary()` (first 80 eligible comics via `queue_thumbnails`); delivered over `panel://thumb/:id` (`http://panel.localhost/thumb/:id` on Windows); emits `panel://thumbnail-ready`. |
| Library search, status filters & sorting | `src/components/library/LibraryView.tsx`, `src/App.tsx`, `src-tauri/src/db/mod.rs` | Top search box (`Search titles or series...`), filter pills (`All`, `Unread`, `Reading`, `Completed`, `Errors`, `Missing`), folder/tag/collection filters, sort dropdown (`Name`, `Date Added`, `Last Read`), asc/desc direction toggle. |
| Grid View & Longbox (3D Cover Flow) View | `src/components/library/LibraryView.tsx`, `src/components/library/ComicCard.tsx`, `src/components/library/LongboxView.tsx` | **Grid / Longbox** view toggle in library header; Longbox supports `←`/`→` keys, **← Pull Forward** / **Flip Back →** buttons, scrubber slider, wheel, drag, **Read Issue**, **Instant Peek**. |
| Tags & Collections | `src/App.tsx`, `src/components/library/LibraryView.tsx`, `src/components/library/InstantPeekModal.tsx`, `src-tauri/src/db/phase2.rs` | Collections strip in Library (create, filter, delete); Instant Peek tag & collection editors. *(No UI calls `delete_tag`.)* |
| Reading Arcs (Arc Strip) | `src/components/library/ArcStrip.tsx`, `src/App.tsx`, `src-tauri/src/db/phase2.rs` | Collapsible **Reading Arcs** strip in Library: create arc, add/reorder/remove comics, **Continue Arc**, delete arc. |
| Instant Peek modal | `src/components/library/InstantPeekModal.tsx` | Right-click or hold/long-press cover, `+` action on card, or **Instant Peek** button in Longbox view. Contains cover preview, rename, credits/synopsis, ComicVine fetch, interior page strip/slider jump, **Read Issue**, tags, collections, remove-entry (when missing only). |
| Duplicate detection & Hide Entry | `src/components/library/DuplicatesModal.tsx`, `src/App.tsx`, `src-tauri/src/db/mod.rs` | Library Duplicates button/banner when `find_duplicates` returns groups → modal shows duplicate groups by SHA-256 `content_hash` with hide/remove entry. |
| ComicVine online metadata lookup | `src-tauri/src/metadata/online.rs`, `src/components/library/InstantPeekModal.tsx`, `src/components/settings/SettingsModal.tsx` | Configure API key in Settings → **Online Metadata (ComicVine)**; trigger via **Fetch online metadata** inside Instant Peek. |
| External link shortcuts (`GetComics ↗`, ComicVine API key page, EPUB links) | `src/components/library/LibraryView.tsx`, `src/components/settings/SettingsModal.tsx`, `src/components/reader/TextReaderPane.tsx`, `src-tauri/src/commands.rs` | Library top bar **GetComics ↗** (always visible), Settings API key link, clicking external `<a href>` inside EPUB (confirmation prompt). |
| Image comic reader (CBZ, CBR, CB7, CBT, CBA, PDF) | `src/components/reader/ReaderView.tsx`, `src/components/reader/Filmstrip.tsx`, `src-tauri/src/formats/*.rs`, `src-tauri/src/library/cache.rs` | Click comic cover / **Read Issue** / **Continue Arc** / drag-and-drop file / launch arg. Layouts: `Single`, `Spread`, `Webtoon`; directions: `LTR`, `RTL`; fits: `Fit Screen`, `Fit Height`, `Fit Width`, `100%`, custom zoom. |
| Reader HUD, zero-chrome, progress ring & filmstrip | `src/components/reader/ReaderView.tsx`, `src/components/reader/Filmstrip.tsx` | `H` key or center tap toggles chrome; **Ring** HUD toggle shows circular progress ring; filmstrip scrubber with bookmark + chapter (`CH`) / splash (`SP`) ticks. *(No UI calls `delete_page_tick`.)* |
| Bookmarks | `src/components/reader/ReaderView.tsx`, `src-tauri/src/db/mod.rs` | `B` key, HUD star button, Thumb-Arc `★ BM` button, **Bookmarks** list popover. |
| Save current page as PNG/JPEG | `src/components/reader/ReaderView.tsx`, `src-tauri/src/commands.rs` | HUD **Save Page** button → native save dialog (`pickSaveImagePath`). |
| Look menu (paper stocks & image adjustments) | `src/components/reader/DisplayEffectsPopover.tsx`, `src/lib/imageEffects.ts` | HUD **Look** button: paper stocks (`Raw Digital`, `Newsprint`, `Glossy`), Brightness (50–150%), Contrast (50–150%), Grayscale, Invert Colors, Reset. |
| Guided Panel View & editor | `src/components/reader/GuidedPanelOverlay.tsx`, `src/lib/panelGuide.ts`, `src-tauri/src/db/phase2.rs` | HUD **Panels** button: preset LTR/RTL grids, draw/edit custom panel boxes, save/clear to SQLite. |
| Thumb-Arc one-handed quick menu | `src/components/reader/ThumbArcMenu.tsx` | Bottom-right floating corner button inside reader (`SINGLE`/`FIT`/`FULL`/`LTR`/`★ BM`/`LIB`). |
| EPUB & TXT reader | `src/components/reader/TextReaderPane.tsx`, `src/components/reader/EpubDrawers.tsx`, `src/lib/epubStore.ts`, `src-tauri/src/formats/epub.rs`, `src-tauri/src/formats/epub_rich.rs`, `src-tauri/src/formats/txt.rs` | Open `.epub` or `.txt`. Layouts: `Scroll`, `Single Page`, `2-Page Spread` (`L` cycles); themes: `Dark`, `Light`, `Sepia` (`T` cycles); TOC drawer (`O`); Typography drawer (fonts, sliders, alignment, writing mode, presets, custom CSS, reset); highlights & notes drawer + export (TXT/MD/JSON); footnotes popup; image lightbox; back/forward link history; TTS (`Speak`/stop); reading pace & footer. |
| In-page text search & pausable OCR | `src/components/reader/SearchDrawer.tsx`, `src-tauri/src/library/ocr_jobs.rs`, `src-tauri/src/platform/ocr.rs`, `src-tauri/src/platform/ocr_external.rs` | HUD **Search** button, `Ctrl+F`, or `/`. Direct text search for PDF/EPUB/TXT; background OCR job start/pause/status for scanned image comics with `panel://ocr-progress` events. |
| Shortcuts modal | `src/components/reader/ShortcutsModal.tsx` | HUD `?` button or `?` key. |
| Settings modal | `src/components/settings/SettingsModal.tsx` | Library **Settings** button. Manages themes (`comic`, `high-contrast`, `light`), text scale, default reader layout/fit/direction/paper stock, spot color sampling, touch sensitivity, language (`en`, `es`, `fr`, `ja`), format badge toggle, ComicVine API key, folders list, update check, **Copy Logs**. |
| User-approved updater | `src/components/settings/SettingsModal.tsx`, `src-tauri/tauri.conf.json` | Settings → **Check for Updates** (`@tauri-apps/plugin-updater`; currently `endpoints: []`). |
| Local logging & Copy Logs | `src-tauri/src/logging.rs`, `src/components/settings/SettingsModal.tsx` | Settings → **Copy Logs** invokes `get_recent_logs`. |

---

## 2. Registered Tauri Commands (51 total in `src-tauri/src/lib.rs`)

All 51 registered commands have matching wrappers in `src/lib/tauri.ts` (0 unregistered, 0 missing wrappers). Five registered commands (and one helper export, `panelMediaUrl`) are **never called** by the application UI.

| # | Command (`commands::*`) | `src/lib/tauri.ts` wrapper | App Callers (`src/`, excl. tests & e2e) | Status |
| --- | --- | --- | --- | --- |
| 1 | `get_app_info` | `getAppInfo` | *(none)* | **UNUSED** |
| 2 | `get_recent_logs` | `getRecentLogs` | `SettingsModal.tsx` | Called |
| 3 | `take_launch_files` | `takeLaunchFiles` | `App.tsx` | Called |
| 4 | `list_folders` | `listFolders` | `App.tsx` | Called |
| 5 | `add_folder` | `addFolder` | `App.tsx`, `LibraryView.tsx`, `SettingsModal.tsx` | Called |
| 6 | `remove_folder` | `removeFolder` | `App.tsx`, `SettingsModal.tsx` | Called |
| 7 | `scan_all_folders` | `scanAllFolders` | `App.tsx` | Called |
| 8 | `rename_comic` | `renameComic` | `InstantPeekModal.tsx` | Called |
| 9 | `fetch_online_metadata` | `fetchOnlineMetadata` | `InstantPeekModal.tsx` | Called |
| 10 | `open_external_url` | `openExternalUrl` | `LibraryView.tsx`, `SettingsModal.tsx`, `TextReaderPane.tsx` | Called |
| 11 | `open_external_path` | `openExternalPath` | `App.tsx` | Called |
| 12 | `list_comics` | `listComics` | `App.tsx`, `LibraryView.tsx` | Called |
| 13 | `get_comic` | `getComic` | *(none)* | **UNUSED** |
| 14 | `remove_comic_entry` | `removeComicEntry` | `App.tsx`, `InstantPeekModal.tsx` | Called |
| 15 | `find_duplicates` | `findDuplicates` | `App.tsx` | Called |
| 16 | `queue_thumbnails` | `queueThumbnails` | `App.tsx` | Called |
| 17 | `get_page_metadata` | `getPageMetadata` | *(none)* | **UNUSED** |
| 18 | `get_text_chapter` | `getTextChapter` | `ReaderView.tsx` | Called |
| 19 | `get_epub_book_info` | `getEpubBookInfo` | `ReaderView.tsx` | Called |
| 20 | `preload_pages` | `preloadPages` | `ReaderView.tsx` | Called |
| 21 | `update_reading_progress` | `updateReadingProgress` | `ReaderView.tsx` | Called |
| 22 | `list_bookmarks` | `listBookmarks` | `ReaderView.tsx` | Called |
| 23 | `add_bookmark` | `addBookmark` | `ReaderView.tsx` | Called |
| 24 | `remove_bookmark` | `removeBookmark` | `ReaderView.tsx` | Called |
| 25 | `save_page_as_image` | `savePageAsImage` | `ReaderView.tsx` | Called |
| 26 | `get_settings` | `getSettings` | `App.tsx` | Called |
| 27 | `save_settings` | `saveSettings` | `App.tsx` | Called |
| 28 | `list_tags` | `listTags` | `App.tsx` | Called |
| 29 | `get_comic_tags` | `getComicTags` | `InstantPeekModal.tsx` | Called |
| 30 | `add_tag_to_comic` | `addTagToComic` | `InstantPeekModal.tsx` | Called |
| 31 | `remove_tag_from_comic` | `removeTagFromComic` | `InstantPeekModal.tsx` | Called |
| 32 | `delete_tag` | `deleteTag` | *(none)* | **UNUSED** |
| 33 | `list_collections` | `listCollections` | `App.tsx` | Called |
| 34 | `create_collection` | `createCollection` | `App.tsx` | Called |
| 35 | `delete_collection` | `deleteCollection` | `App.tsx` | Called |
| 36 | `add_comic_to_collection` | `addComicToCollection` | `App.tsx`, `InstantPeekModal.tsx` | Called |
| 37 | `remove_comic_from_collection` | `removeComicFromCollection` | `App.tsx`, `InstantPeekModal.tsx` | Called |
| 38 | `get_comic_collection_ids` | `getComicCollectionIds` | `InstantPeekModal.tsx` | Called |
| 39 | `list_arcs` | `listArcs` | `App.tsx` | Called |
| 40 | `create_arc` | `createArc` | `App.tsx` | Called |
| 41 | `delete_arc` | `deleteArc` | `App.tsx` | Called |
| 42 | `set_arc_comics` | `setArcComics` | `App.tsx` | Called |
| 43 | `get_page_panels` | `getPagePanels` | `ReaderView.tsx` | Called |
| 44 | `save_page_panels` | `savePagePanels` | `ReaderView.tsx` | Called |
| 45 | `list_page_ticks` | `listPageTicks` | `ReaderView.tsx` | Called |
| 46 | `upsert_page_tick` | `upsertPageTick` | `ReaderView.tsx` | Called |
| 47 | `delete_page_tick` | `deletePageTick` | *(none)* | **UNUSED** |
| 48 | `search_comic_text` | `searchComicText` | `SearchDrawer.tsx` | Called |
| 49 | `start_text_index_job` | `startTextIndexJob` | `SearchDrawer.tsx` | Called |
| 50 | `pause_text_index_job` | `pauseTextIndexJob` | `SearchDrawer.tsx` | Called |
| 51 | `get_text_index_status` | `getTextIndexStatus` | `SearchDrawer.tsx` | Called |

*(Note: `inventory_audit.cjs` also matched `add_folder`/`remove_folder` as i18n key substrings inside `src/i18n/*.ts`; those are translation keys, not callers.)*

### Custom `panel://` URI Protocol Routes (`src-tauri/src/lib.rs:103-259`)
- `panel://thumb/:comic_id` (`http://panel.localhost/thumb/:comic_id` on Windows)
- `panel://page/:comic_id/:page_index[?w=px]`
- `panel://filmstrip/:comic_id/:page_index`
- `panel://epub/:comic_id/*resource_path`

### Events
- Backend → Frontend: `panel://library-updated`, `panel://thumbnail-ready`, `panel://open-paths`, `panel://ocr-progress`
- Window plugin: `onDragDropEvent`

---

## 3. Settings Inventory

### 3.1 SQLite-backed `AppSettings` (`src-tauri/src/db/models.rs:166-210`)
Stored as a JSON blob in SQLite `settings` table (`get_settings` / `save_settings`).

| Field (camelCase JSON) | Type | Default | Proof of Effect |
| --- | --- | --- | --- |
| `theme` | `string` | `"comic"` | Sets theme attribute (`comic` / `high-contrast` / `light`) controlling `tokens.css` variables. |
| `textScale` | `number` | `1.0` | Scales root UI font sizing (tested 100%/120%/135% in CSS rules). |
| `defaultLayout` | `string` | `"single"` | Seeds initial reader `layout` when opening an issue. |
| `defaultFitMode` | `string` | `"fit-screen"` | Seeds initial reader `fitMode`. |
| `defaultReadingDirection` | `string` | `"ltr"` | Seeds initial reader `direction` (`ltr`/`rtl`). |
| `defaultPaperStock` | `string` | `"raw"` | Seeds initial reader paper-stock filter (`raw`/`newsprint`/`glossy`). |
| `spotColorSampling` | `boolean` | `true` | Enables/disables cover-sampled spot color accent (defers to High-Contrast theme). |
| `touchSensitivity` | `number` | `1.0` | Adjusts gesture swipe/drag threshold multipliers. |
| `language` | `string` | `"en"` | Selects `en`/`es`/`fr`/`ja` bundle (190 keys each, 100% key parity) and syncs `<html lang>`. |
| `checkUpdatesPrompt` | `boolean` | `true` | Stored in `AppSettings`; **note:** updater `endpoints` in `tauri.conf.json` is `[]`, so live update checks cannot succeed yet. |
| `comicvineApiKey` | `string` | `""` | Sent by `fetch_online_metadata` as `?api_key=` query param. Verified roundtrip in `qa_runner`. |
| `showFormatBadge` | `boolean` | `true` | Toggles format badge display on `ComicCard`. |
| `epubTheme` | `string` | `"dark"` | Scoped EPUB-only theme (`dark`/`light`/`sepia`), cycled via `T`. |

> **Resilience risk (`BUG-19`):** `src-tauri/src/db/mod.rs:680` deserializes settings with `serde_json::from_str(&json).unwrap_or_default()`, silently wiping all settings (including `comicvineApiKey`) if a single field fails to parse.

### 3.2 EPUB `localStorage` Settings & State (`src/lib/epubStore.ts`)

| Storage Key | Default / Shape | Effect |
| --- | --- | --- |
| `panel.epub.typography.global` | `DEFAULT_EPUB_TYPOGRAPHY` | Fallback typography across books. |
| `panel.epub.typography.book.{id}` | Per-book copy of `EpubTypography` | `fontFamily: "atkinson"`, `fontSizePx: 18` (14–32), `lineHeight: 1.72` (1.25–2.2), `marginCh: 68` (45–95), `paragraphSpacingEm: 1.05` (0.4–1.8), `align: "left"` (`left`/`justify`), `layout: "scroll"` (`scroll`/`paginated-1`/`paginated-2`), `writingMode: "horizontal"` (`horizontal`/`vertical`), `overridePublisherStyles: true`, `dimDarkImages: true`, `showLightFooter: true`, `customCss: ""`. |
| `panel.epub.presets.custom` | `[]` | Custom saved presets (no delete UI exists). |
| `panel.epub.anchor.{id}` | `{ chapterIndex, scrollRatio, anchorText?, updatedAt }` | Intra-chapter reading position anchor. |
| `panel.epub.highlights.{id}` | `EpubHighlight[]` | Multi-color (`yellow`/`green`/`blue`/`pink`) highlights & notes (no edit-highlight UI exists). |
| `panel.epub.pace.{id}` | `230` (clamped 80–800 WPM) | Per-book reading speed used for time-left footer estimate. |

> **Missing control:** `src/styles/reader.css` hardcodes `hyphens: auto;` with no toggle in `EpubTypography` or `EpubDrawers.tsx`, despite `README.md` claiming an alignment/hyphenation control.

---

## 4. UI Controls Audit — Dead, Missing, or Incomplete Controls

| Component / Location | Finding |
| --- | --- |
| `delete_tag` command (`lib.rs:355`, `tauri.ts:309`) | Registered and wrapped, **never called** — no UI button to permanently delete a tag from the library. |
| `delete_page_tick` command (`lib.rs:370`, `tauri.ts:390`) | Registered and wrapped, **never called** — users can add chapter/splash ticks (`upsert_page_tick`) but cannot delete them. |
| `get_app_info`, `get_comic`, `get_page_metadata` | Registered and wrapped, **never called** in `src/`. |
| `EpubDrawers.tsx` — Highlights | Users can add, delete, and export highlights, but there is **no Edit Highlight / Edit Note** control. |
| `EpubDrawers.tsx` — Custom presets | Users can save custom presets, but there is **no Delete Custom Preset** control. |
| `EpubDrawers.tsx` — Highlight export | Uses `<a download>` Blob instead of Tauri native save dialog. |
| `TextReaderPane.tsx` — TTS | Has Start (`Speak`) and Stop only — **no Pause/Resume** button. |
| `TextReaderPane.tsx` — Popups (`lightboxSrc`, `footnoteText`, `externalUrlPrompt`) | Do not close on `Esc`. |
| `ThumbArcMenu.tsx` | Does not close on `Esc`. |
| `InstantPeekModal.tsx` | **Remove from library** only appears when `comic.isMissing` is true; `addTag` errors are silently swallowed. |
| `LibraryView.tsx` / `ArcStrip.tsx` | Deleting a collection or arc has **no confirmation or undo**. |
| `ComicCard.tsx:134` | Nests `<span role="button">` inside a parent `<button>` (invalid interactive nesting). |
| `LibraryView.tsx:266`, `SettingsModal.tsx:332`, `TextReaderPane.tsx:1201` | `openExternalUrl(...)` invoked with `void` and **no `.catch()`** — errors silently vanish as unhandled rejections. |
| `src/lib/tauri.ts:39` (`panelMediaUrl`) | Exported helper not directly called outside `tauri.ts` (used internally by URL builders). |

---

## 5. Documentation vs. Actual Behavior Mismatches

| Source | Claim | Actual Behavior |
| --- | --- | --- |
| `README.md:17` | Longbox View has "hover-visible spines whose thickness scales for trades and omnibuses" | `LongboxView.tsx` renders a 3D Cover Flow stack; `computeSpineThicknessPx` is unused. |
| `README.md:22` | Typography drawer includes "alignment/hyphenation" | `reader.css` hardcodes `hyphens: auto;`; no UI toggle exists. |
| `README.md:83` | `npm run test:e2e` runs **12** Playwright tests | Actual Playwright suite has **16** tests (and currently all 16 fail due to `BUG-01`). |
| `README.md:158` | Screenshots labeled **Panel v0.5.0** | Repo target version is `0.6.0`. |
| `README.md:163` | Calls **GetComics ↗** "optional" | Button is always rendered in `LibraryView.tsx` with no toggle. |
| `ShortcutsModal.tsx` | Lists keyboard shortcuts | Omits `O` (TOC drawer), `Ctrl+K`, mouse side buttons (Back/Forward), `Ctrl+Wheel`, and `Shift+Wheel`. |
| `CHANGELOG.md:16-68` | Section ordering | `[Unreleased]`, `[0.3.0]`, `[0.2.0]`, `[0.1.0]` appear below `[0.6.0]`; `v0.4.0`/`v0.5.0` entries are missing/mismatched. |
| `src-tauri/src/metadata/online.rs:11` | User-Agent header | Still hardcoded to `PanelComicReader/0.3 (+https://github.com/lcarlxx/Panel)`. |
