use crate::db::LibraryDb;
use crate::formats::{self, ComicFormat};
use crate::library::scanner;
use crate::platform::normalize_fs_path;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

pub struct LibraryWatcher {
    watcher: Mutex<Option<RecommendedWatcher>>,
    watched_folders: Mutex<HashMap<i64, PathBuf>>,
}

impl LibraryWatcher {
    pub fn start(
        app: AppHandle,
        db: Arc<LibraryDb>,
        pdfium_dirs: Vec<PathBuf>,
    ) -> Result<Arc<Self>, String> {
        let (tx, rx) = mpsc::channel::<PathBuf>();

        let raw_watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                match event.kind {
                    EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_) => {
                        for path in event.paths {
                            if ComicFormat::from_path(&path).is_some() {
                                let _ = tx.send(path);
                            }
                        }
                    }
                    _ => {}
                }
            }
        })
        .map_err(|e| format!("failed to initialize file watcher: {e}"))?;

        let instance = Arc::new(Self {
            watcher: Mutex::new(Some(raw_watcher)),
            watched_folders: Mutex::new(HashMap::new()),
        });

        let weak = Arc::downgrade(&instance);
        std::thread::Builder::new()
            .name("panel-fs-watcher".to_string())
            .spawn(move || {
                let mut pending: HashMap<PathBuf, Instant> = HashMap::new();
                loop {
                    match rx.recv_timeout(Duration::from_millis(350)) {
                        Ok(path) => {
                            pending.insert(path, Instant::now());
                        }
                        Err(mpsc::RecvTimeoutError::Timeout) => {}
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    }

                    let now = Instant::now();
                    let ready: Vec<PathBuf> = pending
                        .iter()
                        .filter(|(_, ts)| now.duration_since(**ts) >= Duration::from_millis(600))
                        .map(|(p, _)| p.clone())
                        .collect();

                    if ready.is_empty() {
                        continue;
                    }

                    let Some(inst) = weak.upgrade() else {
                        break;
                    };
                    let folders_snapshot: Vec<(i64, PathBuf)> = inst
                        .watched_folders
                        .lock()
                        .iter()
                        .map(|(id, p)| (*id, p.clone()))
                        .collect();

                    let mut changed = false;
                    // Process removals BEFORE additions so live renames/moves inside watched
                    // folders mark the old path missing first and relink by content_hash.
                    let (mut missing_paths, mut existing_paths) = (Vec::new(), Vec::new());
                    for path in ready {
                        pending.remove(&path);
                        let normalized = normalize_fs_path(&path);
                        if normalized.exists() {
                            existing_paths.push(normalized);
                        } else {
                            missing_paths.push(normalized);
                        }
                    }

                    if !missing_paths.is_empty() || !existing_paths.is_empty() {
                        let _scan_guard = scanner::scan_lock().lock();
                        // Invalidate archive handle/index caches whenever a file changes or disappears
                        formats::clear_archive_caches();

                        for normalized in missing_paths {
                            let path_str = normalized.to_string_lossy().into_owned();
                            if db.mark_comic_missing_by_path(&path_str).is_ok() {
                                changed = true;
                            }
                        }

                        for normalized in existing_paths {
                            // Prefer the longest (most specific) matching watched folder for nested/overlapping roots
                            let folder_id = folders_snapshot
                                .iter()
                                .filter(|(_, root)| normalized.starts_with(root))
                                .max_by_key(|(_, root)| root.as_os_str().len())
                                .map(|(id, _)| *id);
                            if scanner::scan_single_file(&db, folder_id, &normalized, &pdfium_dirs)
                                .is_ok()
                            {
                                changed = true;
                            }
                        }
                    }

                    if changed {
                        let _ = app.emit("panel://library-updated", ());
                    }
                }
            })
            .map_err(|e| format!("failed to spawn watcher thread: {e}"))?;

        Ok(instance)
    }

    pub fn watch_folder(&self, folder_id: i64, path: PathBuf) {
        if !path.exists() {
            return;
        }
        let mut guard = self.watcher.lock();
        if let Some(ref mut w) = *guard {
            if let Err(err) = w.watch(&path, RecursiveMode::Recursive) {
                log::warn!("Could not watch folder {}: {err}", path.display());
            } else {
                self.watched_folders.lock().insert(folder_id, path);
            }
        }
    }

    pub fn unwatch_folder(&self, folder_id: i64) {
        if let Some(path) = self.watched_folders.lock().remove(&folder_id) {
            let mut guard = self.watcher.lock();
            if let Some(ref mut w) = *guard {
                let _ = w.unwatch(&path);
            }
        }
    }
}
