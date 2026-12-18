use crate::formats::security::{
    is_safe_archive_path, read_bounded, validate_and_probe_image, MAX_ARCHIVE_ENTRIES,
    MAX_ARCHIVE_UNCOMPRESSED_BYTES, MAX_ENTRY_BYTES, MAX_TEXT_ENTRY_BYTES,
};
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use crate::metadata::comic_info::{parse_comic_info_xml, ComicInfo};
use crate::metadata::natural_sort::{is_supported_image_entry, natural_cmp};
use std::collections::HashMap;
use std::fs::File;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;
use zip::result::ZipError;
use zip::ZipArchive;

#[derive(Debug, Clone)]
struct CbzIndex {
    image_indices: Vec<(String, usize)>,
    comic_info_index: Option<usize>,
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

/// Drops every cached index (used by tests and after the watcher sees a change).
pub fn clear_index_cache() {
    if let Ok(mut cache) = index_cache().lock() {
        cache.clear();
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
    let mut comic_info_index: Option<usize> = None;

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

        let file_name = name.rsplit(['/', '\\']).next().unwrap_or(&name);
        if comic_info_index.is_none() && file_name.eq_ignore_ascii_case("ComicInfo.xml") {
            comic_info_index = Some(idx);
        } else if is_supported_image_entry(&name) {
            image_indices.push((name, idx));
        }
    }

    image_indices.sort_by(|a, b| natural_cmp(&a.0, &b.0));
    Ok(CbzIndex {
        image_indices,
        comic_info_index,
    })
}

/// Opens the archive and returns its index, reusing the cached index when the
/// archive on disk is byte-identical (same size and mtime) to the cached one.
fn open_indexed(path: &Path) -> Result<(ZipArchive<File>, Arc<CbzIndex>), FormatError> {
    let file = File::open(path)?;
    let stamp = archive_stamp(&file);
    let mut archive = ZipArchive::new(file).map_err(map_zip_err)?;

    if let Some(stamp) = stamp {
        if let Some(index) = cached_index(path, &stamp) {
            return Ok((archive, index));
        }
        let index = Arc::new(index_cbz(&mut archive)?);
        store_index(path, stamp, Arc::clone(&index));
        return Ok((archive, index));
    }

    // No stamp available (unusual FS): fall back to scanning every time.
    let index = Arc::new(index_cbz(&mut archive)?);
    Ok((archive, index))
}

pub fn inspect(path: &Path) -> Result<DocumentSummary, FormatError> {
    let (mut archive, index) = open_indexed(path)?;

    if index.image_indices.is_empty() {
        return Err(FormatError::EmptyDocument);
    }

    let comic_info: Option<ComicInfo> = index.comic_info_index.and_then(|ci_idx| {
        let entry = archive.by_index(ci_idx).ok()?;
        let bytes = read_bounded(entry, MAX_TEXT_ENTRY_BYTES).ok()?;
        parse_comic_info_xml(&bytes)
    });

    Ok(DocumentSummary {
        format: ComicFormat::Cbz,
        page_count: index.image_indices.len(),
        comic_info,
        is_text_document: false,
    })
}

pub fn read_page(path: &Path, page_index: usize) -> Result<PageContent, FormatError> {
    let (mut archive, index) = open_indexed(path)?;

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
}
