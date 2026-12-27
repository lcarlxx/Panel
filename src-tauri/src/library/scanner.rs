use crate::db::{compute_fast_content_hash, ComicRecord, LibraryDb, ScannedComicInput};
use crate::formats::{self, ComicFormat};
use crate::metadata::comic_info::parse_from_filename;
use crate::platform::normalize_fs_path;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub scanned_files: usize,
    pub added_or_updated: usize,
    pub skipped_unchanged: usize,
    pub marked_missing: usize,
    pub errors: usize,
}

fn file_size_and_mtime(path: &Path) -> Option<(i64, i64)> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() {
        return None;
    }
    let size = i64::try_from(meta.len()).unwrap_or(i64::MAX);
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| i64::try_from(d.as_secs()).unwrap_or(0))
        .unwrap_or(0);
    Some((size, mtime))
}

/// Scans a single comic/document file and upserts it into SQLite.
/// Never fails the entire scan if a single file is corrupt or password-protected;
/// instead stores the clear `error_message` on the comic record.
pub fn scan_single_file(
    db: &LibraryDb,
    folder_id: Option<i64>,
    raw_path: &Path,
    pdfium_dirs: &[PathBuf],
) -> Result<(ComicRecord, bool), String> {
    let format =
        ComicFormat::from_path(raw_path).ok_or_else(|| "Unsupported format".to_string())?;
    let normalized = normalize_fs_path(raw_path);
    let path_str = normalized.to_string_lossy().into_owned();
    let file_name = normalized
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Untitled")
        .to_string();

    let (file_size, modified_time) = file_size_and_mtime(&normalized)
        .ok_or_else(|| format!("File not accessible: {path_str}"))?;

    // Never force cloud-only placeholders (e.g. OneDrive Files On-Demand) to download.
    if crate::platform::is_cloud_placeholder(&normalized) {
        if let Ok(Some(existing)) = db.get_comic_by_path(&path_str) {
            log::info!("Skipping cloud-only placeholder (already indexed): {path_str}");
            return Ok((existing, true));
        }
        return Err("Cloud-only placeholder (not downloaded locally)".to_string());
    }

    // Fast path: unchanged file already indexed cleanly
    if let Ok(Some(existing)) = db.get_comic_by_path(&path_str) {
        if !existing.is_missing
            && existing.file_size == file_size
            && existing.modified_time == modified_time
            && existing.error_message.is_none()
            && existing.page_count > 0
        {
            return Ok((existing, true));
        }
    }

    let content_hash = compute_fast_content_hash(&normalized).unwrap_or_default();

    let (page_count, error_message) = match formats::inspect_document(&normalized, pdfium_dirs) {
        Ok(summary) => (i64::try_from(summary.page_count).unwrap_or(0), None),
        Err(err) => {
            log::warn!("Failed to inspect {}: {err}", path_str);
            (0, Some(err.to_string()))
        }
    };

    let mut merged = parse_from_filename(&file_name);
    let read_comic_info = db
        .get_settings()
        .map(|s| s.read_comic_info_xml)
        .unwrap_or(false);
    if read_comic_info
        && error_message.is_none()
        && format != ComicFormat::Epub
        && format != ComicFormat::Txt
    {
        if let Some(ci) = crate::metadata::comic_info::read_comic_info_for_file(&normalized) {
            if let Some(s) = ci.series {
                merged.series = Some(s);
            }
            if let Some(n) = ci.issue_number {
                merged.issue_number = Some(n);
            }
            if let Some(v) = ci.volume {
                merged.volume = Some(v);
            }
            if let Some(t) = ci.title {
                merged.title = t;
            }
            if let Some(y) = ci.year {
                merged.year = Some(y);
            }
            if let Some(w) = ci.writer {
                merged.writer = Some(w);
            }
            if let Some(p) = ci.penciller {
                merged.penciller = Some(p);
            }
            if let Some(s) = ci.summary {
                merged.summary = Some(s);
            }
            if let Some(d) = ci.reading_direction {
                merged.reading_direction = d;
            }
        }
    }
    if format == ComicFormat::Epub && error_message.is_none() {
        if let Ok(epub_meta) = formats::epub::extract_metadata(&normalized) {
            if let Some(title) = epub_meta.title {
                merged.title = title;
            }
            if merged.series.is_none() {
                merged.series = epub_meta.series;
            }
            if merged.year.is_none() {
                merged.year = epub_meta.year;
            }
            if merged.writer.is_none() {
                merged.writer = epub_meta.creator;
            }
            if merged.summary.is_none() {
                merged.summary = epub_meta.description;
            }
            if let Some(dir) = epub_meta.reading_direction {
                merged.reading_direction = dir;
            }
        }
    }

    let input = ScannedComicInput {
        folder_id,
        path: path_str,
        file_name,
        format: format.as_str().to_string(),
        file_size,
        modified_time,
        content_hash,
        title: merged.title,
        series: merged.series,
        issue_number: merged.issue_number,
        volume: merged.volume,
        year: merged.year,
        writer: merged.writer,
        penciller: merged.penciller,
        summary: merged.summary,
        page_count,
        reading_direction: merged.reading_direction,
        error_message,
    };

    let record = db
        .upsert_comic_from_scan(&input)
        .map_err(|e| e.to_string())?;
    Ok((record, false))
}

/// Recursively scans a library folder, indexing supported formats and marking
/// missing files without losing reading progress.
/// Process-wide scan coordinator so manual rescans and the filesystem watcher
/// never race on the same folder or comic rows (`EDGE-11`).
pub(crate) fn scan_lock() -> &'static parking_lot::Mutex<()> {
    static LOCK: std::sync::OnceLock<parking_lot::Mutex<()>> = std::sync::OnceLock::new();
    LOCK.get_or_init(|| parking_lot::Mutex::new(()))
}

pub fn scan_folder(
    db: &LibraryDb,
    folder_id: i64,
    folder_path: &Path,
    pdfium_dirs: &[PathBuf],
) -> Result<ScanReport, String> {
    let _guard = scan_lock().lock();
    let mut report = ScanReport::default();

    // If a drive is unplugged or folder temporarily unavailable, mark its comics missing
    // rather than deleting anything.
    if !folder_path.exists() {
        report.marked_missing = db
            .mark_missing_comics_in_folder(folder_id, &HashSet::new())
            .map_err(|e| e.to_string())?;
        return Ok(report);
    }

    // Two-pass reconcile: discover all files first and mark vanished files missing BEFORE
    // scanning new paths, so files moved/renamed inside the folder relink cleanly without
    // creating duplicate rows.
    let mut seen_paths: HashSet<String> = HashSet::new();
    let mut discovered: Vec<PathBuf> = Vec::new();
    let mut had_walk_errors = false;

    for entry_res in WalkDir::new(folder_path).follow_links(false).into_iter() {
        let entry = match entry_res {
            Ok(e) => e,
            Err(err) => {
                log::warn!(
                    "Directory traversal error under {}: {err}",
                    folder_path.display()
                );
                had_walk_errors = true;
                report.errors += 1;
                continue;
            }
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if ComicFormat::from_path(path).is_none() {
            continue;
        }

        let normalized = normalize_fs_path(path);
        seen_paths.insert(normalized.to_string_lossy().into_owned());
        discovered.push(normalized);
    }

    // Only mark vanished files missing if directory traversal completed without I/O errors,
    // so temporarily unreadable subtrees never flip healthy comics to `is_missing = 1`.
    if !had_walk_errors {
        report.marked_missing = db
            .mark_missing_comics_in_folder(folder_id, &seen_paths)
            .map_err(|e| e.to_string())?;
    }

    for normalized in discovered {
        report.scanned_files += 1;
        match scan_single_file(db, Some(folder_id), &normalized, pdfium_dirs) {
            Ok((rec, skipped)) => {
                if skipped {
                    report.skipped_unchanged += 1;
                } else {
                    report.added_or_updated += 1;
                }
                if rec.error_message.is_some() {
                    report.errors += 1;
                }
            }
            Err(err) => {
                log::warn!("Skipping {}: {err}", normalized.display());
                report.errors += 1;
            }
        }
    }

    let _ = db.touch_folder_scanned(folder_id);

    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgb, RgbImage};
    use std::io::{Cursor, Write};

    #[test]
    fn scans_folder_recursively_and_records_errors_without_crashing() {
        let dir = std::env::temp_dir().join(format!("panel_scan_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let sub = dir.join("Nested");
        std::fs::create_dir_all(&sub).expect("mkdir");

        // 1. Valid CBZ
        let valid = sub.join("Batman #001 (1940).cbz");
        {
            let file = std::fs::File::create(&valid).expect("cbz");
            let mut w = zip::ZipWriter::new(file);
            let opts = zip::write::SimpleFileOptions::default();
            let img = RgbImage::from_pixel(40, 60, Rgb([200, 180, 40]));
            let mut png = Cursor::new(Vec::new());
            img.write_to(&mut png, ImageFormat::Png).expect("png");
            w.start_file("01.png", opts).expect("start");
            w.write_all(png.get_ref()).expect("write");
            w.finish().expect("finish");
        }

        // 2. Corrupt CBZ
        let broken = dir.join("Broken Issue.cbz");
        std::fs::write(&broken, b"not valid zip").expect("broken");

        // 3. Ignored file
        std::fs::write(dir.join("notes.json"), b"{}").expect("ignore");

        let db = LibraryDb::open_in_memory().expect("db");
        let folder = db.add_folder(&dir.to_string_lossy()).expect("add folder");

        let r1 = scan_folder(&db, folder.id, &dir, &[]).expect("scan 1");
        assert_eq!(r1.scanned_files, 2);
        assert_eq!(r1.added_or_updated, 2);
        assert_eq!(r1.errors, 1);

        // Second scan skips unchanged valid comic
        let r2 = scan_folder(&db, folder.id, &dir, &[]).expect("scan 2");
        assert_eq!(r2.skipped_unchanged, 1);

        let comics = db
            .list_comics(&crate::db::LibraryQuery::default())
            .expect("list");
        assert_eq!(comics.len(), 2);
        let ok_comic = comics
            .iter()
            .find(|c| c.error_message.is_none())
            .expect("ok");
        assert_eq!(ok_comic.year, Some(1940));
        assert_eq!(ok_comic.page_count, 1);

        let bad_comic = comics
            .iter()
            .find(|c| c.error_message.is_some())
            .expect("bad");
        assert!(bad_comic
            .error_message
            .as_deref()
            .unwrap_or("")
            .contains("could not be read"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
