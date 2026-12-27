use crate::formats::security::{
    is_safe_archive_path, validate_and_probe_image, MAX_ARCHIVE_ENTRIES,
    MAX_ARCHIVE_UNCOMPRESSED_BYTES, MAX_ENTRY_BYTES,
};
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use crate::metadata::natural_sort::{is_supported_image_entry, natural_cmp};
use sevenz_rust2::{ArchiveReader, Password};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;

type ArchiveStamp = (u64, Option<SystemTime>);
type Cb7IndexMap = HashMap<PathBuf, (ArchiveStamp, Arc<Cb7Index>)>;
const MAX_CACHED_CB7_INDEXES: usize = 8;

fn cb7_index_cache() -> &'static Mutex<Cb7IndexMap> {
    static CACHE: OnceLock<Mutex<Cb7IndexMap>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn clear_index_cache() {
    if let Ok(mut c) = cb7_index_cache().lock() {
        c.clear();
    }
}

fn cb7_stamp(path: &Path) -> Option<ArchiveStamp> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()))
}

fn map_7z_err(err: sevenz_rust2::Error) -> FormatError {
    let msg = err.to_string();
    let lower = msg.to_ascii_lowercase();
    if lower.contains("password") || lower.contains("encrypt") || lower.contains("aes") {
        FormatError::PasswordProtected
    } else {
        FormatError::Corrupt(format!("invalid CB7 archive: {msg}"))
    }
}

struct Cb7Index {
    images: Vec<(String, u64)>,
}

fn index_cb7(reader: &ArchiveReader<std::fs::File>) -> Result<Cb7Index, FormatError> {
    let files = &reader.archive().files;
    if files.len() > MAX_ARCHIVE_ENTRIES {
        return Err(FormatError::SecurityLimit(format!(
            "CB7 archive contains {} entries (limit: {MAX_ARCHIVE_ENTRIES})",
            files.len()
        )));
    }

    let mut total_size: u64 = 0;
    let mut images: Vec<(String, u64)> = Vec::new();

    for entry in files {
        if entry.is_directory() || !entry.has_stream() {
            continue;
        }
        let name = entry.name().to_string();
        if !is_safe_archive_path(&name) {
            continue;
        }
        let size = entry.size();
        total_size = total_size.saturating_add(size);
        if total_size > MAX_ARCHIVE_UNCOMPRESSED_BYTES {
            return Err(FormatError::SecurityLimit(
                "CB7 uncompressed size exceeds safety limit".to_string(),
            ));
        }

        if is_supported_image_entry(&name) {
            images.push((name, size));
        }
    }

    images.sort_by(|a, b| natural_cmp(&a.0, &b.0));
    Ok(Cb7Index { images })
}

pub fn inspect(path: &Path) -> Result<DocumentSummary, FormatError> {
    let stamp = cb7_stamp(path);
    let key = path.to_path_buf();
    if let Some(s) = stamp {
        if let Ok(cache) = cb7_index_cache().lock() {
            if let Some((cached_s, idx)) = cache.get(&key) {
                if *cached_s == s {
                    return Ok(DocumentSummary {
                        format: ComicFormat::Cb7,
                        page_count: idx.images.len(),
                        is_text_document: false,
                    });
                }
            }
        }
    }

    let reader = ArchiveReader::open(path, Password::empty()).map_err(map_7z_err)?;
    let index = Arc::new(index_cb7(&reader)?);

    if index.images.is_empty() {
        return Err(FormatError::EmptyDocument);
    }
    let page_count = index.images.len();
    if let Some(s) = stamp {
        if let Ok(mut cache) = cb7_index_cache().lock() {
            if cache.len() >= MAX_CACHED_CB7_INDEXES && !cache.contains_key(&key) {
                if let Some(evict) = cache.keys().next().cloned() {
                    cache.remove(&evict);
                }
            }
            cache.insert(key, (s, index));
        }
    }

    Ok(DocumentSummary {
        format: ComicFormat::Cb7,
        page_count,
        is_text_document: false,
    })
}

pub fn read_page(path: &Path, page_index: usize) -> Result<PageContent, FormatError> {
    let mut reader = ArchiveReader::open(path, Password::empty()).map_err(map_7z_err)?;
    let index = {
        let stamp = cb7_stamp(path);
        let key = path.to_path_buf();
        let cached = stamp.and_then(|s| {
            cb7_index_cache()
                .lock()
                .ok()?
                .get(&key)
                .filter(|(cs, _)| *cs == s)
                .map(|(_, idx)| Arc::clone(idx))
        });
        if let Some(hit) = cached {
            hit
        } else {
            let fresh = Arc::new(index_cb7(&reader)?);
            if let Some(s) = stamp {
                if let Ok(mut cache) = cb7_index_cache().lock() {
                    if cache.len() >= MAX_CACHED_CB7_INDEXES && !cache.contains_key(&key) {
                        if let Some(evict) = cache.keys().next().cloned() {
                            cache.remove(&evict);
                        }
                    }
                    cache.insert(key, (s, Arc::clone(&fresh)));
                }
            }
            fresh
        }
    };

    let (target_name, declared_size) = index
        .images
        .get(page_index)
        .ok_or(FormatError::PageOutOfRange)?;

    if *declared_size > MAX_ENTRY_BYTES as u64 {
        return Err(FormatError::SecurityLimit(
            "CB7 page exceeds maximum allowed entry size".to_string(),
        ));
    }

    let mut extracted: Option<Result<Vec<u8>, FormatError>> = None;
    let target = target_name.clone();
    reader
        .for_each_entries(|entry, entry_reader| {
            if entry.is_directory() {
                return Ok(true);
            }
            if entry.name() == target {
                extracted = Some(crate::formats::security::read_bounded(
                    entry_reader,
                    MAX_ENTRY_BYTES,
                ));
                return Ok(false);
            }
            Ok(true)
        })
        .map_err(map_7z_err)?;

    let bytes = extracted.ok_or(FormatError::PageOutOfRange)??;
    let (w, h, mime_type) = validate_and_probe_image(&bytes)?;

    Ok(PageContent::Image {
        bytes,
        mime_type,
        width: Some(w),
        height: Some(h),
    })
}
