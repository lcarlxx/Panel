//! Pausable background text extraction & offline OCR indexer cached in SQLite.
//!
//! - EPUB / TXT chapters are indexed directly (`source = "text"`).
//! - PDFs with a text layer are indexed directly (`source = "pdf_text"`), falling
//!   back to offline OCR (`source = "ocr"`) on scanned pages with empty text layers.
//! - Comic image archives (CBZ/CBR/CB7/CBT/CBA) are OCR'd page-by-page in a
//!   background worker thread, emitting live `panel://ocr-progress` updates.

use crate::db::{ComicRecord, LibraryDb};
use crate::formats::{self, PageContent};
use crate::library::cache::MediaCache;
use crate::platform::ocr;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

const MAX_RETAINED_FINISHED_JOBS: usize = 32;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrJobStatus {
    pub comic_id: i64,
    pub running: bool,
    pub paused: bool,
    pub indexed_pages: usize,
    pub total_pages: usize,
    pub last_error: Option<String>,
}

struct ActiveJob {
    generation: u64,
    pause_flag: Arc<AtomicBool>,
    status: OcrJobStatus,
}

pub struct OcrJobManager {
    jobs: Mutex<HashMap<i64, ActiveJob>>,
    next_generation: AtomicU64,
}

impl Default for OcrJobManager {
    fn default() -> Self {
        Self::new()
    }
}

impl OcrJobManager {
    pub fn new() -> Self {
        Self {
            jobs: Mutex::new(HashMap::new()),
            next_generation: AtomicU64::new(1),
        }
    }

    fn prune_finished_jobs(jobs: &mut HashMap<i64, ActiveJob>) {
        let finished: Vec<i64> = jobs
            .iter()
            .filter(|(_, job)| !job.status.running)
            .map(|(id, _)| *id)
            .collect();
        if finished.len() > MAX_RETAINED_FINISHED_JOBS {
            for id in finished
                .into_iter()
                .take(jobs.len() - MAX_RETAINED_FINISHED_JOBS)
            {
                jobs.remove(&id);
            }
        }
    }

    pub fn get_status(&self, db: &LibraryDb, comic: &ComicRecord) -> OcrJobStatus {
        if let Some(active) = self.jobs.lock().get(&comic.id) {
            return active.status.clone();
        }
        let indexed = db
            .get_indexed_page_indices_for_sig(comic.id, comic.file_size, comic.modified_time)
            .map(|s| s.len())
            .unwrap_or(0);
        OcrJobStatus {
            comic_id: comic.id,
            running: false,
            paused: false,
            indexed_pages: indexed,
            total_pages: usize::try_from(comic.page_count).unwrap_or(0),
            last_error: None,
        }
    }

    pub fn pause(&self, comic_id: i64, db: &LibraryDb, comic: &ComicRecord) -> OcrJobStatus {
        let mut jobs = self.jobs.lock();
        if let Some(active) = jobs.get_mut(&comic_id) {
            active.pause_flag.store(true, Ordering::SeqCst);
            active.status.paused = true;
            active.status.running = false;
            return active.status.clone();
        }
        drop(jobs);
        self.get_status(db, comic)
    }

    pub fn start_or_resume(
        self: &Arc<Self>,
        app: AppHandle,
        db: Arc<LibraryDb>,
        cache: Arc<MediaCache>,
        comic: ComicRecord,
    ) -> OcrJobStatus {
        let total_pages = usize::try_from(comic.page_count).unwrap_or(0);
        let already_indexed = db
            .get_indexed_page_indices_for_sig(comic.id, comic.file_size, comic.modified_time)
            .unwrap_or_default();

        {
            let mut jobs = self.jobs.lock();
            Self::prune_finished_jobs(&mut jobs);
            if let Some(existing) = jobs.get(&comic.id) {
                if existing.status.running && !existing.pause_flag.load(Ordering::SeqCst) {
                    return existing.status.clone();
                }
            }

            let generation = self.next_generation.fetch_add(1, Ordering::Relaxed);
            let pause_flag = Arc::new(AtomicBool::new(false));
            let initial_status = OcrJobStatus {
                comic_id: comic.id,
                running: already_indexed.len() < total_pages,
                paused: false,
                indexed_pages: already_indexed.len(),
                total_pages,
                last_error: None,
            };

            if already_indexed.len() >= total_pages {
                jobs.insert(
                    comic.id,
                    ActiveJob {
                        generation,
                        pause_flag,
                        status: initial_status.clone(),
                    },
                );
                return initial_status;
            }

            jobs.insert(
                comic.id,
                ActiveJob {
                    generation,
                    pause_flag: Arc::clone(&pause_flag),
                    status: initial_status.clone(),
                },
            );

            let manager = Arc::clone(self);
            let comic_id = comic.id;
            let file_size = comic.file_size;
            let modified_time = comic.modified_time;

            let spawned = std::thread::Builder::new()
                .name(format!("panel-ocr-{comic_id}"))
                .spawn(move || {
                    let mut indexed_set = already_indexed;

                    for page_idx in 0..total_pages {
                        if pause_flag.load(Ordering::SeqCst) {
                            let status = {
                                let mut map = manager.jobs.lock();
                                if let Some(job) = map.get_mut(&comic_id) {
                                    if job.generation == generation {
                                        job.status.running = false;
                                        job.status.paused = true;
                                        Some(job.status.clone())
                                    } else {
                                        None
                                    }
                                } else {
                                    None
                                }
                            };
                            if let Some(st) = status {
                                let _ = app.emit("panel://ocr-progress", st);
                            }
                            return;
                        }

                        if indexed_set.contains(&(page_idx as i64)) {
                            continue;
                        }

                        match index_single_page(&comic, page_idx, &cache) {
                            Ok((text, source)) => {
                                if let Err(err) = db.upsert_page_text_with_sig(
                                    comic_id,
                                    page_idx as i64,
                                    &text,
                                    source,
                                    Some(file_size),
                                    Some(modified_time),
                                ) {
                                    log::warn!("Failed to cache OCR text: {err}");
                                } else {
                                    indexed_set.insert(page_idx as i64);
                                }
                            }
                            Err(err) => {
                                log::warn!(
                                    "Text/OCR indexing skipped page {} of {}: {err}",
                                    page_idx,
                                    comic.path
                                );
                                let status = {
                                    let mut map = manager.jobs.lock();
                                    if let Some(job) = map.get_mut(&comic_id) {
                                        if job.generation == generation {
                                            job.status.last_error = Some(err);
                                            Some(job.status.clone())
                                        } else {
                                            None
                                        }
                                    } else {
                                        None
                                    }
                                };
                                if let Some(st) = status {
                                    let _ = app.emit("panel://ocr-progress", st);
                                }
                                continue;
                            }
                        }

                        let status = {
                            let mut map = manager.jobs.lock();
                            if let Some(job) = map.get_mut(&comic_id) {
                                if job.generation == generation {
                                    job.status.indexed_pages = indexed_set.len();
                                    Some(job.status.clone())
                                } else {
                                    None
                                }
                            } else {
                                None
                            }
                        };
                        if let Some(st) = status {
                            let _ = app.emit("panel://ocr-progress", st);
                        }
                    }

                    let final_status = {
                        let mut map = manager.jobs.lock();
                        if let Some(job) = map.get_mut(&comic_id) {
                            if job.generation == generation {
                                job.status.running = false;
                                job.status.paused = false;
                                job.status.indexed_pages = indexed_set.len();
                                Some(job.status.clone())
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    };
                    if let Some(st) = final_status {
                        let _ = app.emit("panel://ocr-progress", st);
                    }
                });

            if let Err(err) = spawned {
                let err_msg = format!("Failed to start OCR thread: {err}");
                if let Some(job) = jobs.get_mut(&comic_id) {
                    if job.generation == generation {
                        job.status.running = false;
                        job.status.last_error = Some(err_msg);
                        return job.status.clone();
                    }
                }
            }

            initial_status
        }
    }
}

pub fn index_single_page(
    comic: &ComicRecord,
    page_index: usize,
    cache: &MediaCache,
) -> Result<(String, &'static str), String> {
    let path = Path::new(&comic.path);
    if comic.format == "epub" || comic.format == "txt" {
        let content = formats::read_document_page(path, page_index, None, cache.pdfium_dirs())
            .map_err(|e| e.to_string())?;
        return match content {
            PageContent::TextChapter {
                title, paragraphs, ..
            } => Ok((format!("{title}\n{}", paragraphs.join("\n")), "text")),
            PageContent::Image { .. } => Ok((String::new(), "text")),
        };
    }

    if comic.format == "pdf" {
        if let Ok(direct_text) =
            formats::pdf::extract_page_text(path, page_index, cache.pdfium_dirs())
        {
            if !direct_text.trim().is_empty() {
                return Ok((direct_text, "pdf_text"));
            }
        }
        // Scanned PDF page with no text layer -> render and run offline OCR
        let rendered = cache
            .get_or_decode_image_page(comic, page_index, Some(1600))
            .map_err(|e| e.to_string())?;
        let img =
            formats::security::decode_image_safely(&rendered.bytes).map_err(|e| e.to_string())?;
        let text = ocr::recognize_image_text(&img)?;
        return Ok((text, "ocr"));
    }

    let decoded = cache
        .get_or_decode_image_page(comic, page_index, None)
        .map_err(|e| e.to_string())?;
    let img = formats::security::decode_image_safely(&decoded.bytes).map_err(|e| e.to_string())?;
    let text = ocr::recognize_image_text(&img)?;
    Ok((text, "ocr"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::scanner;

    #[test]
    fn indexes_txt_document_pages_directly_and_searches_cached_text() {
        let dir = std::env::temp_dir().join(format!("panel_ocr_txt_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("mkdir");

        let txt_path = dir.join("detective.txt");
        std::fs::write(
            &txt_path,
            "Chapter One: The Midnight Ink\n\nDetective Vance examined the halftone clue on page one.",
        )
        .expect("write txt");

        let db = LibraryDb::open_in_memory().expect("db");
        let cache = MediaCache::new(dir.join("cache"), vec![]).expect("cache");
        let (comic, _) = scanner::scan_single_file(&db, None, &txt_path, &[]).expect("scan");

        let (text, source) = index_single_page(&comic, 0, &cache).expect("index txt");
        assert_eq!(source, "text");
        assert!(text.contains("halftone clue"));

        db.upsert_page_text(comic.id, 0, &text, source)
            .expect("cache text");
        let hits = db.search_comic_text(comic.id, "halftone").expect("search");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].source, "text");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
