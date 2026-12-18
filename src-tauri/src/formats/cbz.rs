use crate::formats::security::{
    is_safe_archive_path, read_bounded, validate_and_probe_image, MAX_ARCHIVE_ENTRIES,
    MAX_ARCHIVE_UNCOMPRESSED_BYTES, MAX_ENTRY_BYTES,
};
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use crate::metadata::natural_sort::{is_supported_image_entry, natural_cmp};
use std::collections::HashMap;
use std::fs::File;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};
use zip::result::ZipError;
use zip::ZipArchive;

#[derive(Debug, Clone)]
struct CbzIndex {
    image_indices: Vec<(String, usize)>,
}

/// Identity of an archive on disk. Any rewrite changes size and/or mtime, which
/// invalidates the cached index below.
type ArchiveStamp = (u64, Option<SystemTime>);

fn archive_stamp(file: &File) -> Option<ArchiveStamp> {
    let meta = file.metadata().ok()?;
    Some((meta.len(), meta.modified().ok()))
}

/// Bounded, process-wide cache of CBZ indexes.
///
/// `read_page` used to reopen the file and re-run the full entry scan on every
/// page read, which dominated a ~1 ms page turn (the index build was ~0.7 ms of
/// it). The index depends only on archive contents, so keying it by path, size,
/// and mtime lets page turns skip the scan while staying correct when the file is
/// replaced or re-scanned.
///
/// Only the computed index is cached, never an open `File`: that keeps no file
/// handles on removable/dropped drives and keeps concurrency simple.
const MAX_CACHED_INDEXES: usize = 64;

type CbzIndexMap = HashMap<String, (ArchiveStamp, Arc<CbzIndex>)>;

fn index_cache() -> &'static Mutex<CbzIndexMap> {
    static CACHE: OnceLock<Mutex<CbzIndexMap>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cache_key(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Drops every cached index and open archive handle (used by tests and after
/// the watcher sees a change).
pub fn clear_index_cache() {
    if let Ok(mut cache) = index_cache().lock() {
        cache.clear();
    }
    if let Ok(mut open) = open_cache().lock() {
        open.clear();
    }
}

fn cached_index(path: &Path, stamp: &ArchiveStamp) -> Option<Arc<CbzIndex>> {
    let cache = index_cache().lock().ok()?;
    cache
        .get(&cache_key(path))
        .filter(|(cached_stamp, _)| cached_stamp == stamp)
        .map(|(_, index)| Arc::clone(index))
}

fn store_index(path: &Path, stamp: ArchiveStamp, index: Arc<CbzIndex>) {
    if let Ok(mut cache) = index_cache().lock() {
        if cache.len() >= MAX_CACHED_INDEXES && !cache.contains_key(&cache_key(path)) {
            cache.clear();
        }
        cache.insert(cache_key(path), (stamp, index));
    }
}

fn map_zip_err(err: ZipError) -> FormatError {
    match err {
        ZipError::UnsupportedArchive(msg) if msg.to_ascii_lowercase().contains("password") => {
            FormatError::PasswordProtected
        }
        ZipError::InvalidPassword => FormatError::PasswordProtected,
        ZipError::Io(e) => FormatError::Io(e),
        other => FormatError::Corrupt(format!("invalid CBZ archive: {other}")),
    }
}

fn index_cbz(archive: &mut ZipArchive<File>) -> Result<CbzIndex, FormatError> {
    let count = archive.len();
    if count > MAX_ARCHIVE_ENTRIES {
        return Err(FormatError::SecurityLimit(format!(
            "CBZ archive contains {count} entries (limit: {MAX_ARCHIVE_ENTRIES})"
        )));
    }

    let mut total_uncompressed: u64 = 0;
    let mut image_indices: Vec<(String, usize)> = Vec::new();

    for idx in 0..count {
        let entry = match archive.by_index_raw(idx) {
            Ok(f) => f,
            Err(e) => return Err(map_zip_err(e)),
        };

        let name = entry.name().map_err(map_zip_err)?.into_owned();
        if !is_safe_archive_path(&name) {
            continue;
        }
        if entry.is_dir() {
            continue;
        }
        if entry.encrypted() {
            return Err(FormatError::PasswordProtected);
        }

        total_uncompressed = total_uncompressed.saturating_add(entry.size());
        if total_uncompressed > MAX_ARCHIVE_UNCOMPRESSED_BYTES {
            return Err(FormatError::SecurityLimit(
                "CBZ uncompressed size exceeds safety limit".to_string(),
            ));
        }

        if is_supported_image_entry(&name) {
            image_indices.push((name, idx));
        }
    }

    image_indices.sort_by(|a, b| natural_cmp(&a.0, &b.0));
    Ok(CbzIndex { image_indices })
}

/// One warm archive handle, kept open between page reads of the same comic.
struct OpenCbz {
    archive: ZipArchive<File>,
    index: Arc<CbzIndex>,
    /// Size + mtime this handle was opened at; compared against the file on
    /// disk before every reuse so an edited/replaced file is never served stale.
    stamp: ArchiveStamp,
    last_access: Instant,
}

/// How many comics may keep an archive handle open at once.
const MAX_OPEN_ARCHIVES: usize = 4;
/// A handle untouched for this long is closed, releasing the file.
const OPEN_IDLE_TIMEOUT: Duration = Duration::from_secs(30);

type OpenCbzMap = HashMap<String, Arc<Mutex<OpenCbz>>>;

fn open_cache() -> &'static Mutex<OpenCbzMap> {
    static CACHE: OnceLock<Mutex<OpenCbzMap>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Current on-disk identity of `path`, or None if it cannot be stat'ed.
fn current_stamp(path: &Path) -> Option<ArchiveStamp> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()))
}

/// Drops idle handles and, if the cache is still full, the least recently used one.
fn prune_open_cache(map: &mut OpenCbzMap, keep: &str) {
    map.retain(|key, entry| {
        key == keep
            || entry
                .lock()
                .map(|e| e.last_access.elapsed() < OPEN_IDLE_TIMEOUT)
                .unwrap_or(false)
    });
    while map.len() >= MAX_OPEN_ARCHIVES {
        let victim = map
            .iter()
            .filter(|(key, _)| key.as_str() != keep)
            .filter_map(|(key, entry)| entry.lock().ok().map(|e| (key.clone(), e.last_access)))
            .min_by_key(|(_, at)| *at)
            .map(|(key, _)| key);
        match victim {
            Some(key) => {
                map.remove(&key);
            }
            None => break,
        }
    }
}

/// Runs `f` against a warm archive handle for `path`, opening (and indexing) it
/// only when there is no valid cached handle.
fn with_open_indexed<T>(
    path: &Path,
    f: impl FnOnce(&mut ZipArchive<File>, &CbzIndex) -> Result<T, FormatError>,
) -> Result<T, FormatError> {
    let key = cache_key(path);
    let stamp_now = current_stamp(path);

    // Try to reuse an already-open handle.
    if let Some(stamp_now) = stamp_now {
        let existing = {
            let mut map = open_cache()
                .lock()
                .map_err(|_| FormatError::Corrupt("archive cache poisoned".to_string()))?;
            prune_open_cache(&mut map, &key);
            map.get(&key).cloned()
        };
        if let Some(handle) = existing {
            let mut entry = handle
                .lock()
                .map_err(|_| FormatError::Corrupt("archive handle poisoned".to_string()))?;
            if entry.stamp == stamp_now {
                entry.last_access = Instant::now();
                let index = Arc::clone(&entry.index);
                return f(&mut entry.archive, &index);
            }
            // The file changed on disk since this handle was opened.
            drop(entry);
            if let Ok(mut map) = open_cache().lock() {
                map.remove(&key);
            }
        }
    }

    // Open fresh. If an index for the same on-disk stamp is still cached
    // (e.g. this comic's handle was just pruned), reuse it and skip the scan.
    let file = File::open(path)?;
    let stamp = archive_stamp(&file);
    let mut archive = ZipArchive::new(file).map_err(map_zip_err)?;
    let index = match stamp.as_ref().and_then(|s| cached_index(path, s)) {
        Some(cached) => cached,
        None => Arc::new(index_cbz(&mut archive)?),
    };

    if let Some(stamp) = stamp {
        store_index(path, stamp, Arc::clone(&index));
        let handle = Arc::new(Mutex::new(OpenCbz {
            archive,
            index: Arc::clone(&index),
            stamp,
            last_access: Instant::now(),
        }));
        if let Ok(mut map) = open_cache().lock() {
            prune_open_cache(&mut map, &key);
            map.insert(key, Arc::clone(&handle));
        }
        let mut entry = handle
            .lock()
            .map_err(|_| FormatError::Corrupt("archive handle poisoned".to_string()))?;
        let index = Arc::clone(&entry.index);
        return f(&mut entry.archive, &index);
    }

    // No stamp available (unusual filesystem): do not keep the handle open.
    let index_borrowed = index;
    f(&mut archive, &index_borrowed)
}

pub fn inspect(path: &Path) -> Result<DocumentSummary, FormatError> {
    with_open_indexed(path, |_archive, index| {
        if index.image_indices.is_empty() {
            return Err(FormatError::EmptyDocument);
        }
        Ok(DocumentSummary {
            format: ComicFormat::Cbz,
            page_count: index.image_indices.len(),
            is_text_document: false,
        })
    })
}

pub fn read_page(path: &Path, page_index: usize) -> Result<PageContent, FormatError> {
    with_open_indexed(path, |archive, index| {
        let &(_, zip_idx) = index
            .image_indices
            .get(page_index)
            .ok_or(FormatError::PageOutOfRange)?;

        let entry = archive.by_index(zip_idx).map_err(map_zip_err)?;
        if entry.size() > MAX_ENTRY_BYTES as u64 {
            return Err(FormatError::SecurityLimit(
                "page image exceeds maximum allowed entry size".to_string(),
            ));
        }
        let bytes = read_bounded(entry, MAX_ENTRY_BYTES)?;
        let (w, h, mime_type) = validate_and_probe_image(&bytes)?;

        Ok(PageContent::Image {
            bytes,
            mime_type,
            width: Some(w),
            height: Some(h),
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat as ImgFormat, Rgb, RgbImage};
    use std::io::{Cursor, Write};
    use std::path::PathBuf;

    fn png(w: u32, h: u32, color: [u8; 3]) -> Vec<u8> {
        let img = RgbImage::from_pixel(w, h, Rgb(color));
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, ImgFormat::Png).expect("encode png");
        out.into_inner()
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("panel_cbz_{tag}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    fn write_archive(path: &Path, pages: &[(&str, [u8; 3])]) {
        let file = File::create(path).expect("create archive");
        let mut writer = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default();
        for (name, color) in pages {
            writer.start_file(*name, opts).expect("start file");
            writer.write_all(&png(16, 24, *color)).expect("write page");
        }
        writer.finish().expect("finish archive");
    }

    #[test]
    fn cached_index_tracks_archive_changes() {
        clear_index_cache();
        let dir = temp_dir("index_cache");
        let path = dir.join("comic.cbz");

        write_archive(
            &path,
            &[("page1.png", [10, 20, 30]), ("page2.png", [40, 50, 60])],
        );
        let first = inspect(&path).expect("inspect");
        assert_eq!(first.page_count, 2);
        let first_page = read_page(&path, 0).expect("page 0");

        // A second read reuses the cached index and still returns the same bytes.
        let second_page = read_page(&path, 0).expect("page 0 again");
        match (&first_page, &second_page) {
            (PageContent::Image { bytes: a, .. }, PageContent::Image { bytes: b, .. }) => {
                assert_eq!(a, b)
            }
            _ => panic!("expected images"),
        }

        // Replace the archive: the index must be rebuilt rather than served stale.
        // Nudging the mtime guarantees the stamp differs even on coarse filesystems.
        write_archive(
            &path,
            &[
                ("page1.png", [1, 2, 3]),
                ("page2.png", [4, 5, 6]),
                ("page3.png", [7, 8, 9]),
            ],
        );
        let file = std::fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .expect("open for touch");
        file.set_modified(SystemTime::now() + std::time::Duration::from_secs(2))
            .expect("set mtime");
        drop(file);

        let replaced = inspect(&path).expect("inspect replaced");
        assert_eq!(
            replaced.page_count, 3,
            "cache must invalidate on archive change"
        );

        let _ = std::fs::remove_dir_all(&dir);
        clear_index_cache();
    }
    #[test]
    fn hostile_entries_are_ignored_or_rejected_not_extracted() {
        clear_index_cache();
        let dir = temp_dir("hostile");
        let path = dir.join("hostile.cbz");
        let file = File::create(&path).expect("create");
        let mut writer = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default();

        // A traversal name plus shell-ish junk: it must never be treated as a
        // page, and nothing may be written outside the archive.
        writer
            .start_file("../../evil.png", opts)
            .expect("traversal");
        writer.write_all(&png(16, 24, [255, 0, 0])).expect("w");
        writer
            .start_file(r"..\..\evil2.png", opts)
            .expect("traversal2");
        writer.write_all(&png(16, 24, [0, 255, 0])).expect("w");
        // A legitimate page after the hostile entries.
        writer.start_file("page1.png", opts).expect("page");
        writer.write_all(&png(16, 24, [0, 0, 255])).expect("w");
        writer.finish().expect("finish");

        // Only the safe image is indexed; hostile entries are dropped.
        let summary = inspect(&path).expect("inspect hostile");
        assert_eq!(summary.page_count, 1, "traversal entries must be ignored");

        // Nothing was extracted next to the archive.
        let entries: Vec<_> = std::fs::read_dir(&dir)
            .expect("read dir")
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(entries, vec!["hostile.cbz".to_string()]);

        let _ = std::fs::remove_dir_all(&dir);
        clear_index_cache();
    }

    #[test]
    fn oversized_declared_entry_is_rejected_without_allocating() {
        clear_index_cache();
        let dir = temp_dir("bomb");
        let path = dir.join("bomb.cbz");
        let file = File::create(&path).expect("create");
        let mut writer = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default();
        // Highly compressible payload: small on disk, large when expanded.
        writer.start_file("page1.png", opts).expect("start");
        let zeros = vec![0u8; 1024 * 1024];
        writer.write_all(&zeros).expect("write");
        writer.finish().expect("finish");

        // It is not a valid image, so it is rejected as corrupt, never decoded
        // into a huge buffer and never panics.
        let result = read_page(&path, 0);
        assert!(
            matches!(
                result,
                Err(FormatError::Corrupt(_)) | Err(FormatError::SecurityLimit(_))
            ),
            "expected a safe error, got {result:?}"
        );

        let _ = std::fs::remove_dir_all(&dir);
        clear_index_cache();
    }
}
