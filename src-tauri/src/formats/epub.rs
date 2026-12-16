//! Pure-Rust EPUB chapter reader using `zip` + `quick-xml`.
//!
//! Extracts chapter titles and plain paragraphs from OPF spine XHTML documents so
//! untrusted EPUB scripts/styles are never executed in the webview.

use crate::formats::security::{
    is_safe_archive_path, read_bounded, MAX_ARCHIVE_ENTRIES, MAX_TEXT_ENTRY_BYTES,
};
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use crate::metadata::comic_info::ComicInfo;
use quick_xml::events::Event;
use quick_xml::Reader;
use std::collections::HashMap;
use std::fs::File;
use std::path::Path;
use zip::ZipArchive;

struct EpubSpine {
    chapters: Vec<String>,
    title: Option<String>,
    creator: Option<String>,
    year: Option<i32>,
}

fn read_zip_entry_text(
    archive: &mut ZipArchive<File>,
    entry_path: &str,
) -> Result<String, FormatError> {
    let entry = archive
        .by_name(entry_path)
        .map_err(|e| FormatError::Corrupt(format!("missing EPUB entry `{entry_path}`: {e}")))?;
    if entry.encrypted() {
        return Err(FormatError::PasswordProtected);
    }
    let bytes = read_bounded(entry, MAX_TEXT_ENTRY_BYTES)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn resolve_relative(base_dir: &str, href: &str) -> String {
    let href_no_frag = href.split('#').next().unwrap_or(href);
    let combined = if base_dir.is_empty() {
        href_no_frag.to_string()
    } else {
        format!("{base_dir}/{href_no_frag}")
    };
    let mut parts: Vec<&str> = Vec::new();
    let normalized = combined.replace('\\', "/");
    for seg in normalized.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

fn parse_container_opf_path(xml: &str) -> Option<String> {
    let mut reader = Reader::from_str(xml);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e))
                if e.local_name().as_ref().eq_ignore_ascii_case("rootfile") =>
            {
                for attr in e.attributes().flatten() {
                    if attr
                        .key
                        .local_name()
                        .as_ref()
                        .eq_ignore_ascii_case("full-path")
                    {
                        if let Ok(val) = attr.normalized_value(quick_xml::XmlVersion::default()) {
                            return Some(val.into_owned());
                        }
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    None
}

fn resolve_general_ref(ref_event: &quick_xml::events::BytesRef<'_>) -> String {
    let raw = ref_event.xml10_content();
    let entity = format!("&{raw};");
    quick_xml::escape::unescape(&entity)
        .map(|c| c.into_owned())
        .unwrap_or(entity)
}

fn parse_opf(xml: &str, opf_path: &str) -> EpubSpine {
    let base_dir = opf_path.rsplit_once('/').map(|(dir, _)| dir).unwrap_or("");

    let mut manifest: HashMap<String, String> = HashMap::new();
    let mut spine_ids: Vec<String> = Vec::new();
    let mut title: Option<String> = None;
    let mut creator: Option<String> = None;
    let mut year: Option<i32> = None;
    let mut current_meta_tag: Option<String> = None;
    let mut meta_buf = String::new();

    let mut reader = Reader::from_str(xml);

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name().as_ref().to_ascii_lowercase();
                match name.as_str() {
                    "item" => {
                        let mut id = None;
                        let mut href = None;
                        for attr in e.attributes().flatten() {
                            match attr.key.local_name().as_ref() {
                                "id" => {
                                    id = attr
                                        .normalized_value(quick_xml::XmlVersion::default())
                                        .ok()
                                        .map(|v| v.into_owned())
                                }
                                "href" => {
                                    href = attr
                                        .normalized_value(quick_xml::XmlVersion::default())
                                        .ok()
                                        .map(|v| v.into_owned())
                                }
                                _ => {}
                            }
                        }
                        if let (Some(i), Some(h)) = (id, href) {
                            manifest.insert(i, resolve_relative(base_dir, &h));
                        }
                    }
                    "itemref" => {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref() == "idref" {
                                if let Ok(v) =
                                    attr.normalized_value(quick_xml::XmlVersion::default())
                                {
                                    spine_ids.push(v.into_owned());
                                }
                            }
                        }
                    }
                    "title" | "creator" | "date" => {
                        current_meta_tag = Some(name);
                        meta_buf.clear();
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let name = e.local_name().as_ref().to_ascii_lowercase();
                if name == "item" {
                    let mut id = None;
                    let mut href = None;
                    for attr in e.attributes().flatten() {
                        match attr.key.local_name().as_ref() {
                            "id" => {
                                id = attr
                                    .normalized_value(quick_xml::XmlVersion::default())
                                    .ok()
                                    .map(|v| v.into_owned())
                            }
                            "href" => {
                                href = attr
                                    .normalized_value(quick_xml::XmlVersion::default())
                                    .ok()
                                    .map(|v| v.into_owned())
                            }
                            _ => {}
                        }
                    }
                    if let (Some(i), Some(h)) = (id, href) {
                        manifest.insert(i, resolve_relative(base_dir, &h));
                    }
                } else if name == "itemref" {
                    for attr in e.attributes().flatten() {
                        if attr.key.local_name().as_ref() == "idref" {
                            if let Ok(v) = attr.normalized_value(quick_xml::XmlVersion::default()) {
                                spine_ids.push(v.into_owned());
                            }
                        }
                    }
                }
            }
            Ok(Event::Text(e)) if current_meta_tag.is_some() => {
                meta_buf.push_str(&e.xml10_content());
            }
            Ok(Event::GeneralRef(e)) if current_meta_tag.is_some() => {
                meta_buf.push_str(&resolve_general_ref(&e));
            }
            Ok(Event::End(_)) => {
                if let Some(tag) = current_meta_tag.take() {
                    let trimmed = meta_buf.trim();
                    if !trimmed.is_empty() {
                        match tag.as_str() {
                            "title" if title.is_none() => title = Some(trimmed.to_string()),
                            "creator" if creator.is_none() => creator = Some(trimmed.to_string()),
                            "date" if year.is_none() && trimmed.len() >= 4 => {
                                if let Ok(y) = trimmed[..4].parse::<i32>() {
                                    if (1800..=2200).contains(&y) {
                                        year = Some(y);
                                    }
                                }
                            }
                            _ => {}
                        }
                    }
                    meta_buf.clear();
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    let chapters = spine_ids
        .into_iter()
        .filter_map(|id| manifest.get(&id).cloned())
        .filter(|p| is_safe_archive_path(p))
        .collect();

    EpubSpine {
        chapters,
        title,
        creator,
        year,
    }
}

fn load_spine(archive: &mut ZipArchive<File>) -> Result<EpubSpine, FormatError> {
    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(FormatError::SecurityLimit(
            "EPUB archive contains too many entries".to_string(),
        ));
    }

    // Detect DRM / encryption.xml
    if archive.by_name("META-INF/encryption.xml").is_ok() {
        return Err(FormatError::PasswordProtected);
    }

    let container_xml = read_zip_entry_text(archive, "META-INF/container.xml")?;
    let opf_path = parse_container_opf_path(&container_xml)
        .ok_or_else(|| FormatError::Corrupt("EPUB container.xml missing OPF path".to_string()))?;

    if !is_safe_archive_path(&opf_path) {
        return Err(FormatError::SecurityLimit(
            "unsafe OPF path inside EPUB".to_string(),
        ));
    }

    let opf_xml = read_zip_entry_text(archive, &opf_path)?;
    let spine = parse_opf(&opf_xml, &opf_path);
    if spine.chapters.is_empty() {
        return Err(FormatError::EmptyDocument);
    }
    Ok(spine)
}

/// Converts an EPUB XHTML chapter into a safe title and list of plain-text paragraphs.
fn extract_xhtml_chapter(xhtml: &str, fallback_title: &str) -> (String, Vec<String>) {
    let mut reader = Reader::from_str(xhtml);
    let mut title: Option<String> = None;
    let mut paragraphs: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut skip_depth: usize = 0;
    let mut in_title = false;
    let mut in_heading = false;
    let mut heading_buf = String::new();

    let flush = |buf: &mut String, out: &mut Vec<String>| {
        let collapsed = buf.split_whitespace().collect::<Vec<_>>().join(" ");
        if !collapsed.is_empty() {
            out.push(collapsed);
        }
        buf.clear();
    };

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = e.local_name().as_ref().to_ascii_lowercase();
                match tag.as_str() {
                    "script" | "style" => {
                        skip_depth += 1;
                    }
                    "head" => {}
                    "title" => in_title = true,
                    "h1" | "h2" | "h3" => {
                        flush(&mut current, &mut paragraphs);
                        in_heading = true;
                        heading_buf.clear();
                    }
                    "p" | "div" | "li" | "blockquote" | "section" | "article" => {
                        flush(&mut current, &mut paragraphs);
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let tag = e.local_name().as_ref().to_ascii_lowercase();
                if tag == "br" || tag == "hr" {
                    flush(&mut current, &mut paragraphs);
                }
            }
            Ok(Event::End(e)) => {
                let tag = e.local_name().as_ref().to_ascii_lowercase();
                match tag.as_str() {
                    "script" | "style" => {
                        skip_depth = skip_depth.saturating_sub(1);
                    }
                    "title" => in_title = false,
                    "h1" | "h2" | "h3" => {
                        let h = heading_buf.split_whitespace().collect::<Vec<_>>().join(" ");
                        if !h.is_empty() {
                            if title.is_none() {
                                title = Some(h.clone());
                            }
                            paragraphs.push(h);
                        }
                        heading_buf.clear();
                        in_heading = false;
                    }
                    "p" | "div" | "li" | "blockquote" | "section" | "article" => {
                        flush(&mut current, &mut paragraphs);
                    }
                    _ => {}
                }
            }
            Ok(Event::Text(e)) => {
                if skip_depth > 0 {
                    continue;
                }
                let text = e.xml10_content();
                if in_title {
                    let t = text.trim();
                    if !t.is_empty() && title.is_none() {
                        title = Some(t.to_string());
                    }
                } else if in_heading {
                    heading_buf.push_str(&text);
                    heading_buf.push(' ');
                } else {
                    current.push_str(&text);
                    current.push(' ');
                }
            }
            Ok(Event::GeneralRef(e)) => {
                if skip_depth > 0 {
                    continue;
                }
                let resolved = resolve_general_ref(&e);
                if in_heading {
                    heading_buf.push_str(&resolved);
                } else if !in_title {
                    current.push_str(&resolved);
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }
    flush(&mut current, &mut paragraphs);

    if paragraphs.is_empty() {
        paragraphs.push("(Empty chapter)".to_string());
    }

    (
        title.unwrap_or_else(|| fallback_title.to_string()),
        paragraphs,
    )
}

pub fn inspect(path: &Path) -> Result<DocumentSummary, FormatError> {
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| FormatError::Corrupt(format!("invalid EPUB archive: {e}")))?;
    let spine = load_spine(&mut archive)?;

    let comic_info = if spine.title.is_some() || spine.creator.is_some() || spine.year.is_some() {
        Some(ComicInfo {
            title: spine.title,
            series: None,
            issue_number: None,
            year: spine.year,
            page_count: Some(spine.chapters.len() as u32),
            writer: spine.creator,
            penciller: None,
            summary: None,
            manga_rtl: false,
            page_ticks: Vec::new(),
        })
    } else {
        None
    };

    Ok(DocumentSummary {
        format: ComicFormat::Epub,
        page_count: spine.chapters.len(),
        comic_info,
        is_text_document: true,
    })
}

pub fn read_chapter(path: &Path, chapter_index: usize) -> Result<PageContent, FormatError> {
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| FormatError::Corrupt(format!("invalid EPUB archive: {e}")))?;
    let spine = load_spine(&mut archive)?;

    let chapter_path = spine
        .chapters
        .get(chapter_index)
        .ok_or(FormatError::PageOutOfRange)?;
    let xhtml = read_zip_entry_text(&mut archive, chapter_path)?;
    let fallback = format!("Chapter {}", chapter_index + 1);
    let (title, paragraphs) = extract_xhtml_chapter(&xhtml, &fallback);

    Ok(PageContent::TextChapter {
        title,
        paragraphs,
        chapter_index,
        total_chapters: spine.chapters.len(),
    })
}
