use crate::formats::security::{
    is_safe_archive_path, read_bounded, validate_and_probe_image, MAX_ARCHIVE_ENTRIES,
    MAX_ARCHIVE_UNCOMPRESSED_BYTES, MAX_ENTRY_BYTES, MAX_TEXT_ENTRY_BYTES,
};
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use crate::metadata::comic_info::{parse_comic_info_xml, ComicInfo};
use crate::metadata::natural_sort::{is_supported_image_entry, natural_cmp};
use std::fs::File;
use std::path::Path;
use zip::result::ZipError;
use zip::ZipArchive;

struct CbzIndex {
    image_indices: Vec<(String, usize)>,
    comic_info_index: Option<usize>,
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

pub fn inspect(path: &Path) -> Result<DocumentSummary, FormatError> {
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file).map_err(map_zip_err)?;
    let index = index_cbz(&mut archive)?;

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
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file).map_err(map_zip_err)?;
    let index = index_cbz(&mut archive)?;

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
