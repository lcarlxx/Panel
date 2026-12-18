use crate::formats::security::{
    is_safe_archive_path, validate_and_probe_image, MAX_ARCHIVE_ENTRIES,
    MAX_ARCHIVE_UNCOMPRESSED_BYTES, MAX_ENTRY_BYTES,
};
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use crate::metadata::natural_sort::{is_supported_image_entry, natural_cmp};
use sevenz_rust2::{ArchiveReader, Password};
use std::path::Path;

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
    let reader = ArchiveReader::open(path, Password::empty()).map_err(map_7z_err)?;
    let index = index_cb7(&reader)?;

    if index.images.is_empty() {
        return Err(FormatError::EmptyDocument);
    }

    Ok(DocumentSummary {
        format: ComicFormat::Cb7,
        page_count: index.images.len(),
        is_text_document: false,
    })
}

pub fn read_page(path: &Path, page_index: usize) -> Result<PageContent, FormatError> {
    let mut reader = ArchiveReader::open(path, Password::empty()).map_err(map_7z_err)?;
    let index = index_cb7(&reader)?;

    let (target_name, declared_size) = index
        .images
        .get(page_index)
        .ok_or(FormatError::PageOutOfRange)?;

    if *declared_size > MAX_ENTRY_BYTES as u64 {
        return Err(FormatError::SecurityLimit(
            "CB7 page exceeds maximum allowed entry size".to_string(),
        ));
    }

    let bytes = reader.read_file(target_name).map_err(map_7z_err)?;
    if bytes.len() > MAX_ENTRY_BYTES {
        return Err(FormatError::SecurityLimit(
            "CB7 page exceeds maximum allowed entry size".to_string(),
        ));
    }
    let (w, h, mime_type) = validate_and_probe_image(&bytes)?;

    Ok(PageContent::Image {
        bytes,
        mime_type,
        width: Some(w),
        height: Some(h),
    })
}
