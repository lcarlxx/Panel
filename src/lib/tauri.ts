import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  BookmarkRecord,
  CollectionRecord,
  ComicRecord,
  DuplicateGroup,
  EpubBookInfo,
  FolderRecord,
  LibraryQuery,
  OcrJobStatus,
  PageMetadataDto,
  PageTickRecord,
  PanelRectInput,
  PanelRectRecord,
  ReadingArcRecord,
  ScanReport,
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
  const selected = await save({
    defaultPath: defaultName,
    filters: [
      { name: "PNG Image", extensions: ["png"] },
      { name: "JPEG Image", extensions: ["jpg", "jpeg"] },
    ],
  });
  return typeof selected === "string" ? selected : null;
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
