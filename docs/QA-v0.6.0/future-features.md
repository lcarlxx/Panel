# Panel — Future Feature Recommendations (Post-v0.6.0)

*Prepared after completing and verifying all v0.6.0 QA fixes. None of the items below have been implemented.*

---

## Top Five Recommendations (Ranked)

### 1. Series Grouping & Stacked Issue Folders in Library Grid
- **User problem:** Readers with 500–5,000+ single issues face a flat wall of covers even when filenames already parse cleanly into `series` and `issue_number`. Finding the next unread issue of a run requires typing into search or manually curating a Collection or Reading Arc for every title.
- **Value:** Very High — immediately makes large comic libraries effortless to browse, surfaces unread badges per series, and turns Panel into a true daily comic manager rather than a flat file grid.
- **Effort:** Medium (SQLite `GROUP BY COALESCE(series, title)` query or client-side toggleable grouping mode, stacked-cover card variant in Print-Comic style, series drill-down view with "Continue Series" button).
- **Risks & dependencies:** Depends on accurate filename/ComicVine `series` normalization (e.g., `"Spider-Man"` vs `"Spider-Man (2022)"`). Needs a one-click toggle between *Issues* and *Series* views so users with messy filenames are never trapped in broken groups.

### 2. Double-Page Spread Offset Toggle (`Cover Solo` / `Shift Spread Pairing`) + Automatic Margin Auto-Crop
- **User problem:** Two classic pain points in comic & manga readers: (a) double-page spreads pair `(1,2), (3,4)` when a comic has a single cover followed by a 2-page splash on pages `(2,3)`, splitting double-page artwork down the middle; and (b) scanned comics/manga often have uneven white/black scanner borders that waste screen space.
- **Value:** Very High — directly improves core reading quality on every single issue and volume, especially for manga and older scans.
- **Effort:** Small–Medium (per-comic `spread_offset` boolean column in SQLite + 1-button HUD toggle `1|23` vs `12|34`; lightweight Rust luminance-edge bounding-box trim cached alongside page metadata with a per-session `Auto-Crop` toggle in the Look menu).
- **Risks & dependencies:** Auto-crop must conservatively clamp max crop percentage (e.g., ≤12% per edge) and respect dark-background splash pages so full-bleed black art isn't accidentally clipped; keep it opt-in per book or default setting.

### 3. Virtualized Library Grid & Viewport-Driven Thumbnail Queue
- **User problem:** Currently `LibraryView` renders all matching `<ComicCard>` nodes into the DOM at once and `App.tsx` queues thumbnails for only the first 80 comics. Libraries with 2,000+ issues incur slow DOM reconciliation on filter switches and show un-rendered covers below item 80 until scrolled/reloaded.
- **Value:** High — preserves sub-100 ms search/filter responsiveness and instant cover loading as libraries scale from hundreds to tens of thousands of comics.
- **Effort:** Medium (windowed CSS Grid virtualizer or `@tanstack/react-virtual` + `IntersectionObserver` feeding `queue_thumbnails` for visible ±2 rows, plus targeted state patching for `panel://thumbnail-ready` without re-rendering the whole `App` tree).
- **Risks & dependencies:** Virtualization must preserve keyboard arrow/Tab navigation, Longbox sync, and scroll position when returning from the reader. Adding a tiny dependency (`@tanstack/react-virtual`) or writing a ~120-line zero-dep grid windowing hook should be weighed against bundle size.

### 4. SQLite-Backed EPUB Annotations, Presets & Library Backup/Export
- **User problem:** EPUB highlights, notes, typography presets, reading pace stats, and `showProgressRing` currently live in WebView2 `localStorage` rather than `panel.db`. Clearing WebView2 cache, switching machines, or using `PANEL_DATA_DIR` portable mode silently loses EPUB highlights and presets; exporting annotations also uses a browser Blob download instead of a native save dialog.
- **Value:** High — protects reader notes and highlights with the same durability as comic progress and bookmarks, and unlocks single-file backup/restore (`Export / Import Panel Backup`).
- **Effort:** Medium (non-destructive Schema v4 tables for `epub_highlights`, `epub_presets`, `reader_prefs`; one-time automatic migration from `localStorage` on first launch; native Tauri `save_text_file` dialog for Markdown/JSON/TXT exports).
- **Risks & dependencies:** Must migrate existing `localStorage` entries idempotently without duplicating highlights if a user opens an older build. Keep backup files strictly local and offline.

### 5. Dedicated Interactive Render Pool & Open-Handle Caching for PDF/CB7/CBT (`PERF-02`–`PERF-05`)
- **User problem:** Live `panel://` page requests currently share the global `rayon` thread pool with background thumbnail generation and preloading, and PDFs/CB7/CBT/EPUB manifests re-open handles on uncached turns. Under heavy simultaneous scanning + zoomed 2400 px PDF reading, background work can compete with interactive page turns.
- **Value:** Medium–High — guarantees zero-stutter page turns during active library scans, OCR indexing, and rapid zoomed PDF browsing.
- **Effort:** Medium–Large (dedicated small `rayon` pool for interactive page/EPUB requests vs. background thumbs/preloads; single-thread PDFium actor with LRU open-document cache; EPUB manifest/spine metadata cache keyed by `(path, size, mtime)`; `cbt`/`cb7` index cache).
- **Risks & dependencies:** PDFium handles are `!Send`/`!Sync` and C-allocated, so a dedicated worker thread with idle eviction and file-change invalidation is essential to prevent memory growth or file-locking issues on Windows when users rename/delete an open PDF.

---

## Additional Ranked Recommendations (6–10)

### 6. Automatic Comic Panel Gutter Detection for Guided Panel View
- **User problem:** Guided Panel View currently requires manually drawing panel boxes or picking a fixed uniform grid, which rarely matches dynamic comic layouts (irregular splash panels, diagonal gutters, 5-panel pages).
- **Value:** High for tablet/handheld and small-laptop readers — makes Guided Panel View effortless out of the box while keeping the manual editor for touch-ups.
- **Effort:** Large (offline Rust connected-component / gutter-projection detector in `src-tauri`, saving detected rects with `source = 'auto'` into existing `panel_guides` table).
- **Risks & dependencies:** Borderless bleed panels and dark gutters have false-split edge cases; must run off-thread with a <150 ms budget per page and always allow one-tap fallback to full-page view.

### 7. Optional Read-Only `ComicInfo.xml` & EPUB/PDF Metadata Import + Batch ComicVine Matching
- **User problem:** Many curated comic libraries already contain rich `ComicInfo.xml` sidecars/entries (series, writer, penciller, story arc, manga flag, summary) created by ComicRack/Kavita/Komga. Currently Panel relies on filename parsing plus one-by-one manual ComicVine fetches.
- **Value:** Medium–High — saves hours of manual metadata entry for collectors and auto-sets RTL manga direction and story arcs with zero network traffic.
- **Effort:** Medium (opt-in Settings toggle to parse `ComicInfo.xml` strictly read-only with `quick-xml` limits, never overriding `title_manual` / `metadata_source = 'manual'`; plus a series-level ComicVine lookup option in Instant Peek).
- **Risks & dependencies:** Re-introducing `ComicInfo.xml` parsing requires strict XML entity/size guards (already familiar via `epub.rs`) and must respect the existing filename-only default unless enabled, or be explicitly approved as a UX preference.

### 8. Full i18n Completion & Modal Focus-Trap Accessibility Pass
- **User problem:** While the 190-key translation dictionary has 100% parity across `en`/`es`/`fr`/`ja`, several newer v0.5–v0.6 UI surfaces (`TitleBar`, `EpubDrawers`, `ThumbArcMenu`, `ShortcutsModal`, delete confirmations) still contain hardcoded English strings, and modals lack a strict Tab focus-trap/restore hook.
- **Value:** Medium — makes non-English locales feel genuinely native and brings Panel to full WCAG 2.1 AA keyboard/screen-reader polish.
- **Effort:** Small (extract ~45 remaining strings into `en/es/fr/ja` with automated lint/test check; add a ~40-line `useFocusTrap(ref, isOpen)` hook shared across all modals and drawers).
- **Risks & dependencies:** Low risk; needs careful review of Japanese/Spanish/French string lengths at 120%–135% text scale so compact HUD buttons do not overflow.

### 9. Reading Statistics & Seamless "Next Issue in Series / Folder" Transition
- **User problem:** Reaching the last page of an issue currently stops at the end of the file; readers bingeing a trade or manga series must exit to the library, locate the next issue, and open it.
- **Value:** Medium — removes friction at the exact moment a reader is most engaged, and adds a lightweight offline reading log (pages/day, finished issues, active streak).
- **Effort:** Small–Medium (detect next natural-sorted issue in the same Arc, Series, or Folder and show an unobtrusive monochrome "Next Issue →" end-of-book card/button; optional local-only `reading_sessions` SQLite table).
- **Risks & dependencies:** Must respect Reading Arc order first, then Series order, then Folder natural sort; keep analytics 100% local and zero-telemetry.

### 10. Customizable Keyboard Shortcuts & Touch Edge-Zone Tuning
- **User problem:** Power users coming from CDisplayEx, YACReader, or Tachiyomi/Mihon have strong muscle memory (e.g., `J`/`K`, `W`/`S`, numpad, or inverted tap zones for left-handed reading) that differs from fixed defaults.
- **Value:** Medium — improves ergonomics for left-handed touch users and longtime desktop comic readers without cluttering the default UI.
- **Effort:** Small–Medium (JSON keymap override map in `AppSettings`, rebind UI inside `ShortcutsModal` or Settings, and a Left/Right/Both-edge tap zone preset in Settings).
- **Risks & dependencies:** Must validate against reserved/conflicting bindings (`Esc`, text input focus) and provide a one-click "Reset to Defaults" button.
