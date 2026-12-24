use crate::formats::security::{
    is_safe_archive_path, read_bounded, validate_and_probe_image, MAX_ARCHIVE_ENTRIES,
    MAX_ARCHIVE_UNCOMPRESSED_BYTES, MAX_ENTRY_BYTES,
};
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use crate::metadata::natural_sort::{is_supported_image_entry, natural_cmp};
use std::collections::HashMap;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;
use tar::Archive;

type ArchiveStamp = (u64, Option<SystemTime>);
type CbtIndexMap = HashMap<PathBuf, (ArchiveStamp, Arc<Vec<String>>)>;
const MAX_CACHED_CBT_INDEXES: usize = 8;

fn cbt_index_cache() -> &'static Mutex<CbtIndexMap> {
    static CACHE: OnceLock<Mutex<CbtIndexMap>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn clear_index_cache() {
    if let Ok(mut c) = cbt_index_cache().lock() {
        c.clear();
    }
}

fn cached_cbt_entries(path: &Path) -> Result<Arc<Vec<String>>, FormatError> {
    let stamp = std::fs::metadata(path)
        .ok()
        .map(|m| (m.len(), m.modified().ok()));
    let key = path.to_path_buf();
    if let Some(s) = stamp {
        if let Ok(cache) = cbt_index_cache().lock() {
            if let Some((cs, idx)) = cache.get(&key) {
                if *cs == s {
                    return Ok(Arc::clone(idx));
                }
            }
        }
    }
    let fresh = Arc::new(list_cbt_entries(path)?);
    if let Some(s) = stamp {
        if let Ok(mut cache) = cbt_index_cache().lock() {
            if cache.len() >= MAX_CACHED_CBT_INDEXES && !cache.contains_key(&key) {
                if let Some(evict) = cache.keys().next().cloned() {
                    cache.remove(&evict);
                }
            }
            cache.insert(key, (s, Arc::clone(&fresh)));
        }
    }
    Ok(fresh)
}

fn list_cbt_entries(path: &Path) -> Result<Vec<String>, FormatError> {
    let file = File::open(path)?;
    let mut archive = Archive::new(file);
    let entries = archive
        .entries()
        .map_err(|e| FormatError::Corrupt(format!("invalid CBT archive: {e}")))?;

    let mut count = 0usize;
    let mut total_size: u64 = 0;
    let mut images: Vec<String> = Vec::new();

    for entry_res in entries {
        count += 1;
        if count > MAX_ARCHIVE_ENTRIES {
            return Err(FormatError::SecurityLimit(format!(
                "CBT archive contains more than {MAX_ARCHIVE_ENTRIES} entries"
            )));
        }

        let entry =
            entry_res.map_err(|e| FormatError::Corrupt(format!("corrupt CBT entry: {e}")))?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let entry_path = entry
            .path()
            .map_err(|e| FormatError::Corrupt(format!("invalid CBT entry path: {e}")))?
            .to_string_lossy()
            .into_owned();
        if !is_safe_archive_path(&entry_path) {
            continue;
        }

        let size = entry.size();
        total_size = total_size.saturating_add(size);
        if total_size > MAX_ARCHIVE_UNCOMPRESSED_BYTES {
            return Err(FormatError::SecurityLimit(
                "CBT archive total size exceeds safety limit".to_string(),
            ));
        }

        if is_supported_image_entry(&entry_path) {
            images.push(entry_path);
        }
    }

    images.sort_by(|a, b| natural_cmp(a, b));
    Ok(images)
}

pub fn inspect(path: &Path) -> Result<DocumentSummary, FormatError> {
    let images = cached_cbt_entries(path)?;
    if images.is_empty() {
        return Err(FormatError::EmptyDocument);
    }
    Ok(DocumentSummary {
        format: ComicFormat::Cbt,
        page_count: images.len(),
        is_text_document: false,
    })
}

pub fn read_page(path: &Path, page_index: usize) -> Result<PageContent, FormatError> {
    let images = cached_cbt_entries(path)?;
    let target = images.get(page_index).ok_or(FormatError::PageOutOfRange)?;

    let file = File::open(path)?;
    let mut archive = Archive::new(file);
    let entries = archive
        .entries()
        .map_err(|e| FormatError::Corrupt(format!("invalid CBT archive: {e}")))?;

    for entry_res in entries {
        let entry =
            entry_res.map_err(|e| FormatError::Corrupt(format!("corrupt CBT entry: {e}")))?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let entry_path = entry
            .path()
            .map_err(|e| FormatError::Corrupt(format!("invalid CBT entry path: {e}")))?
            .to_string_lossy()
            .into_owned();
        if &entry_path == target {
            if entry.size() > MAX_ENTRY_BYTES as u64 {
                return Err(FormatError::SecurityLimit(
                    "CBT page exceeds maximum allowed entry size".to_string(),
                ));
            }
            let bytes = read_bounded(entry, MAX_ENTRY_BYTES)?;
            let (w, h, mime_type) = validate_and_probe_image(&bytes)?;
            return Ok(PageContent::Image {
                bytes,
                mime_type,
                width: Some(w),
                height: Some(h),
            });
        }
    }

    Err(FormatError::PageOutOfRange)
}
