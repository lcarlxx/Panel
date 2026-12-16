//! Pure-Rust CBA (ACE 1.0 / 2.0) decoder using `unarc-rs` (MIT OR Apache-2.0).

use crate::formats::security::{
    is_safe_archive_path, validate_and_probe_image, MAX_ARCHIVE_ENTRIES,
    MAX_ARCHIVE_UNCOMPRESSED_BYTES, MAX_ENTRY_BYTES, MAX_TEXT_ENTRY_BYTES,
};
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use crate::metadata::comic_info::{parse_comic_info_xml, ComicInfo};
use crate::metadata::natural_sort::{is_supported_image_entry, natural_cmp};
use std::fs::File;
use std::path::Path;
use unarc_rs::ace::AceArchive;

fn map_ace_err(err: unarc_rs::error::ArchiveError) -> FormatError {
    let msg = err.to_string();
    let lower = msg.to_ascii_lowercase();
    if lower.contains("password") || lower.contains("encrypt") {
        FormatError::PasswordProtected
    } else {
        FormatError::Corrupt(format!("invalid CBA archive: {msg}"))
    }
}

fn list_cba_entries(path: &Path) -> Result<(Vec<String>, Option<String>), FormatError> {
    let file = File::open(path)?;
    let mut archive = AceArchive::new(file).map_err(map_ace_err)?;

    let mut count = 0usize;
    let mut total_size: u64 = 0;
    let mut images: Vec<String> = Vec::new();
    let mut comic_info_path: Option<String> = None;

    while let Some(header) = archive.get_next_entry().map_err(map_ace_err)? {
        count += 1;
        if count > MAX_ARCHIVE_ENTRIES {
            return Err(FormatError::SecurityLimit(format!(
                "CBA archive contains more than {MAX_ARCHIVE_ENTRIES} entries"
            )));
        }

        if header.is_encrypted() {
            return Err(FormatError::PasswordProtected);
        }

        if !header.is_directory() {
            let name = header.filename.clone();
            if is_safe_archive_path(&name) {
                total_size = total_size.saturating_add(header.original_size);
                if total_size > MAX_ARCHIVE_UNCOMPRESSED_BYTES {
                    return Err(FormatError::SecurityLimit(
                        "CBA uncompressed size exceeds safety limit".to_string(),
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

        archive.skip(&header).map_err(map_ace_err)?;
    }

    images.sort_by(|a, b| natural_cmp(a, b));
    Ok((images, comic_info_path))
}

fn read_cba_entry_bytes(
    path: &Path,
    target_name: &str,
    max_bytes: usize,
) -> Result<Vec<u8>, FormatError> {
    let file = File::open(path)?;
    let mut archive = AceArchive::new(file).map_err(map_ace_err)?;
    let is_solid = archive.is_solid();

    while let Some(header) = archive.get_next_entry().map_err(map_ace_err)? {
        if header.is_encrypted() {
            return Err(FormatError::PasswordProtected);
        }

        if !header.is_directory() && header.filename == target_name {
            if header.original_size > max_bytes as u64 {
                return Err(FormatError::SecurityLimit(
                    "CBA entry exceeds maximum allowed size".to_string(),
                ));
            }
            let bytes = archive.read(&header).map_err(map_ace_err)?;
            if bytes.len() > max_bytes {
                return Err(FormatError::SecurityLimit(
                    "CBA entry exceeds maximum allowed size".to_string(),
                ));
            }
            return Ok(bytes);
        }

        if is_solid && !header.is_directory() {
            // Solid ACE archives require decoding predecessors in order to populate
            // the shared LZ77 dictionary.
            if header.original_size > MAX_ENTRY_BYTES as u64 {
                return Err(FormatError::SecurityLimit(
                    "solid CBA predecessor exceeds size limit".to_string(),
                ));
            }
            let _ = archive.read(&header).map_err(map_ace_err)?;
        } else {
            archive.skip(&header).map_err(map_ace_err)?;
        }
    }

    Err(FormatError::PageOutOfRange)
}

pub fn inspect(path: &Path) -> Result<DocumentSummary, FormatError> {
    let (images, comic_info_path) = list_cba_entries(path)?;
    if images.is_empty() {
        return Err(FormatError::EmptyDocument);
    }

    let comic_info: Option<ComicInfo> = comic_info_path.and_then(|ci_name| {
        let bytes = read_cba_entry_bytes(path, &ci_name, MAX_TEXT_ENTRY_BYTES).ok()?;
        parse_comic_info_xml(&bytes)
    });

    Ok(DocumentSummary {
        format: ComicFormat::Cba,
        page_count: images.len(),
        comic_info,
        is_text_document: false,
    })
}

pub fn read_page(path: &Path, page_index: usize) -> Result<PageContent, FormatError> {
    let (images, _) = list_cba_entries(path)?;
    let target = images.get(page_index).ok_or(FormatError::PageOutOfRange)?;
    let bytes = read_cba_entry_bytes(path, target, MAX_ENTRY_BYTES)?;
    let (w, h, mime_type) = validate_and_probe_image(&bytes)?;
    Ok(PageContent::Image {
        bytes,
        mime_type,
        width: Some(w),
        height: Some(h),
    })
}
