import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  BookmarkRecord,
  CblImportPreviewDto,
  CollectionRecord,
  ComicRecord,
  CropMarginsDto,
  DuplicateGroup,
  EpubBookInfo,
  EpubHighlightRecord,
  EpubPresetRecord,
  FolderRecord,
  LibraryQuery,
  OcrJobStatus,
  PageMetadataDto,
  PageTickRecord,
  PanelRectInput,
  PanelRectRecord,
  ReadingArcRecord,
  ReadingStatsRecord,
  ScanReport,
  SeriesDisplayPresetRecord,
  TagRecord,
  TextChapterDto,
  TextSearchHit,
} from "../types/panel";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function isWindowsPlatform(): boolean {
  if (typeof navigator === "undefined") return true;
  return /win/i.test(navigator.userAgent);
}

/**
 * Builds a URL handled by Panel's custom asynchronous `panel://` URI scheme.
 * On Windows WebView2, Tauri maps custom schemes to `http://<scheme>.localhost/`.
 */
export function panelMediaUrl(route: string): string {
  const clean = route.replace(/^\/+/, "");
  if (isWindowsPlatform()) {
    return `http://panel.localhost/${clean}`;
  }
  return `panel://localhost/${clean}`;
}

export function coverThumbUrl(comicId: number, cacheBust?: number): string {
  const base = panelMediaUrl(`thumb/${comicId}`);
  return cacheBust ? `${base}?v=${cacheBust}` : base;
}

export function pageImageUrl(
  comicId: number,
  pageIndex: number,
  targetWidth?: number,
): string {
  const base = panelMediaUrl(`page/${comicId}/${pageIndex}`);
  if (targetWidth && targetWidth > 0) {
    return `${base}?w=${Math.round(targetWidth)}`;
  }
  return base;
}

export function filmstripThumbUrl(comicId: number, pageIndex: number): string {
  return panelMediaUrl(`filmstrip/${comicId}/${pageIndex}`);
}

export function epubAssetUrl(comicId: number, resourcePath: string): string {
  const encoded = resourcePath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return panelMediaUrl(`epub/${comicId}/${encoded}`);
}

export async function getEpubBookInfo(comicId: number): Promise<EpubBookInfo> {
  return invoke("get_epub_book_info", { comicId });
}

export async function getAppInfo(): Promise<{ name: string; version: string }> {
  return invoke("get_app_info");
}

export async function getRecentLogs(): Promise<string> {
  return invoke("get_recent_logs");
}

export async function takeLaunchFiles(): Promise<string[]> {
  return invoke("take_launch_files");
}

export async function listFolders(): Promise<FolderRecord[]> {
  return invoke("list_folders");
}

export async function pickFolderDialog(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Select Comic Folder",
  });
  return typeof selected === "string" ? selected : null;
}

export async function pickSaveImagePath(defaultName: string): Promise<string | null> {
  return invoke<string | null>("pick_save_file", {
    title: "Save Page As",
    defaultName,
    defaultDir: null,
    filters: [
      { name: "PNG Image", extensions: ["png"] },
      { name: "JPEG Image", extensions: ["jpg", "jpeg"] },
    ],
  });
}

export async function addFolder(path: string): Promise<[FolderRecord, ScanReport]> {
  return invoke("add_folder", { path });
}

export async function removeFolder(folderId: number): Promise<void> {
  return invoke("remove_folder", { folderId });
}

export async function scanAllFolders(): Promise<ScanReport> {
  return invoke("scan_all_folders");
}

export async function renameComic(comicId: number, title: string): Promise<ComicRecord> {
  return invoke("rename_comic", { comicId, title });
}

export async function fetchOnlineMetadata(comicId: number): Promise<ComicRecord> {
  return invoke("fetch_online_metadata", { comicId });
}

export async function openExternalUrl(url: string): Promise<void> {
  return invoke("open_external_url", { url });
}

export async function openExternalPath(path: string): Promise<ComicRecord | null> {
  return invoke("open_external_path", { path });
}

export async function listComics(query?: LibraryQuery): Promise<ComicRecord[]> {
  return invoke("list_comics", { query: query ?? null });
}

export async function getComic(comicId: number): Promise<ComicRecord | null> {
  return invoke("get_comic", { comicId });
}

export async function removeComicEntry(comicId: number): Promise<void> {
  return invoke("remove_comic_entry", { comicId });
}

export async function findDuplicates(): Promise<DuplicateGroup[]> {
  return invoke("find_duplicates");
}

export async function listAmbiguousRelinks(): Promise<
  Array<{ contentHash: string; fileSize: number; newPath: string; candidates: ComicRecord[] }>
> {
  return invoke("list_ambiguous_relinks");
}

export async function resolveRelink(
  missingComicId: number,
  newComicId: number,
): Promise<ComicRecord> {
  return invoke("resolve_relink", { missingComicId, newComicId });
}

export async function queueThumbnails(comicIds: number[]): Promise<void> {
  if (comicIds.length === 0) return;
  return invoke("queue_thumbnails", { comicIds });
}

export async function getPageMetadata(
  comicId: number,
  pageIndex: number,
  targetWidth?: number,
): Promise<PageMetadataDto> {
  return invoke("get_page_metadata", {
    comicId,
    pageIndex,
    targetWidth: targetWidth ? Math.round(targetWidth) : null,
  });
}

export async function getTextChapter(
  comicId: number,
  chapterIndex: number,
): Promise<TextChapterDto> {
  return invoke("get_text_chapter", { comicId, chapterIndex });
}

export async function preloadPages(
  comicId: number,
  currentPage: number,
  targetWidth?: number,
): Promise<void> {
  return invoke("preload_pages", {
    comicId,
    currentPage,
    targetWidth: targetWidth ? Math.round(targetWidth) : null,
  });
}

export async function updateReadingProgress(
  comicId: number,
  currentPage: number,
  pageCount?: number,
): Promise<ComicRecord> {
  return invoke("update_reading_progress", {
    comicId,
    currentPage,
    pageCount: pageCount ?? null,
  });
}

export async function listBookmarks(comicId: number): Promise<BookmarkRecord[]> {
  return invoke("list_bookmarks", { comicId });
}

export async function addBookmark(
  comicId: number,
  pageIndex: number,
  label?: string,
): Promise<BookmarkRecord> {
  return invoke("add_bookmark", {
    comicId,
    pageIndex,
    label: label ?? null,
  });
}

export async function removeBookmark(
  comicId: number,
  pageIndex: number,
): Promise<void> {
  return invoke("remove_bookmark", { comicId, pageIndex });
}

export async function savePageAsImage(
  comicId: number,
  pageIndex: number,
  destPath: string,
): Promise<void> {
  return invoke("save_page_as_image", { comicId, pageIndex, destPath });
}

export async function getSettings(): Promise<AppSettings> {
  return invoke("get_settings");
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  return invoke("save_settings", { settings });
}

export async function setWindowFullscreen(fullscreen: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await getCurrentWindow().setFullscreen(fullscreen);
}

export async function getWindowFullscreen(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return getCurrentWindow().isFullscreen();
}

export async function listenLibraryUpdated(cb: () => void): Promise<UnlistenFn> {
  return listen("panel://library-updated", () => cb());
}

export async function listenThumbnailReady(
  cb: (payload: { comicId: number; coverAccent: string | null }) => void,
): Promise<UnlistenFn> {
  return listen<{ comicId: number; coverAccent: string | null }>(
    "panel://thumbnail-ready",
    (event) => cb(event.payload),
  );
}

export async function listenOpenPaths(
  cb: (paths: string[]) => void,
): Promise<UnlistenFn> {
  return listen<string[]>("panel://open-paths", (event) => cb(event.payload));
}

export async function listenDragDrop(
  cb: (event: { type: "over" | "drop" | "leave"; paths: string[] }) => void,
): Promise<UnlistenFn> {
  return getCurrentWindow().onDragDropEvent((ev) => {
    const payload = ev.payload;
    if (payload.type === "over" || payload.type === "enter") {
      cb({ type: "over", paths: [] });
    } else if (payload.type === "drop") {
      cb({ type: "drop", paths: payload.paths });
    } else {
      cb({ type: "leave", paths: [] });
    }
  });
}

// ── Phase 2 IPC Bridge ───────────────────────────────────────────────────────

export async function listTags(): Promise<TagRecord[]> {
  return invoke("list_tags");
}

export async function getComicTags(comicId: number): Promise<TagRecord[]> {
  return invoke("get_comic_tags", { comicId });
}

export async function addTagToComic(comicId: number, tagName: string): Promise<TagRecord> {
  return invoke("add_tag_to_comic", { comicId, tagName });
}

export async function removeTagFromComic(comicId: number, tagId: number): Promise<void> {
  return invoke("remove_tag_from_comic", { comicId, tagId });
}

export async function deleteTag(tagId: number): Promise<void> {
  return invoke("delete_tag", { tagId });
}

export async function listCollections(): Promise<CollectionRecord[]> {
  return invoke("list_collections");
}

export async function createCollection(
  name: string,
  description?: string,
): Promise<CollectionRecord> {
  return invoke("create_collection", { name, description: description ?? null });
}

export async function deleteCollection(collectionId: number): Promise<void> {
  return invoke("delete_collection", { collectionId });
}

export async function addComicToCollection(collectionId: number, comicId: number): Promise<void> {
  return invoke("add_comic_to_collection", { collectionId, comicId });
}

export async function removeComicFromCollection(
  collectionId: number,
  comicId: number,
): Promise<void> {
  return invoke("remove_comic_from_collection", { collectionId, comicId });
}

export async function getComicCollectionIds(comicId: number): Promise<number[]> {
  return invoke("get_comic_collection_ids", { comicId });
}

export async function listArcs(): Promise<ReadingArcRecord[]> {
  return invoke("list_arcs");
}

export async function createArc(
  name: string,
  description?: string,
): Promise<ReadingArcRecord> {
  return invoke("create_arc", { name, description: description ?? null });
}

export async function deleteArc(arcId: number): Promise<void> {
  return invoke("delete_arc", { arcId });
}

export async function setArcComics(arcId: number, comicIds: number[]): Promise<void> {
  return invoke("set_arc_comics", { arcId, comicIds });
}

export async function getPagePanels(
  comicId: number,
  pageIndex: number,
): Promise<PanelRectRecord[]> {
  return invoke("get_page_panels", { comicId, pageIndex });
}

export async function savePagePanels(
  comicId: number,
  pageIndex: number,
  panels: PanelRectInput[],
): Promise<PanelRectRecord[]> {
  return invoke("save_page_panels", { comicId, pageIndex, panels });
}

export async function listPageTicks(comicId: number): Promise<PageTickRecord[]> {
  return invoke("list_page_ticks", { comicId });
}

export async function upsertPageTick(
  comicId: number,
  pageIndex: number,
  title: string,
  kind: string,
): Promise<void> {
  return invoke("upsert_page_tick", { comicId, pageIndex, title, kind });
}

export async function deletePageTick(
  comicId: number,
  pageIndex: number,
  kind: string,
): Promise<void> {
  return invoke("delete_page_tick", { comicId, pageIndex, kind });
}

export async function searchComicText(
  comicId: number,
  query: string,
): Promise<TextSearchHit[]> {
  return invoke("search_comic_text", { comicId, query });
}

export async function startTextIndexJob(comicId: number): Promise<OcrJobStatus> {
  return invoke("start_text_index_job", { comicId });
}

export async function pauseTextIndexJob(comicId: number): Promise<OcrJobStatus> {
  return invoke("pause_text_index_job", { comicId });
}

export async function getTextIndexStatus(comicId: number): Promise<OcrJobStatus> {
  return invoke("get_text_index_status", { comicId });
}

export async function listenOcrProgress(
  cb: (status: OcrJobStatus) => void,
): Promise<UnlistenFn> {
  return listen<OcrJobStatus>("panel://ocr-progress", (event) => cb(event.payload));
}

export async function setComicSpreadOffset(comicId: number, offset: boolean): Promise<void> {
  return invoke("set_comic_spread_offset", { comicId, offset });
}

export async function getPageCropMargins(
  comicId: number,
  pageIndex: number,
): Promise<CropMarginsDto> {
  return invoke("get_page_crop_margins", { comicId, pageIndex });
}

export async function autoDetectPagePanels(
  comicId: number,
  pageIndex: number,
  direction: string,
): Promise<PanelRectRecord[]> {
  return invoke("auto_detect_page_panels", { comicId, pageIndex, direction });
}

export async function applySeriesMetadata(
  seriesName: string,
  meta: { writer?: string | null; penciller?: string | null; summary?: string | null; year?: number | null },
): Promise<number> {
  return invoke("apply_series_metadata", {
    seriesName,
    writer: meta.writer ?? null,
    penciller: meta.penciller ?? null,
    summary: meta.summary ?? null,
    year: meta.year ?? null,
  });
}

export async function listEpubHighlightsDb(comicId: number): Promise<EpubHighlightRecord[]> {
  return invoke("list_epub_highlights", { comicId });
}

export async function upsertEpubHighlightDb(highlight: EpubHighlightRecord): Promise<void> {
  return invoke("upsert_epub_highlight", { highlight });
}

export async function deleteEpubHighlightDb(id: string): Promise<void> {
  return invoke("delete_epub_highlight", { id });
}

export async function listEpubPresetsDb(): Promise<EpubPresetRecord[]> {
  return invoke("list_epub_presets");
}

export async function upsertEpubPresetDb(
  id: string,
  name: string,
  settingsJson: string,
): Promise<void> {
  return invoke("upsert_epub_preset", { id, name, settingsJson });
}

export async function deleteEpubPresetDb(id: string): Promise<void> {
  return invoke("delete_epub_preset", { id });
}

export async function getReaderPref(key: string): Promise<string | null> {
  return invoke("get_reader_pref", { key });
}

export async function setReaderPref(key: string, valueJson: string): Promise<void> {
  return invoke("set_reader_pref", { key, valueJson });
}

export async function pickSaveTextPath(
  defaultName: string,
  ext: string,
  filterLabel: string,
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("pick_save_file", {
    title: "Save File As",
    defaultName,
    defaultDir: null,
    filters: [{ name: filterLabel, extensions: [ext] }],
  });
}

export async function saveTextFile(destPath: string, content: string): Promise<void> {
  return invoke("save_text_file", { destPath, content });
}

export async function pickOpenBackupPath(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({
    multiple: false,
    filters: [{ name: "Panel Backup (JSON)", extensions: ["json"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function exportLibraryBackup(): Promise<string> {
  return invoke("export_library_backup");
}

export async function importLibraryBackup(json: string): Promise<number> {
  return invoke("import_library_backup", { json });
}

export async function getReadingStats(): Promise<ReadingStatsRecord> {
  return invoke("get_reading_stats");
}

export async function getSeriesDisplayPreset(
  seriesKey: string,
): Promise<SeriesDisplayPresetRecord | null> {
  return invoke("get_series_display_preset", { seriesKey });
}

export async function setSeriesDisplayPreset(
  seriesKey: string,
  cleanupPreset: string,
  cleanupIntensity: number,
): Promise<void> {
  return invoke("set_series_display_preset", {
    seriesKey,
    cleanupPreset,
    cleanupIntensity,
  });
}

export async function pickOpenCblPath(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await open({
    multiple: false,
    title: "Import Reading List (.cbl)",
    filters: [{ name: "Comic Reading List (CBL)", extensions: ["cbl", "xml"] }],
  });
  return typeof selected === "string" ? selected : null;
}

export async function previewCblImport(path: string): Promise<CblImportPreviewDto> {
  return invoke("preview_cbl_import", { path });
}

export async function commitCblImport(
  name: string,
  comicIds: number[],
): Promise<ReadingArcRecord> {
  return invoke("commit_cbl_import", { name, comicIds });
}
