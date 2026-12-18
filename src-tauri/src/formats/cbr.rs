//! Isolated thin wrapper around the official RARLAB UnRAR C++ library (`unrar` crate).
//!
//! All calls are wrapped in `std::panic::catch_unwind` so any unexpected error or
//! panic in the native wrapper is converted to a normal `FormatError`, never crashing Panel.
//! Entries are always read strictly in memory (`read()`), never extracted to disk.

use crate::formats::security::{
    is_safe_archive_path, validate_and_probe_image, MAX_ARCHIVE_ENTRIES,
    MAX_ARCHIVE_UNCOMPRESSED_BYTES, MAX_ENTRY_BYTES, MAX_TEXT_ENTRY_BYTES,
};
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use crate::metadata::comic_info::{parse_comic_info_xml, ComicInfo};
use crate::metadata::natural_sort::{is_supported_image_entry, natural_cmp};
use std::collections::HashMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::SystemTime;
use unrar::error::{Code, UnrarError};
use unrar::Archive;

type ArchiveStamp = (u64, Option<SystemTime>);
type CbrIndexMap = HashMap<String, (ArchiveStamp, Arc<Vec<String>>)>;
const MAX_CACHED_CBR_INDEXES: usize = 64;

fn cbr_index_cache() -> &'static Mutex<CbrIndexMap> {
    static CACHE: OnceLock<Mutex<CbrIndexMap>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cbr_archive_stamp(path: &Path) -> Option<ArchiveStamp> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()))
}

fn cached_cbr_images(path: &Path) -> Result<Arc<Vec<String>>, FormatError> {
    let key = path.to_string_lossy().into_owned();
    let stamp = cbr_archive_stamp(path);
    if let Some(ref s) = stamp {
        if let Ok(cache) = cbr_index_cache().lock() {
            if let Some((cached_stamp, images)) = cache.get(&key) {
                if cached_stamp == s {
                    return Ok(Arc::clone(images));
                }
            }
        }
    }
    let (images, _) = list_cbr_entries(path)?;
    let arc = Arc::new(images);
    if let Some(s) = stamp {
        if let Ok(mut cache) = cbr_index_cache().lock() {
            if cache.len() >= MAX_CACHED_CBR_INDEXES && !cache.contains_key(&key) {
                cache.clear();
            }
            cache.insert(key, (s, Arc::clone(&arc)));
        }
    }
    Ok(arc)
}

fn map_unrar_err(err: UnrarError) -> FormatError {
    match err.code {
        Code::MissingPassword | Code::BadPassword => FormatError::PasswordProtected,
        Code::EOpen => FormatError::Io(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "unable to open CBR file",
        )),
        other => FormatError::Corrupt(format!("invalid CBR archive ({other:?})")),
    }
}

fn list_cbr_entries(path: &Path) -> Result<(Vec<String>, Option<String>), FormatError> {
    let mut archive = Archive::new(path)
        .open_for_listing()
        .map_err(map_unrar_err)?;

    if archive.has_encrypted_headers() {
        return Err(FormatError::PasswordProtected);
    }

    let mut count = 0usize;
    let mut total_size: u64 = 0;
    let mut images: Vec<String> = Vec::new();
    let mut comic_info_path: Option<String> = None;

    while let Some(header_cursor) = archive.read_header().map_err(map_unrar_err)? {
        count += 1;
        if count > MAX_ARCHIVE_ENTRIES {
            return Err(FormatError::SecurityLimit(format!(
                "CBR archive contains more than {MAX_ARCHIVE_ENTRIES} entries"
            )));
        }

        let entry = header_cursor.entry();
        if entry.is_encrypted() {
            return Err(FormatError::PasswordProtected);
        }

        if entry.is_file() {
            let name = entry.filename.to_string_lossy().into_owned();
            if is_safe_archive_path(&name) {
                total_size = total_size.saturating_add(entry.unpacked_size);
                if total_size > MAX_ARCHIVE_UNCOMPRESSED_BYTES {
                    return Err(FormatError::SecurityLimit(
                        "CBR uncompressed size exceeds safety limit".to_string(),
                    ));
                }

                let file_name = name.rsplit(['/', '\\']).next().unwrap_or(&name);
                if comic_info_path.is_none() && file_name.eq_ignore_ascii_case("ComicInfo.xml") {
                    comic_info_path = Some(name);
                } else if is_supported_image_entry(&name) {
                    images.push(name);
                }
            }
        }

        archive = header_cursor.skip().map_err(map_unrar_err)?;
    }

    images.sort_by(|a, b| natural_cmp(a, b));
    Ok((images, comic_info_path))
}

fn read_cbr_entry_bytes(
    path: &Path,
    target_name: &str,
    max_bytes: usize,
) -> Result<Vec<u8>, FormatError> {
    let mut archive = Archive::new(path)
        .open_for_processing()
        .map_err(map_unrar_err)?;

    if archive.has_encrypted_headers() {
        return Err(FormatError::PasswordProtected);
    }

    while let Some(header_cursor) = archive.read_header().map_err(map_unrar_err)? {
        let entry = header_cursor.entry();
        if entry.is_encrypted() {
            return Err(FormatError::PasswordProtected);
        }
        let name = entry.filename.to_string_lossy().into_owned();
        if entry.is_file() && name == target_name {
            if entry.unpacked_size > max_bytes as u64 {
                return Err(FormatError::SecurityLimit(
                    "CBR entry exceeds maximum allowed size".to_string(),
                ));
            }
            let (bytes, _next) = header_cursor.read().map_err(map_unrar_err)?;
            if bytes.len() > max_bytes {
                return Err(FormatError::SecurityLimit(
                    "CBR entry exceeds maximum allowed size".to_string(),
                ));
            }
            return Ok(bytes);
        }
        archive = header_cursor.skip().map_err(map_unrar_err)?;
    }

    Err(FormatError::PageOutOfRange)
}

pub fn inspect(path: &Path) -> Result<DocumentSummary, FormatError> {
    catch_unwind(AssertUnwindSafe(|| {
        let (images, comic_info_path) = list_cbr_entries(path)?;
        if images.is_empty() {
            return Err(FormatError::EmptyDocument);
        }

        let comic_info: Option<ComicInfo> = comic_info_path.and_then(|ci_name| {
            let bytes = read_cbr_entry_bytes(path, &ci_name, MAX_TEXT_ENTRY_BYTES).ok()?;
            parse_comic_info_xml(&bytes)
        });

        Ok(DocumentSummary {
            format: ComicFormat::Cbr,
            page_count: images.len(),
            comic_info,
            is_text_document: false,
        })
    }))
    .unwrap_or_else(|_| {
        Err(FormatError::Corrupt(
            "CBR decoder failed safely".to_string(),
        ))
    })
}

pub fn read_page(path: &Path, page_index: usize) -> Result<PageContent, FormatError> {
    catch_unwind(AssertUnwindSafe(|| {
        let images = cached_cbr_images(path)?;
        let target = images.get(page_index).ok_or(FormatError::PageOutOfRange)?;
        let bytes = read_cbr_entry_bytes(path, target, MAX_ENTRY_BYTES)?;
        let (w, h, mime_type) = validate_and_probe_image(&bytes)?;
        Ok(PageContent::Image {
            bytes,
            mime_type,
            width: Some(w),
            height: Some(h),
        })
    }))
    .unwrap_or_else(|_| {
        Err(FormatError::Corrupt(
            "CBR decoder failed safely".to_string(),
        ))
    })
}
