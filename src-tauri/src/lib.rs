pub mod db;
pub mod formats;
pub mod logging;
pub mod metadata;
pub mod platform;

use parking_lot::Mutex;
use std::path::PathBuf;
use tauri::{Emitter, Manager};

/// Holds any file path passed via OS file association / "Open with" before the UI mounts.
pub struct LaunchQueue(pub Mutex<Vec<String>>);

#[tauri::command]
fn get_app_info() -> serde_json::Value {
    serde_json::json!({
        "name": "Panel",
        "version": env!("CARGO_PKG_VERSION"),
    })
}

#[tauri::command]
fn get_recent_logs(app: tauri::AppHandle) -> Result<String, String> {
    let log_path = logging::log_file_path(&app).map_err(|e| e.to_string())?;
    logging::read_recent_logs(&log_path, 64 * 1024).map_err(|e| e.to_string())
}

#[tauri::command]
fn take_launch_files(state: tauri::State<'_, LaunchQueue>) -> Vec<String> {
    let mut queue = state.0.lock();
    std::mem::take(&mut *queue)
}

fn extract_openable_args<I, S>(args: I) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .skip(1)
        .map(|s| s.as_ref().to_string())
        .filter(|arg| !arg.starts_with('-') && PathBuf::from(arg).exists())
        .collect()
}

pub fn run() {
    let initial_files = extract_openable_args(std::env::args());

    tauri::Builder::default()
        .manage(LaunchQueue(Mutex::new(initial_files)))
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            let paths = extract_openable_args(argv);
            if !paths.is_empty() {
                if let Some(queue) = app.try_state::<LaunchQueue>() {
                    queue.0.lock().extend(paths.clone());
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
        .setup(|app| {
            if let Ok(log_path) = logging::log_file_path(app.handle()) {
                let _ = logging::init_file_logger(log_path);
            }
            platform::configure_main_window(app.handle());
            log::info!("Panel {} started", env!("CARGO_PKG_VERSION"));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            get_recent_logs,
            take_launch_files,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Panel application");
}

#[cfg(test)]
mod tests {
    use super::extract_openable_args;

    #[test]
    fn skips_executable_and_flags() {
        let args = vec!["panel.exe", "--minimized", "-v", "nonexistent_file.cbz"];
        let found = extract_openable_args(args);
        assert!(found.is_empty());
    }
}
