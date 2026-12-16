use crate::formats::security::{
    is_safe_archive_path, read_bounded, validate_and_probe_image, MAX_ARCHIVE_ENTRIES,
    MAX_ARCHIVE_UNCOMPRESSED_BYTES, MAX_ENTRY_BYTES, MAX_TEXT_ENTRY_BYTES,
};
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use crate::metadata::comic_info::{parse_comic_info_xml, ComicInfo};
use crate::metadata::natural_sort::{is_supported_image_entry, natural_cmp};
use std::fs::File;
use std::path::Path;
use tar::Archive;

fn list_cbt_entries(path: &Path) -> Result<(Vec<String>, Option<ComicInfo>), FormatError> {
    let file = File::open(path)?;
    let mut archive = Archive::new(file);
    let entries = archive
        .entries()
        .map_err(|e| FormatError::Corrupt(format!("invalid CBT archive: {e}")))?;

    let mut count = 0usize;
    let mut total_size: u64 = 0;
    let mut images: Vec<String> = Vec::new();
    let mut comic_info: Option<ComicInfo> = None;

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

        let file_name = entry_path.rsplit(['/', '\\']).next().unwrap_or(&entry_path);
        if comic_info.is_none() && file_name.eq_ignore_ascii_case("ComicInfo.xml") {
            if let Ok(bytes) = read_bounded(entry, MAX_TEXT_ENTRY_BYTES) {
                comic_info = parse_comic_info_xml(&bytes);
            }
        } else if is_supported_image_entry(&entry_path) {
            images.push(entry_path);
        }
    }

    images.sort_by(|a, b| natural_cmp(a, b));
    Ok((images, comic_info))
}

pub fn inspect(path: &Path) -> Result<DocumentSummary, FormatError> {
    let (images, comic_info) = list_cbt_entries(path)?;
    if images.is_empty() {
        return Err(FormatError::EmptyDocument);
    }
    Ok(DocumentSummary {
        format: ComicFormat::Cbt,
        page_count: images.len(),
        comic_info,
        is_text_document: false,
    })
}

pub fn read_page(path: &Path, page_index: usize) -> Result<PageContent, FormatError> {
    let (images, _) = list_cbt_entries(path)?;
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
