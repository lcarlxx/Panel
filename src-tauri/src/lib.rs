pub mod commands;
pub mod db;
pub mod formats;
pub mod library;
pub mod logging;
pub mod metadata;
pub mod platform;

use commands::AppState;
use db::LibraryDb;
use library::cache::MediaCache;
use library::ocr_jobs::OcrJobManager;
use library::watcher::LibraryWatcher;
use parking_lot::Mutex;
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::http::{header, Response, StatusCode};
use tauri::{Emitter, Manager};

fn decode_cli_path_arg(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim().trim_matches('"');
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return None;
    }
    if let Ok(url) = reqwest::Url::parse(trimmed) {
        if url.scheme() == "file" {
            if let Ok(p) = url.to_file_path() {
                return Some(platform::normalize_fs_path(&p));
            }
        }
    }
    Some(platform::normalize_fs_path(std::path::Path::new(trimmed)))
}

fn extract_openable_args<I, S>(args: I) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .skip(1)
        .filter_map(|s| decode_cli_path_arg(s.as_ref()))
        .filter(|path| {
            path.exists() && (path.is_dir() || formats::ComicFormat::from_path(path).is_some())
        })
        .map(|path| path.to_string_lossy().into_owned())
        .collect()
}

fn parse_query_width(query: Option<&str>) -> Option<u32> {
    let q = query?;
    for pair in q.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == "w" {
                if let Ok(parsed) = v.parse::<u32>() {
                    return Some(parsed);
                }
            }
        }
    }
    None
}

fn resolve_panel_cors_origin() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "http://tauri.localhost"
    }
    #[cfg(not(target_os = "windows"))]
    {
        "tauri://localhost"
    }
}

fn build_error_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(
            header::ACCESS_CONTROL_ALLOW_ORIGIN,
            resolve_panel_cors_origin(),
        )
        .body(msg.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn build_binary_response(
    bytes: Vec<u8>,
    mime: &str,
    width: Option<u32>,
    height: Option<u32>,
) -> Response<Vec<u8>> {
    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CACHE_CONTROL, "public, max-age=3600")
        .header(
            header::ACCESS_CONTROL_ALLOW_ORIGIN,
            resolve_panel_cors_origin(),
        )
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "X-Page-Width, X-Page-Height",
        );

    if let Some(w) = width {
        builder = builder.header("X-Page-Width", w.to_string());
    }
    if let Some(h) = height {
        builder = builder.header("X-Page-Height", h.to_string());
    }
    builder
        .body(bytes)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn show_startup_error(msg: &str) {
    eprintln!("Panel startup error: {msg}");
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use std::ptr;

        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(
                hwnd: *mut std::ffi::c_void,
                text: *const u16,
                caption: *const u16,
                utype: u32,
            ) -> i32;
        }

        const MB_ICONERROR: u32 = 0x10;
        let text: Vec<u16> = OsStr::new(msg).encode_wide().chain(Some(0)).collect();
        let caption: Vec<u16> = OsStr::new("Panel — Startup Error")
            .encode_wide()
            .chain(Some(0))
            .collect();
        unsafe {
            MessageBoxW(
                ptr::null_mut(),
                text.as_ptr(),
                caption.as_ptr(),
                MB_ICONERROR,
            );
        }
    }
}

fn env_dir_override(var_name: &str) -> Option<PathBuf> {
    let val = std::env::var_os(var_name)?;
    if val.is_empty() {
        return None;
    }
    Some(PathBuf::from(val))
}

pub fn run() {
    let initial_files = extract_openable_args(std::env::args());

    let result = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let paths = extract_openable_args(argv);
            if !paths.is_empty() {
                if let Some(state) = app.try_state::<AppState>() {
                    state.launch_queue.lock().extend(paths.clone());
                }
                let _ = app.emit("panel://open-paths", paths);
            }
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("panel", |ctx, request, responder| {
            let app_handle = ctx.app_handle().clone();
            let uri = request.uri().clone();
            let path_str = uri.path().trim_start_matches('/').to_string();
            let query_w = parse_query_width(uri.query());

            rayon::spawn(move || {
                let Some(state) = app_handle.try_state::<AppState>() else {
                    responder.respond(build_error_response(
                        StatusCode::SERVICE_UNAVAILABLE,
                        "App state not initialized",
                    ));
                    return;
                };

                let segments: Vec<&str> = path_str.split('/').collect();
                match segments.as_slice() {
                    ["thumb", id_str] => {
                        let Ok(comic_id) = id_str.parse::<i64>() else {
                            responder.respond(build_error_response(
                                StatusCode::BAD_REQUEST,
                                "Invalid comic id",
                            ));
                            return;
                        };
                        let Ok(Some(comic)) = state.db.get_comic(comic_id) else {
                            responder.respond(build_error_response(
                                StatusCode::NOT_FOUND,
                                "Comic not found",
                            ));
                            return;
                        };
                        match state.cache.get_or_generate_cover(&comic) {
                            Ok((bytes, accent)) => {
                                if let Some(ref hex) = accent {
                                    if comic.cover_accent.as_deref() != Some(hex.as_str()) {
                                        let _ = state.db.update_comic_accent(comic_id, hex);
                                    }
                                }
                                responder.respond(build_binary_response(
                                    bytes,
                                    "image/jpeg",
                                    None,
                                    None,
                                ));
                            }
                            Err(err) => responder.respond(build_error_response(
                                StatusCode::NOT_FOUND,
                                &err.to_string(),
                            )),
                        }
                    }
                    ["page", id_str, page_str] => {
                        let (Ok(comic_id), Ok(page_index)) =
                            (id_str.parse::<i64>(), page_str.parse::<usize>())
                        else {
                            responder.respond(build_error_response(
                                StatusCode::BAD_REQUEST,
                                "Invalid page request",
                            ));
                            return;
                        };
                        let Ok(Some(comic)) = state.db.get_comic(comic_id) else {
                            responder.respond(build_error_response(
                                StatusCode::NOT_FOUND,
                                "Comic not found",
                            ));
                            return;
                        };
                        match state
                            .cache
                            .get_or_decode_image_page(&comic, page_index, query_w)
                        {
                            Ok(page) => {
                                state.cache.preload_ahead(comic, page_index, 3, query_w);
                                responder.respond(build_binary_response(
                                    (*page.bytes).clone(),
                                    &page.mime_type,
                                    page.width,
                                    page.height,
                                ));
                            }
                            Err(err) => responder.respond(build_error_response(
                                StatusCode::UNPROCESSABLE_ENTITY,
                                &err.to_string(),
                            )),
                        }
                    }
                    ["filmstrip", id_str, page_str] => {
                        let (Ok(comic_id), Ok(page_index)) =
                            (id_str.parse::<i64>(), page_str.parse::<usize>())
                        else {
                            responder.respond(build_error_response(
                                StatusCode::BAD_REQUEST,
                                "Invalid filmstrip request",
                            ));
                            return;
                        };
                        let Ok(Some(comic)) = state.db.get_comic(comic_id) else {
                            responder.respond(build_error_response(
                                StatusCode::NOT_FOUND,
                                "Comic not found",
                            ));
                            return;
                        };
                        match state
                            .cache
                            .get_or_generate_filmstrip_thumb(&comic, page_index)
                        {
                            Ok(bytes) => responder.respond(build_binary_response(
                                bytes,
                                "image/jpeg",
                                None,
                                None,
                            )),
                            Err(err) => responder.respond(build_error_response(
                                StatusCode::NOT_FOUND,
                                &err.to_string(),
                            )),
                        }
                    }
                    ["epub", id_str, rest @ ..] if !rest.is_empty() => {
                        let Ok(comic_id) = id_str.parse::<i64>() else {
                            responder.respond(build_error_response(
                                StatusCode::BAD_REQUEST,
                                "Invalid EPUB comic id",
                            ));
                            return;
                        };
                        let Ok(Some(comic)) = state.db.get_comic(comic_id) else {
                            responder.respond(build_error_response(
                                StatusCode::NOT_FOUND,
                                "Comic not found",
                            ));
                            return;
                        };
                        let resource_path = rest.join("/");
                        match formats::epub::read_resource(
                            std::path::Path::new(&comic.path),
                            &resource_path,
                        ) {
                            Ok((bytes, mime)) => {
                                responder.respond(build_binary_response(bytes, &mime, None, None))
                            }
                            Err(err) => responder.respond(build_error_response(
                                StatusCode::NOT_FOUND,
                                &err.to_string(),
                            )),
                        }
                    }
                    _ => responder.respond(build_error_response(
                        StatusCode::NOT_FOUND,
                        "Unknown panel:// route",
                    )),
                }
            });
        })
        .setup(move |app| {
            if let Ok(log_path) = logging::log_file_path(app.handle()) {
                let _ = logging::init_file_logger(log_path);
            }
            platform::configure_main_window(app.handle());

            let data_dir = match env_dir_override("PANEL_DATA_DIR") {
                Some(dir) => dir,
                None => app
                    .path()
                    .app_data_dir()
                    .map_err(|e| format!("failed to resolve app data dir: {e}"))?,
            };
            let cache_dir = match env_dir_override("PANEL_CACHE_DIR") {
                Some(dir) => dir,
                None => app
                    .path()
                    .app_cache_dir()
                    .map_err(|e| format!("failed to resolve app cache dir: {e}"))?,
            };

            let mut pdfium_dirs = Vec::new();
            if let Ok(res_dir) = app.path().resource_dir() {
                pdfium_dirs.push(res_dir.join("libs").join("x64"));
                pdfium_dirs.push(res_dir);
            }
            #[cfg(debug_assertions)]
            {
                pdfium_dirs.push(
                    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                        .join("libs")
                        .join("x64"),
                );
            }

            let db = Arc::new(
                LibraryDb::open(&data_dir.join("panel.db"))
                    .map_err(|e| format!("failed to open library db: {e}"))?,
            );
            let cache = Arc::new(
                MediaCache::new(cache_dir.join("media"), pdfium_dirs.clone())
                    .map_err(|e| format!("failed to initialize media cache: {e}"))?,
            );
            let watcher =
                LibraryWatcher::start(app.handle().clone(), Arc::clone(&db), pdfium_dirs)?;

            // Start watching all previously added folders
            if let Ok(folders) = db.list_folders() {
                for folder in folders {
                    watcher.watch_folder(folder.id, PathBuf::from(&folder.path));
                }
            }

            app.manage(AppState {
                db,
                cache,
                watcher,
                ocr_jobs: Arc::new(OcrJobManager::new()),
                launch_queue: Mutex::new(initial_files),
                inflight_thumbs: Arc::new(Mutex::new(HashSet::new())),
            });

            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_decorations(false);
            }

            log::info!("Panel {} started", env!("CARGO_PKG_VERSION"));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            commands::get_recent_logs,
            commands::take_launch_files,
            commands::list_folders,
            commands::add_folder,
            commands::remove_folder,
            commands::scan_all_folders,
            commands::rename_comic,
            commands::fetch_online_metadata,
            commands::open_external_url,
            commands::open_external_path,
            commands::list_comics,
            commands::get_comic,
            commands::remove_comic_entry,
            commands::find_duplicates,
            commands::list_ambiguous_relinks,
            commands::resolve_relink,
            commands::queue_thumbnails,
            commands::get_page_metadata,
            commands::get_text_chapter,
            commands::get_epub_book_info,
            commands::preload_pages,
            commands::update_reading_progress,
            commands::list_bookmarks,
            commands::add_bookmark,
            commands::remove_bookmark,
            commands::pick_save_file,
            commands::save_page_as_image,
            commands::get_settings,
            commands::save_settings,
            commands::list_tags,
            commands::get_comic_tags,
            commands::add_tag_to_comic,
            commands::remove_tag_from_comic,
            commands::delete_tag,
            commands::list_collections,
            commands::create_collection,
            commands::delete_collection,
            commands::add_comic_to_collection,
            commands::remove_comic_from_collection,
            commands::get_comic_collection_ids,
            commands::list_arcs,
            commands::create_arc,
            commands::delete_arc,
            commands::set_arc_comics,
            commands::get_page_panels,
            commands::save_page_panels,
            commands::list_page_ticks,
            commands::upsert_page_tick,
            commands::delete_page_tick,
            commands::search_comic_text,
            commands::start_text_index_job,
            commands::pause_text_index_job,
            commands::get_text_index_status,
            commands::set_comic_spread_offset,
            commands::set_comic_cover_page,
            commands::get_page_crop_margins,
            commands::auto_detect_page_panels,
            commands::apply_series_metadata,
            commands::list_epub_highlights,
            commands::upsert_epub_highlight,
            commands::delete_epub_highlight,
            commands::list_epub_presets,
            commands::upsert_epub_preset,
            commands::delete_epub_preset,
            commands::get_reader_pref,
            commands::set_reader_pref,
            commands::save_text_file,
            commands::export_library_backup,
            commands::import_library_backup,
            commands::get_reading_stats,
            commands::get_series_display_preset,
            commands::set_series_display_preset,
            commands::preview_cbl_import,
            commands::commit_cbl_import,
        ])
        .build(tauri::generate_context!());

    match result {
        Ok(app) => app.run(|_, _| {}),
        Err(err) => show_startup_error(&err.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::{extract_openable_args, parse_query_width};

    #[test]
    fn skips_executable_and_flags() {
        let args = vec!["panel.exe", "--minimized", "-v", "nonexistent_file.cbz"];
        let found = extract_openable_args(args);
        assert!(found.is_empty());
    }

    #[test]
    fn opens_spaces_unicode_and_ignores_zip_args() {
        let dir = std::env::temp_dir().join(format!("panel_open_test_{}", std::process::id()));
        let sub = dir.join("My Comics 日本語 Café");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&sub).expect("mkdir");

        let cbz = sub.join("Issue #1 (Spécial).cbz");
        std::fs::write(&cbz, b"stub").expect("write cbz");
        let zip_file = sub.join("archive.zip");
        std::fs::write(&zip_file, b"stub").expect("write zip");

        let quoted = format!("\"{}\"", cbz.to_string_lossy());
        let file_uri = reqwest::Url::from_file_path(&cbz)
            .expect("file url")
            .to_string();
        let args = vec![
            "panel.exe".to_string(),
            "--flag".to_string(),
            zip_file.to_string_lossy().into_owned(),
            quoted,
            file_uri,
        ];
        let found = extract_openable_args(args);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0], cbz.to_string_lossy().as_ref());
        assert_eq!(found[1], cbz.to_string_lossy().as_ref());

        // External file must be scannable with folder_id = None and retain progress
        let db = crate::db::LibraryDb::open_in_memory().expect("db");
        let rec = db
            .upsert_comic_from_scan(&crate::db::ScannedComicInput {
                folder_id: None,
                path: cbz.to_string_lossy().into_owned(),
                file_name: "Issue #1 (Spécial).cbz".into(),
                format: "cbz".into(),
                file_size: 4,
                modified_time: 10,
                content_hash: "ext_hash".into(),
                title: "Issue #1".into(),
                series: None,
                issue_number: None,
                volume: None,
                year: None,
                writer: None,
                penciller: None,
                summary: None,
                page_count: 10,
                reading_direction: "ltr".into(),
                error_message: None,
            })
            .expect("insert ext");
        assert!(rec.folder_id.is_none());
        assert!(db.list_folders().expect("folders").is_empty());
        let prog = db
            .update_reading_progress(rec.id, 6, Some(10))
            .expect("progress");
        assert_eq!(prog.current_page, 6);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_query_width_parameter() {
        assert_eq!(parse_query_width(Some("w=1800&v=2")), Some(1800));
        assert_eq!(parse_query_width(Some("v=1")), None);
        assert_eq!(parse_query_width(None), None);
    }
}
