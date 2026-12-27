use crate::db::{
    AppSettings, BookmarkRecord, CollectionRecord, ComicRecord, DuplicateGroup, FolderRecord,
    LibraryDb, LibraryQuery, PageTickRecord, PanelRectInput, PanelRectRecord, ReadingArcRecord,
    TagRecord, TextSearchHit,
};
use crate::formats::{self, PageContent};
use crate::library::cache::MediaCache;
use crate::library::ocr_jobs::{OcrJobManager, OcrJobStatus};
use crate::library::scanner::{self, ScanReport};
use crate::library::watcher::LibraryWatcher;
use crate::logging;
use crate::platform::dialog::SaveDialogFilter;
use crate::platform::normalize_fs_path;
use image::ImageFormat;
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

pub struct AppState {
    pub db: Arc<LibraryDb>,
    pub cache: Arc<MediaCache>,
    pub watcher: Arc<LibraryWatcher>,
    pub ocr_jobs: Arc<OcrJobManager>,
    pub launch_queue: Mutex<Vec<String>>,
    pub inflight_thumbs: Arc<Mutex<HashSet<i64>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageMetadataDto {
    pub page_index: usize,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub is_spread: bool,
    pub is_text: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextChapterDto {
    pub title: String,
    pub paragraphs: Vec<String>,
    pub html: Option<String>,
    pub chapter_index: usize,
    pub total_chapters: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailReadyPayload {
    pub comic_id: i64,
    pub cover_accent: Option<String>,
}

#[tauri::command]
pub fn get_app_info() -> serde_json::Value {
    serde_json::json!({
        "name": "Panel",
        "version": env!("CARGO_PKG_VERSION"),
    })
}

#[tauri::command]
pub fn get_recent_logs(app: AppHandle) -> Result<String, String> {
    let log_path = logging::log_file_path(&app)?;
    logging::read_recent_logs(&log_path, 64 * 1024).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn take_launch_files(state: State<'_, AppState>) -> Vec<String> {
    let mut queue = state.launch_queue.lock();
    std::mem::take(&mut *queue)
}

#[tauri::command]
pub fn list_folders(state: State<'_, AppState>) -> Result<Vec<FolderRecord>, String> {
    state.db.list_folders().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn add_folder(
    path: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(FolderRecord, ScanReport), String> {
    let normalized = normalize_fs_path(Path::new(&path));
    if !normalized.is_dir() {
        return Err("Selected path is not an accessible directory.".to_string());
    }
    let path_str = normalized.to_string_lossy().into_owned();
    let folder = state.db.add_folder(&path_str).map_err(|e| e.to_string())?;
    state.watcher.watch_folder(folder.id, normalized.clone());

    let db = Arc::clone(&state.db);
    let pdfium_dirs = state.cache.pdfium_dirs().to_vec();
    let folder_id = folder.id;

    let report = tauri::async_runtime::spawn_blocking(move || {
        scanner::scan_folder(&db, folder_id, &normalized, &pdfium_dirs)
    })
    .await
    .map_err(|e| format!("scan worker failed: {e}"))??;

    let _ = app.emit("panel://library-updated", ());
    Ok((folder, report))
}

#[tauri::command]
pub fn remove_folder(
    folder_id: i64,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.watcher.unwatch_folder(folder_id);
    state
        .db
        .remove_folder(folder_id)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("panel://library-updated", ());
    Ok(())
}

#[tauri::command]
pub async fn scan_all_folders(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ScanReport, String> {
    let folders = state.db.list_folders().map_err(|e| e.to_string())?;
    let db = Arc::clone(&state.db);
    let pdfium_dirs = state.cache.pdfium_dirs().to_vec();

    let combined = tauri::async_runtime::spawn_blocking(move || {
        let mut total = ScanReport::default();
        for folder in folders {
            if let Ok(r) =
                scanner::scan_folder(&db, folder.id, Path::new(&folder.path), &pdfium_dirs)
            {
                total.scanned_files += r.scanned_files;
                total.added_or_updated += r.added_or_updated;
                total.skipped_unchanged += r.skipped_unchanged;
                total.marked_missing += r.marked_missing;
                total.errors += r.errors;
            }
        }
        total
    })
    .await
    .map_err(|e| format!("scan worker failed: {e}"))?;

    let _ = app.emit("panel://library-updated", ());
    Ok(combined)
}

#[tauri::command]
pub fn rename_comic(
    comic_id: i64,
    title: String,
    state: State<'_, AppState>,
) -> Result<ComicRecord, String> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        return Err("Title cannot be empty".to_string());
    }
    state
        .db
        .rename_comic(comic_id, trimmed)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Comic not found".to_string())
}

#[tauri::command]
pub async fn fetch_online_metadata(
    comic_id: i64,
    state: State<'_, AppState>,
) -> Result<ComicRecord, String> {
    let comic = state
        .db
        .get_comic(comic_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Comic not found".to_string())?;
    let settings = state.db.get_settings().map_err(|e| e.to_string())?;

    // Derive authoritative search hints from the filename so a previously wrong
    // online lookup (e.g. Invincible #077 matched to a 2005 translation volume or
    // Cyclops #001 overwritten with issue #4) self-heals on retry.
    let parsed_file = crate::metadata::comic_info::parse_from_filename(&comic.file_name);
    let search_series = parsed_file.series.as_deref().or(comic.series.as_deref());
    let search_issue = parsed_file
        .issue_number
        .as_deref()
        .or(comic.issue_number.as_deref());
    let search_year = parsed_file.year.or(comic.year).map(i64::from);

    let meta = crate::metadata::online::lookup_comicvine_with_year(
        &settings.comicvine_api_key,
        &comic.title,
        search_series,
        search_issue,
        search_year,
    )
    .await?;

    state
        .db
        .update_comic_metadata(
            comic_id,
            meta.series.as_deref(),
            meta.issue_number.as_deref(),
            meta.year,
            meta.writer.as_deref(),
            meta.penciller.as_deref(),
            meta.summary.as_deref(),
        )
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Comic not found after update".to_string())
}

pub fn validate_external_url(raw: &str) -> Result<String, String> {
    if raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("URL must not contain control characters or whitespace".to_string());
    }
    let parsed = reqwest::Url::parse(raw).map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "https" {
        return Err("Only https:// URLs are allowed".to_string());
    }
    if parsed.host_str().map(|h| h.is_empty()).unwrap_or(true) {
        return Err("URL must include a valid host".to_string());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("URLs with embedded credentials are not allowed".to_string());
    }
    Ok(parsed.to_string())
}

#[cfg(target_os = "windows")]
fn open_url_windows(url: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: *mut std::ffi::c_void,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> isize;
    }

    const SW_SHOWNORMAL: i32 = 1;
    let op: Vec<u16> = OsStr::new("open").encode_wide().chain(Some(0)).collect();
    let file: Vec<u16> = OsStr::new(url).encode_wide().chain(Some(0)).collect();
    let rc = unsafe {
        ShellExecuteW(
            ptr::null_mut(),
            op.as_ptr(),
            file.as_ptr(),
            ptr::null(),
            ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if rc <= 32 {
        return Err(format!("Failed to open URL (ShellExecuteW code {rc})"));
    }
    Ok(())
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let validated = validate_external_url(&url)?;
    #[cfg(target_os = "windows")]
    {
        open_url_windows(&validated)?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&validated)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&validated)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn open_external_path(
    path: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<ComicRecord>, String> {
    let normalized = normalize_fs_path(Path::new(&path));
    if normalized.is_dir() {
        let path_str = normalized.to_string_lossy().into_owned();
        let folder = state.db.add_folder(&path_str).map_err(|e| e.to_string())?;
        state.watcher.watch_folder(folder.id, normalized.clone());
        let db = Arc::clone(&state.db);
        let pdfium_dirs = state.cache.pdfium_dirs().to_vec();
        let fid = folder.id;
        tauri::async_runtime::spawn_blocking(move || {
            let _ = scanner::scan_folder(&db, fid, &normalized, &pdfium_dirs);
        })
        .await
        .map_err(|e| format!("scan failed: {e}"))?;
        let _ = app.emit("panel://library-updated", ());
        return Ok(None);
    }

    if normalized.is_file() {
        let db = Arc::clone(&state.db);
        let pdfium_dirs = state.cache.pdfium_dirs().to_vec();
        let (comic, _) = tauri::async_runtime::spawn_blocking(move || {
            scanner::scan_single_file(&db, None, &normalized, &pdfium_dirs)
        })
        .await
        .map_err(|e| format!("open failed: {e}"))??;
        let _ = app.emit("panel://library-updated", ());
        return Ok(Some(comic));
    }

    Err("Dropped or opened path does not exist.".to_string())
}

#[tauri::command]
pub fn list_comics(
    query: Option<LibraryQuery>,
    state: State<'_, AppState>,
) -> Result<Vec<ComicRecord>, String> {
    state
        .db
        .list_comics(&query.unwrap_or_default())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_comic(comic_id: i64, state: State<'_, AppState>) -> Result<Option<ComicRecord>, String> {
    state.db.get_comic(comic_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn remove_comic_entry(
    comic_id: i64,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .db
        .remove_comic_entry(comic_id)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("panel://library-updated", ());
    Ok(())
}

#[tauri::command]
pub fn find_duplicates(state: State<'_, AppState>) -> Result<Vec<DuplicateGroup>, String> {
    state.db.find_duplicate_groups().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_ambiguous_relinks(
    state: State<'_, AppState>,
) -> Result<Vec<crate::db::AmbiguousRelinkGroup>, String> {
    state.db.list_ambiguous_relinks().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn resolve_relink(
    missing_comic_id: i64,
    new_comic_id: i64,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ComicRecord, String> {
    let updated = state
        .db
        .resolve_relink(missing_comic_id, new_comic_id)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("panel://library-updated", ());
    Ok(updated)
}

/// Queues progressive background thumbnail generation for the requested comic IDs.
/// Emits `panel://thumbnail-ready` as each thumbnail finishes without blocking the UI.
#[tauri::command]
pub fn queue_thumbnails(
    comic_ids: Vec<i64>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    for comic_id in comic_ids {
        {
            let mut inflight = state.inflight_thumbs.lock();
            if inflight.contains(&comic_id) {
                continue;
            }
            inflight.insert(comic_id);
        }

        let db = Arc::clone(&state.db);
        let cache = Arc::clone(&state.cache);
        let inflight = Arc::clone(&state.inflight_thumbs);
        let app_clone = app.clone();

        rayon::spawn(move || {
            if let Ok(Some(comic)) = db.get_comic(comic_id) {
                if !comic.is_missing
                    && comic.error_message.is_none()
                    && comic.format != "epub"
                    && comic.format != "txt"
                {
                    let already_cached = cache.has_cached_thumbnail(&comic);
                    if let Ok((_bytes, accent)) = cache.get_or_generate_cover(&comic) {
                        if let Some(ref hex) = accent {
                            if comic.cover_accent.as_deref() != Some(hex.as_str()) {
                                let _ = db.update_comic_accent(comic_id, hex);
                            }
                        }
                        if !already_cached || accent != comic.cover_accent {
                            let _ = app_clone.emit(
                                "panel://thumbnail-ready",
                                ThumbnailReadyPayload {
                                    comic_id,
                                    cover_accent: accent,
                                },
                            );
                        }
                    }
                }
            }
            inflight.lock().remove(&comic_id);
        });
    }
    Ok(())
}

#[tauri::command]
pub async fn get_page_metadata(
    comic_id: i64,
    page_index: usize,
    target_width: Option<u32>,
    state: State<'_, AppState>,
) -> Result<PageMetadataDto, String> {
    let comic = state
        .db
        .get_comic(comic_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Comic not found.".to_string())?;

    if comic.format == "epub" || comic.format == "txt" {
        return Ok(PageMetadataDto {
            page_index,
            width: None,
            height: None,
            is_spread: false,
            is_text: true,
        });
    }

    let cache = Arc::clone(&state.cache);
    let comic_clone = comic.clone();
    let decoded = tauri::async_runtime::spawn_blocking(move || {
        cache.get_or_decode_image_page(&comic_clone, page_index, target_width)
    })
    .await
    .map_err(|e| format!("decode worker error: {e}"))?
    .map_err(|e| e.to_string())?;

    // Trigger lookahead preloading for the next 3 pages
    state
        .cache
        .preload_ahead(comic, page_index, 3, target_width);

    let is_spread = match (decoded.width, decoded.height) {
        (Some(w), Some(h)) if h > 0 => (f64::from(w) / f64::from(h)) > 1.25,
        _ => false,
    };

    Ok(PageMetadataDto {
        page_index,
        width: decoded.width,
        height: decoded.height,
        is_spread,
        is_text: false,
    })
}

#[tauri::command]
pub async fn get_text_chapter(
    comic_id: i64,
    chapter_index: usize,
    state: State<'_, AppState>,
) -> Result<TextChapterDto, String> {
    let comic = state
        .db
        .get_comic(comic_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Document not found.".to_string())?;

    let pdfium_dirs = state.cache.pdfium_dirs().to_vec();
    let path = PathBuf::from(&comic.path);
    let page = tauri::async_runtime::spawn_blocking(move || {
        formats::read_document_page(&path, chapter_index, None, &pdfium_dirs)
    })
    .await
    .map_err(|e| format!("reader worker error: {e}"))?
    .map_err(|e| e.to_string())?;

    match page {
        PageContent::TextChapter {
            title,
            paragraphs,
            html,
            chapter_index,
            total_chapters,
        } => Ok(TextChapterDto {
            title,
            paragraphs,
            html,
            chapter_index,
            total_chapters,
        }),
        PageContent::Image { .. } => Err("Requested document is not a text document.".to_string()),
    }
}

#[tauri::command]
pub async fn get_epub_book_info(
    comic_id: i64,
    state: State<'_, AppState>,
) -> Result<crate::formats::epub_rich::EpubBookInfo, String> {
    let comic = state
        .db
        .get_comic(comic_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Document not found.".to_string())?;
    let path = PathBuf::from(&comic.path);
    tauri::async_runtime::spawn_blocking(move || formats::epub::read_book_info(&path))
        .await
        .map_err(|e| format!("epub info worker error: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn preload_pages(
    comic_id: i64,
    current_page: usize,
    target_width: Option<u32>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if let Ok(Some(comic)) = state.db.get_comic(comic_id) {
        state
            .cache
            .preload_ahead(comic, current_page, 3, target_width);
    }
    Ok(())
}

#[tauri::command]
pub fn update_reading_progress(
    comic_id: i64,
    current_page: i64,
    page_count: Option<i64>,
    state: State<'_, AppState>,
) -> Result<ComicRecord, String> {
    state
        .db
        .update_reading_progress(comic_id, current_page, page_count)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_bookmarks(
    comic_id: i64,
    state: State<'_, AppState>,
) -> Result<Vec<BookmarkRecord>, String> {
    state.db.list_bookmarks(comic_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_bookmark(
    comic_id: i64,
    page_index: i64,
    label: Option<String>,
    state: State<'_, AppState>,
) -> Result<BookmarkRecord, String> {
    state
        .db
        .add_bookmark(comic_id, page_index, label.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn remove_bookmark(
    comic_id: i64,
    page_index: i64,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .db
        .remove_bookmark(comic_id, page_index)
        .map_err(|e| e.to_string())
}

/// Opens a native Save As dialog with explicit error reporting and logging.
/// On Windows uses `IFileSaveDialog` directly so COM/Win32 errors are never silently dropped.
#[tauri::command]
pub async fn pick_save_file(
    window: tauri::Window,
    app: AppHandle,
    title: Option<String>,
    default_name: Option<String>,
    default_dir: Option<String>,
    filters: Vec<SaveDialogFilter>,
) -> Result<Option<String>, String> {
    let resolved_dir = default_dir
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(|| app.path().picture_dir().ok().filter(|p| p.is_dir()))
        .or_else(|| app.path().download_dir().ok().filter(|p| p.is_dir()));

    #[cfg(target_os = "windows")]
    {
        let parent_hwnd = window.hwnd().ok().map(|h| h.0 as isize);
        let picked = tauri::async_runtime::spawn_blocking(move || {
            crate::platform::dialog::pick_save_file(
                parent_hwnd,
                title,
                default_name,
                resolved_dir,
                filters,
            )
        })
        .await
        .map_err(|e| format!("save dialog task failed: {e}"))??;

        match picked {
            Some(path) => {
                let s = path.to_string_lossy().into_owned();
                log::info!("Save dialog selected: {s}");
                Ok(Some(s))
            }
            None => {
                log::info!("Save dialog cancelled by user");
                Ok(None)
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        use tauri_plugin_dialog::DialogExt;
        let mut builder = app.dialog().file().set_parent(&window);
        if let Some(t) = title {
            builder = builder.set_title(t);
        }
        if let Some(dir) = resolved_dir {
            builder = builder.set_directory(dir);
        }
        if let Some(name) = default_name {
            builder =
                builder.set_file_name(crate::platform::dialog::sanitize_default_filename(&name));
        }
        for filter in filters {
            let exts: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
            builder = builder.add_filter(filter.name, &exts);
        }
        let path = tauri::async_runtime::spawn_blocking(move || builder.blocking_save_file())
            .await
            .map_err(|e| format!("save dialog task failed: {e}"))?;
        Ok(path
            .and_then(|fp| fp.into_path().ok())
            .map(|p| normalize_fs_path(&p).to_string_lossy().into_owned()))
    }
}

fn save_image_bytes_to_path(bytes: &[u8], mime_type: &str, dest_path: &str) -> Result<(), String> {
    if dest_path.trim().is_empty() {
        return Err("Destination path cannot be empty.".to_string());
    }
    let dest = normalize_fs_path(Path::new(dest_path));
    if let Some(parent) = dest.parent().filter(|p| !p.as_os_str().is_empty()) {
        std::fs::create_dir_all(parent).map_err(|e| format!("failed to create directory: {e}"))?;
    }

    let ext = dest
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| "png".to_string());

    let target_format = match ext.as_str() {
        "jpg" | "jpeg" => ImageFormat::Jpeg,
        _ => ImageFormat::Png,
    };

    // Fast path: if raw bytes already match requested format, write directly
    let already_matches = (target_format == ImageFormat::Png && mime_type == "image/png")
        || (target_format == ImageFormat::Jpeg && mime_type == "image/jpeg");

    if already_matches {
        std::fs::write(&dest, bytes).map_err(|e| format!("failed to write image: {e}"))?;
    } else {
        let img = formats::security::decode_image_safely(bytes).map_err(|e| e.to_string())?;
        match target_format {
            ImageFormat::Jpeg => img
                .to_rgb8()
                .save_with_format(&dest, ImageFormat::Jpeg)
                .map_err(|e| format!("failed to encode JPEG: {e}"))?,
            _ => img
                .save_with_format(&dest, ImageFormat::Png)
                .map_err(|e| format!("failed to encode PNG: {e}"))?,
        }
    }
    Ok(())
}

/// Saves the current comic/PDF page as PNG or JPEG to the user-chosen destination path.
#[tauri::command]
pub async fn save_page_as_image(
    comic_id: i64,
    page_index: usize,
    dest_path: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let comic = state
        .db
        .get_comic(comic_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Comic not found.".to_string())?;

    let cache = Arc::clone(&state.cache);
    let dest_for_log = dest_path.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        let page = cache
            .get_or_decode_image_page(&comic, page_index, Some(2400))
            .map_err(|e| e.to_string())?;
        save_image_bytes_to_path(page.bytes.as_slice(), &page.mime_type, &dest_path)
    })
    .await
    .map_err(|e| format!("save worker failed: {e}"))?;

    match &result {
        Ok(()) => log::info!("Saved comic {comic_id} page {page_index} to {dest_for_log}"),
        Err(err) => {
            log::error!(
                "Failed to save comic {comic_id} page {page_index} to {dest_for_log}: {err}"
            )
        }
    }
    result
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.db.get_settings().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_settings(settings: AppSettings, state: State<'_, AppState>) -> Result<(), String> {
    state.db.save_settings(&settings).map_err(|e| e.to_string())
}

// ── Phase 2: Tags, Collections, Reading Arcs, Panel Guides & Page Ticks ──────

#[tauri::command]
pub fn list_tags(state: State<'_, AppState>) -> Result<Vec<TagRecord>, String> {
    state.db.list_tags().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_comic_tags(comic_id: i64, state: State<'_, AppState>) -> Result<Vec<TagRecord>, String> {
    state.db.get_comic_tags(comic_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn add_tag_to_comic(
    comic_id: i64,
    tag_name: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<TagRecord, String> {
    if tag_name.trim().is_empty() {
        return Err("Tag name cannot be empty.".to_string());
    }
    let tag = state
        .db
        .add_tag_to_comic(comic_id, &tag_name)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("panel://library-updated", ());
    Ok(tag)
}

#[tauri::command]
pub fn remove_tag_from_comic(
    comic_id: i64,
    tag_id: i64,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .db
        .remove_tag_from_comic(comic_id, tag_id)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("panel://library-updated", ());
    Ok(())
}

#[tauri::command]
pub fn delete_tag(tag_id: i64, app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.db.delete_tag(tag_id).map_err(|e| e.to_string())?;
    let _ = app.emit("panel://library-updated", ());
    Ok(())
}

#[tauri::command]
pub fn list_collections(state: State<'_, AppState>) -> Result<Vec<CollectionRecord>, String> {
    state.db.list_collections().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_collection(
    name: String,
    description: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CollectionRecord, String> {
    if name.trim().is_empty() {
        return Err("Collection name cannot be empty.".to_string());
    }
    let col = state
        .db
        .create_collection(&name, description.as_deref())
        .map_err(|e| e.to_string())?;
    let _ = app.emit("panel://library-updated", ());
    Ok(col)
}

#[tauri::command]
pub fn delete_collection(
    collection_id: i64,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .db
        .delete_collection(collection_id)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("panel://library-updated", ());
    Ok(())
}

#[tauri::command]
pub fn add_comic_to_collection(
    collection_id: i64,
    comic_id: i64,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .db
        .add_comic_to_collection(collection_id, comic_id)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("panel://library-updated", ());
    Ok(())
}

#[tauri::command]
pub fn remove_comic_from_collection(
    collection_id: i64,
    comic_id: i64,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .db
        .remove_comic_from_collection(collection_id, comic_id)
        .map_err(|e| e.to_string())?;
    let _ = app.emit("panel://library-updated", ());
    Ok(())
}

#[tauri::command]
pub fn get_comic_collection_ids(
    comic_id: i64,
    state: State<'_, AppState>,
) -> Result<Vec<i64>, String> {
    state
        .db
        .get_comic_collection_ids(comic_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_arcs(state: State<'_, AppState>) -> Result<Vec<ReadingArcRecord>, String> {
    state.db.list_arcs().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_arc(
    name: String,
    description: Option<String>,
    state: State<'_, AppState>,
) -> Result<ReadingArcRecord, String> {
    if name.trim().is_empty() {
        return Err("Arc name cannot be empty.".to_string());
    }
    state
        .db
        .create_arc(&name, description.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_arc(arc_id: i64, state: State<'_, AppState>) -> Result<(), String> {
    state.db.delete_arc(arc_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_arc_comics(
    arc_id: i64,
    comic_ids: Vec<i64>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .db
        .set_arc_comics(arc_id, &comic_ids)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_page_panels(
    comic_id: i64,
    page_index: i64,
    state: State<'_, AppState>,
) -> Result<Vec<PanelRectRecord>, String> {
    state
        .db
        .get_page_panels(comic_id, page_index)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_page_panels(
    comic_id: i64,
    page_index: i64,
    panels: Vec<PanelRectInput>,
    state: State<'_, AppState>,
) -> Result<Vec<PanelRectRecord>, String> {
    state
        .db
        .save_page_panels(comic_id, page_index, &panels)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_page_ticks(
    comic_id: i64,
    state: State<'_, AppState>,
) -> Result<Vec<PageTickRecord>, String> {
    state
        .db
        .list_page_ticks(comic_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn upsert_page_tick(
    comic_id: i64,
    page_index: i64,
    title: String,
    kind: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .db
        .upsert_page_tick(comic_id, page_index, &title, &kind)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_page_tick(
    comic_id: i64,
    page_index: i64,
    kind: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .db
        .delete_page_tick(comic_id, page_index, &kind)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_comic_text(
    comic_id: i64,
    query: String,
    state: State<'_, AppState>,
) -> Result<Vec<TextSearchHit>, String> {
    state
        .db
        .search_comic_text(comic_id, &query)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn start_text_index_job(
    comic_id: i64,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<OcrJobStatus, String> {
    let comic = state
        .db
        .get_comic(comic_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Comic not found.".to_string())?;
    Ok(state
        .ocr_jobs
        .start_or_resume(app, Arc::clone(&state.db), Arc::clone(&state.cache), comic))
}

#[tauri::command]
pub fn pause_text_index_job(
    comic_id: i64,
    state: State<'_, AppState>,
) -> Result<OcrJobStatus, String> {
    let comic = state
        .db
        .get_comic(comic_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Comic not found.".to_string())?;
    Ok(state.ocr_jobs.pause(comic_id, &state.db, &comic))
}

#[tauri::command]
pub fn get_text_index_status(
    comic_id: i64,
    state: State<'_, AppState>,
) -> Result<OcrJobStatus, String> {
    let comic = state
        .db
        .get_comic(comic_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Comic not found.".to_string())?;
    Ok(state.ocr_jobs.get_status(&state.db, &comic))
}

#[tauri::command]
pub fn set_comic_spread_offset(
    comic_id: i64,
    offset: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .db
        .set_comic_spread_offset(comic_id, offset)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_comic_cover_page(
    comic_id: i64,
    page_index: Option<i64>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ComicRecord, String> {
    let comic = state
        .db
        .get_comic(comic_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Comic not found.".to_string())?;
    if comic.format == "epub" || comic.format == "txt" {
        return Err("Custom cover pages are only supported for image comics and PDFs.".to_string());
    }
    if comic.is_missing || comic.error_message.is_some() {
        return Err("Cannot change the cover page for a missing or unreadable file.".to_string());
    }
    let normalized = match page_index {
        None | Some(0) => None,
        Some(idx) if idx < 0 => return Err("Page index must be non-negative.".to_string()),
        Some(idx) if comic.page_count > 0 && idx >= comic.page_count => {
            return Err(format!(
                "Page {} is out of range (book has {} pages).",
                idx + 1,
                comic.page_count
            ));
        }
        Some(idx) => Some(idx),
    };

    let mut pending = comic.clone();
    pending.cover_page_index = normalized;

    let cache = Arc::clone(&state.cache);
    let (_bytes, accent) =
        tauri::async_runtime::spawn_blocking(move || cache.regenerate_cover(&pending))
            .await
            .map_err(|e| format!("Failed to generate cover thumbnail: {e}"))?
            .map_err(|e| e.to_string())?;

    let mut updated = state
        .db
        .set_comic_cover_page(comic_id, normalized)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Comic not found.".to_string())?;

    if let Some(ref hex) = accent {
        let _ = state.db.update_comic_accent(comic_id, hex);
        updated.cover_accent = Some(hex.clone());
    }

    let _ = app.emit(
        "panel://thumbnail-ready",
        ThumbnailReadyPayload {
            comic_id,
            cover_accent: accent,
        },
    );
    Ok(updated)
}

#[tauri::command]
pub fn get_page_crop_margins(
    comic_id: i64,
    page_index: usize,
    state: State<'_, AppState>,
) -> Result<crate::db::CropMarginsDto, String> {
    let comic = state
        .db
        .get_comic(comic_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Comic not found.".to_string())?;
    if comic.format == "epub" || comic.format == "txt" {
        return Ok(crate::db::CropMarginsDto {
            top: 0.0,
            right: 0.0,
            bottom: 0.0,
            left: 0.0,
        });
    }
    let page = state
        .cache
        .get_or_decode_image_page(&comic, page_index, Some(800))
        .map_err(|e| e.to_string())?;
    Ok(crate::formats::panel_detect::detect_crop_margins(
        &page.bytes,
    ))
}

#[tauri::command]
pub fn auto_detect_page_panels(
    comic_id: i64,
    page_index: usize,
    direction: String,
    state: State<'_, AppState>,
) -> Result<Vec<PanelRectRecord>, String> {
    let comic = state
        .db
        .get_comic(comic_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Comic not found.".to_string())?;
    let page = state
        .cache
        .get_or_decode_image_page(&comic, page_index, Some(800))
        .map_err(|e| e.to_string())?;
    let detected = crate::formats::panel_detect::detect_panels(&page.bytes, &direction);
    state
        .db
        .save_page_panels(comic_id, page_index as i64, &detected)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn apply_series_metadata(
    series_name: String,
    writer: Option<String>,
    penciller: Option<String>,
    summary: Option<String>,
    year: Option<i32>,
    state: State<'_, AppState>,
) -> Result<usize, String> {
    state
        .db
        .apply_series_metadata(
            &series_name,
            writer.as_deref(),
            penciller.as_deref(),
            summary.as_deref(),
            year,
        )
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_epub_highlights(
    comic_id: i64,
    state: State<'_, AppState>,
) -> Result<Vec<crate::db::EpubHighlightRecord>, String> {
    state
        .db
        .list_epub_highlights(comic_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn upsert_epub_highlight(
    highlight: crate::db::EpubHighlightRecord,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .db
        .upsert_epub_highlight(&highlight)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_epub_highlight(id: String, state: State<'_, AppState>) -> Result<(), String> {
    state
        .db
        .delete_epub_highlight(&id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn list_epub_presets(
    state: State<'_, AppState>,
) -> Result<Vec<crate::db::EpubPresetRecord>, String> {
    state.db.list_epub_presets().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn upsert_epub_preset(
    id: String,
    name: String,
    settings_json: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if name.trim().is_empty() {
        return Err("Preset name cannot be empty.".to_string());
    }
    state
        .db
        .upsert_epub_preset(&id, &name, &settings_json)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_epub_preset(id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.db.delete_epub_preset(&id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_reader_pref(key: String, state: State<'_, AppState>) -> Result<Option<String>, String> {
    state.db.get_reader_pref(&key).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_reader_pref(
    key: String,
    value_json: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .db
        .set_reader_pref(&key, &value_json)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_text_file(dest_path: String, content: String) -> Result<(), String> {
    if dest_path.trim().is_empty() {
        return Err("Destination path cannot be empty.".to_string());
    }
    let dest = normalize_fs_path(Path::new(&dest_path));
    if let Some(parent) = dest.parent().filter(|p| !p.as_os_str().is_empty()) {
        std::fs::create_dir_all(parent).map_err(|e| {
            log::error!("Failed to create parent dir {}: {e}", parent.display());
            e.to_string()
        })?;
    }
    std::fs::write(&dest, content.as_bytes()).map_err(|e| {
        log::error!("Failed to write text file {}: {e}", dest.display());
        e.to_string()
    })
}

#[tauri::command]
pub fn export_library_backup(state: State<'_, AppState>) -> Result<String, String> {
    state.db.export_backup_json().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn import_library_backup(json: String, state: State<'_, AppState>) -> Result<usize, String> {
    if json.len() > 20 * 1024 * 1024 {
        return Err("Backup file exceeds maximum size (20 MiB).".to_string());
    }
    state
        .db
        .import_backup_json(&json)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_reading_stats(
    state: State<'_, AppState>,
) -> Result<crate::db::ReadingStatsRecord, String> {
    state.db.get_reading_stats().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_series_display_preset(
    series_key: String,
    state: State<'_, AppState>,
) -> Result<Option<crate::db::SeriesDisplayPresetRecord>, String> {
    let trimmed = series_key.trim().to_lowercase();
    if trimmed.is_empty() {
        return Ok(None);
    }
    state
        .db
        .get_series_display_preset(&trimmed)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_series_display_preset(
    series_key: String,
    cleanup_preset: String,
    cleanup_intensity: f64,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let key = series_key.trim().to_lowercase();
    if key.is_empty() {
        return Err("Series key cannot be empty.".to_string());
    }
    let preset = cleanup_preset.trim().to_ascii_lowercase();
    if !matches!(preset.as_str(), "off" | "yellowed" | "faded" | "balanced") {
        return Err(format!("Unknown scan cleanup preset: {cleanup_preset}"));
    }
    if !cleanup_intensity.is_finite() {
        return Err("Cleanup intensity must be a finite number.".to_string());
    }
    state
        .db
        .set_series_display_preset(&key, &preset, cleanup_intensity.clamp(0.0, 1.0))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn preview_cbl_import(
    path: String,
    state: State<'_, AppState>,
) -> Result<crate::metadata::reading_list::CblImportPreviewDto, String> {
    let normalized = normalize_fs_path(Path::new(&path));
    let parsed = crate::metadata::reading_list::parse_cbl_file(&normalized)?;
    let comics = state
        .db
        .list_comics(&LibraryQuery::default())
        .map_err(|e| e.to_string())?;
    Ok(crate::metadata::reading_list::match_reading_list(
        &parsed, &comics,
    ))
}

#[tauri::command]
pub fn commit_cbl_import(
    name: String,
    comic_ids: Vec<i64>,
    state: State<'_, AppState>,
) -> Result<ReadingArcRecord, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Arc name cannot be empty.".to_string());
    }
    let mut seen = HashSet::new();
    let ordered_unique: Vec<i64> = comic_ids
        .into_iter()
        .filter(|id| seen.insert(*id))
        .collect();
    if ordered_unique.is_empty() {
        return Err("No matched comics selected to import.".to_string());
    }
    let arc = state
        .db
        .create_arc(trimmed, Some("Imported from .cbl reading list"))
        .map_err(|e| e.to_string())?;
    state
        .db
        .set_arc_comics(arc.id, &ordered_unique)
        .map_err(|e| e.to_string())?;
    let arcs = state.db.list_arcs().map_err(|e| e.to_string())?;
    arcs.into_iter()
        .find(|a| a.id == arc.id)
        .ok_or_else(|| "Imported arc not found.".to_string())
}

#[cfg(test)]
mod tests {
    use super::{save_image_bytes_to_path, save_text_file, validate_external_url};
    use image::{ImageFormat, Rgba, RgbaImage};
    use std::io::Cursor;

    fn sample_rgba_png() -> Vec<u8> {
        let img = RgbaImage::from_pixel(16, 16, Rgba([220, 40, 60, 128]));
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, ImageFormat::Png)
            .expect("encode png");
        out.into_inner()
    }

    fn sample_rgb_jpeg() -> Vec<u8> {
        let img = RgbaImage::from_pixel(16, 16, Rgba([40, 120, 220, 255]));
        let mut out = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img)
            .to_rgb8()
            .write_to(&mut out, ImageFormat::Jpeg)
            .expect("encode jpeg");
        out.into_inner()
    }

    #[test]
    fn saves_and_converts_page_images() {
        let dir = std::env::temp_dir().join(format!("panel_save_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let png_bytes = sample_rgba_png();
        let jpg_bytes = sample_rgb_jpeg();

        let p_png = dir.join("nested").join("out.png");
        save_image_bytes_to_path(&png_bytes, "image/png", &p_png.to_string_lossy())
            .expect("png->png");
        assert!(p_png.exists());

        let p_jpg = dir.join("out_from_rgba.jpg");
        save_image_bytes_to_path(&png_bytes, "image/png", &p_jpg.to_string_lossy())
            .expect("rgba png->jpg");
        assert!(p_jpg.exists());

        let p_png_from_jpg = dir.join("out_from_jpg.png");
        save_image_bytes_to_path(&jpg_bytes, "image/jpeg", &p_png_from_jpg.to_string_lossy())
            .expect("jpg->png");
        assert!(p_png_from_jpg.exists());

        let p_no_ext = dir.join("no_ext");
        save_image_bytes_to_path(&jpg_bytes, "image/jpeg", &p_no_ext.to_string_lossy())
            .expect("missing ext defaults to png");
        assert!(p_no_ext.exists());

        assert!(save_image_bytes_to_path(&png_bytes, "image/png", "   ").is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_page_bytes_unaffected_by_series_scan_cleanup_preset() {
        let dir = std::env::temp_dir().join(format!("panel_cleanup_save_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let db = crate::db::LibraryDb::open_in_memory().expect("db");
        db.set_series_display_preset("old newsprint", "yellowed", 0.9)
            .expect("save preset");
        let saved_preset = db
            .get_series_display_preset("old newsprint")
            .expect("get preset")
            .expect("preset exists");
        assert_eq!(saved_preset.cleanup_preset, "yellowed");
        assert!((saved_preset.cleanup_intensity - 0.9).abs() < 1e-6);

        let original_png = sample_rgba_png();
        let out_path = dir.join("original.png");
        save_image_bytes_to_path(&original_png, "image/png", &out_path.to_string_lossy())
            .expect("save original");
        let written = std::fs::read(&out_path).expect("read back");
        assert_eq!(written, original_png);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_text_file_handles_empty_parent_and_nested_dir() {
        let dir = std::env::temp_dir().join(format!("panel_savetxt_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let nested = dir.join("sub").join("notes.md");
        save_text_file(nested.to_string_lossy().into_owned(), "# Notes".into())
            .expect("nested save_text_file");
        assert_eq!(std::fs::read_to_string(&nested).expect("read"), "# Notes");
        assert!(save_text_file("   ".into(), "x".into()).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn validates_safe_https_urls() {
        assert!(validate_external_url("https://example.com").is_ok());
        assert!(validate_external_url("https://example.com/?a=1&b=2#frag").is_ok());
        assert!(validate_external_url("https://comicvine.gamespot.com/api/").is_ok());
    }

    #[test]
    fn rejects_unsafe_external_urls() {
        for bad in [
            "http://example.com",
            "javascript:alert(1)",
            "file:///C:/Windows/win.ini",
            "data:text/html,<script>alert(1)</script>",
            "https://example.com/a b",
            "https://example.com/\r\nwhoami",
            "https://user:pass@example.com/",
            "https://",
            "",
        ] {
            assert!(
                validate_external_url(bad).is_err(),
                "expected URL to be rejected: {bad}"
            );
        }
    }
}
