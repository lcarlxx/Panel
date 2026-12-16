//! Plain-text (`.txt`) ebook reader with clean paragraph pagination.

use crate::formats::security::{read_bounded, MAX_TEXT_ENTRY_BYTES};
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use std::fs::File;
use std::path::Path;

const CHARS_PER_PAGE: usize = 3_200;

fn read_text_pages(path: &Path) -> Result<Vec<Vec<String>>, FormatError> {
    let file = File::open(path)?;
    let bytes = read_bounded(file, MAX_TEXT_ENTRY_BYTES)?;
    if bytes.is_empty() {
        return Err(FormatError::EmptyDocument);
    }

    // Handle UTF-16 LE/BE BOM or UTF-8 (with optional BOM)
    let text = if bytes.starts_with(&[0xFF, 0xFE]) {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16_lossy(&u16s)
    } else if bytes.starts_with(&[0xFE, 0xFF]) {
        let u16s: Vec<u16> = bytes[2..]
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16_lossy(&u16s)
    } else {
        let slice = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
        String::from_utf8_lossy(slice).into_owned()
    };

    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let raw_paragraphs: Vec<String> = normalized
        .split("\n\n")
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .collect();

    if raw_paragraphs.is_empty() {
        return Err(FormatError::EmptyDocument);
    }

    let mut pages: Vec<Vec<String>> = Vec::new();
    let mut current_page: Vec<String> = Vec::new();
    let mut current_chars = 0usize;

    for para in raw_paragraphs {
        let len = para.chars().count();
        if !current_page.is_empty() && current_chars + len > CHARS_PER_PAGE {
            pages.push(std::mem::take(&mut current_page));
            current_chars = 0;
        }
        current_chars += len;
        current_page.push(para);
    }
    if !current_page.is_empty() {
        pages.push(current_page);
    }

    Ok(pages)
}

pub fn inspect(path: &Path) -> Result<DocumentSummary, FormatError> {
    let pages = read_text_pages(path)?;
    Ok(DocumentSummary {
        format: ComicFormat::Txt,
        page_count: pages.len(),
        comic_info: None,
        is_text_document: true,
    })
}

pub fn read_page(path: &Path, page_index: usize) -> Result<PageContent, FormatError> {
    let pages = read_text_pages(path)?;
    let total = pages.len();
    let paragraphs = pages
        .into_iter()
        .nth(page_index)
        .ok_or(FormatError::PageOutOfRange)?;

    Ok(PageContent::TextChapter {
        title: format!("Page {} of {total}", page_index + 1),
        paragraphs,
        chapter_index: page_index,
        total_chapters: total,
    })
}
