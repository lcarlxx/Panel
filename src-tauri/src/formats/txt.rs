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

    for raw_para in raw_paragraphs {
        for para in split_oversized_paragraph(&raw_para, CHARS_PER_PAGE) {
            let len = para.chars().count();
            if !current_page.is_empty() && current_chars + len > CHARS_PER_PAGE {
                pages.push(std::mem::take(&mut current_page));
                current_chars = 0;
            }
            current_chars += len;
            current_page.push(para);
        }
    }
    if !current_page.is_empty() {
        pages.push(current_page);
    }

    Ok(pages)
}

fn split_oversized_paragraph(para: &str, max_chars: usize) -> Vec<String> {
    if para.chars().count() <= max_chars {
        return vec![para.to_string()];
    }
    let mut chunks = Vec::new();
    let mut current = String::new();
    let mut current_len = 0usize;
    for word in para.split_whitespace() {
        let wlen = word.chars().count();
        let added = if current.is_empty() { wlen } else { wlen + 1 };
        if !current.is_empty() && current_len + added > max_chars {
            chunks.push(std::mem::take(&mut current));
            current_len = 0;
        }
        if !current.is_empty() {
            current.push(' ');
            current_len += 1;
        }
        if wlen > max_chars {
            let mut part = String::new();
            let mut plen = 0usize;
            for ch in word.chars() {
                part.push(ch);
                plen += 1;
                if plen >= max_chars {
                    chunks.push(std::mem::take(&mut part));
                    plen = 0;
                }
            }
            if !part.is_empty() {
                current = part;
                current_len = plen;
            }
        } else {
            current.push_str(word);
            current_len += wlen;
        }
    }
    if !current.is_empty() {
        chunks.push(current);
    }
    chunks
}

pub fn inspect(path: &Path) -> Result<DocumentSummary, FormatError> {
    let pages = read_text_pages(path)?;
    Ok(DocumentSummary {
        format: ComicFormat::Txt,
        page_count: pages.len(),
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
        html: None,
        chapter_index: page_index,
        total_chapters: total,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_single_giant_paragraph_across_multiple_pages() {
        let giant = "NoBlankLines ".repeat(1200);
        let chunks = split_oversized_paragraph(&giant, CHARS_PER_PAGE);
        assert!(
            chunks.len() > 2,
            "expected multiple chunks, got {}",
            chunks.len()
        );
        assert!(chunks.iter().all(|c| c.chars().count() <= CHARS_PER_PAGE));
    }
}
