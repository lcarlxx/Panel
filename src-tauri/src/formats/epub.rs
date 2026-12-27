//! Pure-Rust EPUB parser & chapter reader using `zip` + `quick-xml`.
//!
//! Extracts OPF metadata, cover image bytes, and chapter text safely without
//! executing untrusted EPUB scripts/styles in the webview.

use crate::formats::epub_rich::{
    mime_for_epub_resource, parse_nav_toc, parse_ncx_toc, sanitize_xhtml_to_html, EpubBookInfo,
};
use crate::formats::security::{
    is_safe_archive_path, read_bounded, MAX_ARCHIVE_ENTRIES, MAX_ARCHIVE_UNCOMPRESSED_BYTES,
    MAX_ENTRY_BYTES, MAX_TEXT_ENTRY_BYTES,
};
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::File;
use std::path::Path;
use zip::ZipArchive;

const IDPF_FONT_OBFUSCATION: &str = "http://www.idpf.org/2008/embedding";
const ADOBE_FONT_OBFUSCATION: &str = "http://ns.adobe.com/pdf/enc#RC";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpubMetadata {
    pub title: Option<String>,
    pub creator: Option<String>,
    pub language: Option<String>,
    pub description: Option<String>,
    pub series: Option<String>,
    pub year: Option<i32>,
    pub reading_direction: Option<String>,
    pub cover_path: Option<String>,
}

struct EpubSpine {
    chapters: Vec<String>,
    metadata: EpubMetadata,
    nav_path: Option<String>,
    ncx_path: Option<String>,
    is_fixed_layout: bool,
}

pub(crate) fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn read_zip_entry_text(
    archive: &mut ZipArchive<File>,
    entry_path: &str,
) -> Result<String, FormatError> {
    let bytes = read_zip_entry_bytes(archive, entry_path, MAX_TEXT_ENTRY_BYTES)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn read_zip_entry_bytes(
    archive: &mut ZipArchive<File>,
    entry_path: &str,
    max_bytes: usize,
) -> Result<Vec<u8>, FormatError> {
    if !is_safe_archive_path(entry_path) {
        return Err(FormatError::SecurityLimit(format!(
            "unsafe EPUB resource path: {entry_path}"
        )));
    }
    let entry = archive
        .by_name(entry_path)
        .map_err(|e| FormatError::Corrupt(format!("missing EPUB entry `{entry_path}`: {e}")))?;
    if entry.encrypted() {
        return Err(FormatError::PasswordProtected);
    }
    read_bounded(entry, max_bytes)
}

pub(crate) fn resolve_relative(base_dir: &str, href: &str) -> String {
    let href_no_frag = href.split('#').next().unwrap_or(href);
    let decoded = percent_decode(href_no_frag);
    let combined = if base_dir.is_empty() {
        decoded
    } else {
        format!("{base_dir}/{decoded}")
    };
    let normalized = combined.replace('\\', "/");
    // Preserve leading traversal segments so `is_safe_archive_path` rejects zip-slip paths.
    let mut parts: Vec<&str> = Vec::new();
    for seg in normalized.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if let Some(last) = parts.last() {
                    if *last != ".." {
                        parts.pop();
                    } else {
                        parts.push("..");
                    }
                } else {
                    parts.push("..");
                }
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
                            return Some(percent_decode(&val));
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

/// Returns `true` if `META-INF/encryption.xml` encrypts anything other than
/// standard IDPF/Adobe font obfuscation entries.
fn encryption_xml_has_drm(xml: &str) -> bool {
    let mut reader = Reader::from_str(xml);
    let mut in_encrypted_data = false;
    let mut current_alg: Option<String> = None;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name();
                let local = name.as_ref();
                if local.eq_ignore_ascii_case("EncryptedData") {
                    in_encrypted_data = true;
                    current_alg = None;
                } else if in_encrypted_data && local.eq_ignore_ascii_case("EncryptionMethod") {
                    for attr in e.attributes().flatten() {
                        if attr
                            .key
                            .local_name()
                            .as_ref()
                            .eq_ignore_ascii_case("Algorithm")
                        {
                            if let Ok(v) = attr.normalized_value(quick_xml::XmlVersion::default()) {
                                current_alg = Some(v.into_owned());
                            }
                        }
                    }
                }
            }
            Ok(Event::Empty(e)) => {
                let name = e.local_name();
                let local = name.as_ref();
                if in_encrypted_data && local.eq_ignore_ascii_case("EncryptionMethod") {
                    for attr in e.attributes().flatten() {
                        if attr
                            .key
                            .local_name()
                            .as_ref()
                            .eq_ignore_ascii_case("Algorithm")
                        {
                            if let Ok(v) = attr.normalized_value(quick_xml::XmlVersion::default()) {
                                current_alg = Some(v.into_owned());
                            }
                        }
                    }
                }
            }
            Ok(Event::End(e))
                if e.local_name()
                    .as_ref()
                    .eq_ignore_ascii_case("EncryptedData") =>
            {
                let is_font_obfuscation = matches!(
                    current_alg.as_deref(),
                    Some(IDPF_FONT_OBFUSCATION) | Some(ADOBE_FONT_OBFUSCATION)
                );
                if !is_font_obfuscation {
                    return true;
                }
                in_encrypted_data = false;
                current_alg = None;
            }
            Ok(Event::Eof) => break,
            Err(_) => return true,
            _ => {}
        }
    }
    false
}

pub(crate) fn resolve_general_ref_pub(ref_event: &quick_xml::events::BytesRef<'_>) -> String {
    resolve_general_ref(ref_event)
}

fn resolve_general_ref(ref_event: &quick_xml::events::BytesRef<'_>) -> String {
    let raw = ref_event.xml10_content();
    match raw.as_ref() {
        "nbsp" => return "\u{00A0}".to_string(),
        "mdash" => return "—".to_string(),
        "ndash" => return "–".to_string(),
        "hellip" => return "…".to_string(),
        "lsquo" => return "‘".to_string(),
        "rsquo" => return "’".to_string(),
        "ldquo" => return "“".to_string(),
        "rdquo" => return "”".to_string(),
        "copy" => return "©".to_string(),
        "reg" => return "®".to_string(),
        "trade" => return "™".to_string(),
        _ => {}
    }
    let entity = format!("&{raw};");
    quick_xml::escape::unescape(&entity)
        .map(|c| c.into_owned())
        .unwrap_or(entity)
}

fn is_raster_image_path(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".png")
        || lower.ends_with(".webp")
        || lower.ends_with(".gif")
        || lower.ends_with(".bmp")
}

fn extract_first_image_from_xhtml(xhtml: &str, xhtml_path: &str) -> Option<String> {
    let base_dir = xhtml_path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
    let mut reader = Reader::from_str(xhtml);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                let tag = e.local_name().as_ref().to_ascii_lowercase();
                if tag == "img" || tag == "image" {
                    for attr in e.attributes().flatten() {
                        let k = attr.key.local_name().as_ref().to_ascii_lowercase();
                        if (tag == "img" && k == "src") || (tag == "image" && k == "href") {
                            if let Ok(v) = attr.normalized_value(quick_xml::XmlVersion::default()) {
                                let resolved = resolve_relative(base_dir, &v);
                                if is_safe_archive_path(&resolved)
                                    && is_raster_image_path(&resolved)
                                {
                                    return Some(resolved);
                                }
                            }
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

fn parse_manifest_item(
    e: &quick_xml::events::BytesStart<'_>,
    base_dir: &str,
) -> Option<(String, String, bool, bool)> {
    let mut id = None;
    let mut href = None;
    let mut is_cover_image = false;
    let mut is_nav = false;
    for attr in e.attributes().flatten() {
        let key = attr.key.local_name();
        let k = key.as_ref();
        if k.eq_ignore_ascii_case("id") {
            id = attr
                .normalized_value(quick_xml::XmlVersion::default())
                .ok()
                .map(|v| v.into_owned());
        } else if k.eq_ignore_ascii_case("href") {
            href = attr
                .normalized_value(quick_xml::XmlVersion::default())
                .ok()
                .map(|v| v.into_owned());
        } else if k.eq_ignore_ascii_case("properties") {
            if let Ok(v) = attr.normalized_value(quick_xml::XmlVersion::default()) {
                for tok in v.split_whitespace() {
                    if tok == "cover-image" {
                        is_cover_image = true;
                    } else if tok == "nav" {
                        is_nav = true;
                    }
                }
            }
        }
    }
    match (id, href) {
        (Some(i), Some(h)) => Some((i, resolve_relative(base_dir, &h), is_cover_image, is_nav)),
        _ => None,
    }
}

fn parse_opf(xml: &str, opf_path: &str) -> EpubSpine {
    let base_dir = opf_path.rsplit_once('/').map(|(dir, _)| dir).unwrap_or("");

    let mut manifest: HashMap<String, String> = HashMap::new();
    let mut spine_ids: Vec<String> = Vec::new();
    let mut cover_id_meta: Option<String> = None;
    let mut cover_prop_path: Option<String> = None;
    let mut nav_path: Option<String> = None;
    let mut spine_toc_id: Option<String> = None;
    let mut is_fixed_layout = false;
    let mut metadata = EpubMetadata::default();
    let mut current_meta_tag: Option<String> = None;
    let mut meta_buf = String::new();

    let mut reader = Reader::from_str(xml);

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name().as_ref().to_ascii_lowercase();
                match name.as_str() {
                    "item" => {
                        if let Some((id, resolved, is_cover, is_nav)) =
                            parse_manifest_item(&e, base_dir)
                        {
                            if is_cover
                                && cover_prop_path.is_none()
                                && is_safe_archive_path(&resolved)
                            {
                                cover_prop_path = Some(resolved.clone());
                            }
                            if is_nav && nav_path.is_none() && is_safe_archive_path(&resolved) {
                                nav_path = Some(resolved.clone());
                            }
                            manifest.insert(id, resolved);
                        }
                    }
                    "itemref" => {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref().eq_ignore_ascii_case("idref") {
                                if let Ok(v) =
                                    attr.normalized_value(quick_xml::XmlVersion::default())
                                {
                                    spine_ids.push(v.into_owned());
                                }
                            }
                        }
                    }
                    "spine" => {
                        for attr in e.attributes().flatten() {
                            let k = attr.key.local_name();
                            if k.as_ref()
                                .eq_ignore_ascii_case("page-progression-direction")
                            {
                                if let Ok(v) =
                                    attr.normalized_value(quick_xml::XmlVersion::default())
                                {
                                    let dir = v.trim().to_ascii_lowercase();
                                    if dir == "rtl" || dir == "ltr" {
                                        metadata.reading_direction = Some(dir);
                                    }
                                }
                            } else if k.as_ref().eq_ignore_ascii_case("toc") {
                                if let Ok(v) =
                                    attr.normalized_value(quick_xml::XmlVersion::default())
                                {
                                    spine_toc_id = Some(v.into_owned());
                                }
                            }
                        }
                    }
                    "meta" => {
                        let mut meta_name = None;
                        let mut meta_content = None;
                        let mut meta_prop = None;
                        for attr in e.attributes().flatten() {
                            let key = attr.key.local_name();
                            let k = key.as_ref();
                            if k.eq_ignore_ascii_case("name") {
                                meta_name = attr
                                    .normalized_value(quick_xml::XmlVersion::default())
                                    .ok()
                                    .map(|v| v.into_owned());
                            } else if k.eq_ignore_ascii_case("content") {
                                meta_content = attr
                                    .normalized_value(quick_xml::XmlVersion::default())
                                    .ok()
                                    .map(|v| v.into_owned());
                            } else if k.eq_ignore_ascii_case("property") {
                                meta_prop = attr
                                    .normalized_value(quick_xml::XmlVersion::default())
                                    .ok()
                                    .map(|v| v.into_owned());
                            }
                        }
                        if meta_name.as_deref() == Some("cover") {
                            cover_id_meta = meta_content;
                        } else if meta_name.as_deref() == Some("calibre:series")
                            && metadata.series.is_none()
                        {
                            metadata.series = meta_content.filter(|s| !s.trim().is_empty());
                        } else if meta_prop.as_deref() == Some("belongs-to-collection") {
                            current_meta_tag = Some("series".to_string());
                            meta_buf.clear();
                        } else if meta_prop.as_deref() == Some("rendition:layout") {
                            current_meta_tag = Some("rendition_layout".to_string());
                            meta_buf.clear();
                        }
                    }
                    "title" | "creator" | "date" | "language" | "description" => {
                        current_meta_tag = Some(name);
                        meta_buf.clear();
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let name = e.local_name().as_ref().to_ascii_lowercase();
                if name == "item" {
                    if let Some((id, resolved, is_cover, is_nav)) =
                        parse_manifest_item(&e, base_dir)
                    {
                        if is_cover && cover_prop_path.is_none() && is_safe_archive_path(&resolved)
                        {
                            cover_prop_path = Some(resolved.clone());
                        }
                        if is_nav && nav_path.is_none() && is_safe_archive_path(&resolved) {
                            nav_path = Some(resolved.clone());
                        }
                        manifest.insert(id, resolved);
                    }
                } else if name == "itemref" {
                    for attr in e.attributes().flatten() {
                        if attr.key.local_name().as_ref().eq_ignore_ascii_case("idref") {
                            if let Ok(v) = attr.normalized_value(quick_xml::XmlVersion::default()) {
                                spine_ids.push(v.into_owned());
                            }
                        }
                    }
                } else if name == "meta" {
                    let mut meta_name = None;
                    let mut meta_content = None;
                    for attr in e.attributes().flatten() {
                        let key = attr.key.local_name();
                        let k = key.as_ref();
                        if k.eq_ignore_ascii_case("name") {
                            meta_name = attr
                                .normalized_value(quick_xml::XmlVersion::default())
                                .ok()
                                .map(|v| v.into_owned());
                        } else if k.eq_ignore_ascii_case("content") {
                            meta_content = attr
                                .normalized_value(quick_xml::XmlVersion::default())
                                .ok()
                                .map(|v| v.into_owned());
                        }
                    }
                    if meta_name.as_deref() == Some("cover") {
                        cover_id_meta = meta_content;
                    } else if meta_name.as_deref() == Some("calibre:series")
                        && metadata.series.is_none()
                    {
                        metadata.series = meta_content.filter(|s| !s.trim().is_empty());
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
                            "title" if metadata.title.is_none() => {
                                metadata.title = Some(trimmed.to_string())
                            }
                            "creator" if metadata.creator.is_none() => {
                                metadata.creator = Some(trimmed.to_string())
                            }
                            "language" if metadata.language.is_none() => {
                                metadata.language = Some(trimmed.to_string())
                            }
                            "description" if metadata.description.is_none() => {
                                metadata.description = Some(trimmed.to_string())
                            }
                            "series" if metadata.series.is_none() => {
                                metadata.series = Some(trimmed.to_string())
                            }
                            "rendition_layout" if trimmed.eq_ignore_ascii_case("pre-paginated") => {
                                is_fixed_layout = true;
                            }
                            "date" if metadata.year.is_none() => {
                                if let Some(prefix) = trimmed.get(..4) {
                                    if let Ok(y) = prefix.parse::<i32>() {
                                        if (1800..=2200).contains(&y) {
                                            metadata.year = Some(y);
                                        }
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

    metadata.cover_path = cover_prop_path
        .or_else(|| {
            cover_id_meta.as_deref().and_then(|meta_val| {
                manifest
                    .get(meta_val)
                    .cloned()
                    .or_else(|| {
                        let needle = meta_val.to_ascii_lowercase();
                        manifest
                            .values()
                            .find(|p| {
                                let lower = p.to_ascii_lowercase();
                                is_raster_image_path(&lower)
                                    && (lower == needle || lower.ends_with(&format!("/{needle}")))
                            })
                            .cloned()
                    })
                    .filter(|p| is_safe_archive_path(p))
            })
        })
        .or_else(|| {
            manifest
                .iter()
                .find(|(id, p)| {
                    if !is_safe_archive_path(p) || !is_raster_image_path(p) {
                        return false;
                    }
                    let id_low = id.to_ascii_lowercase();
                    let fname = p.rsplit('/').next().unwrap_or(p).to_ascii_lowercase();
                    id_low == "cover"
                        || id_low == "cover-image"
                        || id_low.contains("cover")
                        || fname.starts_with("cover.")
                        || fname.contains("cover")
                })
                .map(|(_, p)| p.clone())
        });

    let ncx_path = spine_toc_id
        .and_then(|id| manifest.get(&id).cloned())
        .filter(|p| is_safe_archive_path(p));

    let chapters = spine_ids
        .into_iter()
        .filter_map(|id| manifest.get(&id).cloned())
        .filter(|p| is_safe_archive_path(p))
        .collect();

    EpubSpine {
        chapters,
        metadata,
        nav_path,
        ncx_path,
        is_fixed_layout,
    }
}

fn load_spine(archive: &mut ZipArchive<File>) -> Result<EpubSpine, FormatError> {
    if archive.len() > MAX_ARCHIVE_ENTRIES {
        return Err(FormatError::SecurityLimit(
            "EPUB archive contains too many entries".to_string(),
        ));
    }

    // Check total declared uncompressed bytes (zip-bomb defense)
    let mut total_uncompressed: u64 = 0;
    for i in 0..archive.len() {
        if let Ok(entry) = archive.by_index_raw(i) {
            total_uncompressed = total_uncompressed.saturating_add(entry.size());
            if total_uncompressed > MAX_ARCHIVE_UNCOMPRESSED_BYTES {
                return Err(FormatError::SecurityLimit(
                    "EPUB archive uncompressed size exceeds safety limit".to_string(),
                ));
            }
        }
    }

    // Distinguish actual DRM from standard IDPF/Adobe embedded-font obfuscation.
    let has_drm = match archive.by_name("META-INF/encryption.xml") {
        Ok(entry) => {
            if entry.encrypted() {
                true
            } else {
                let bytes = read_bounded(entry, MAX_TEXT_ENTRY_BYTES)?;
                let xml = String::from_utf8_lossy(&bytes);
                encryption_xml_has_drm(&xml)
            }
        }
        Err(_) => false,
    };
    if has_drm {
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
                } else {
                    current.push_str(&text);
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

pub fn extract_metadata(path: &Path) -> Result<EpubMetadata, FormatError> {
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| FormatError::Corrupt(format!("invalid EPUB archive: {e}")))?;
    let spine = load_spine(&mut archive)?;
    Ok(spine.metadata)
}

pub fn extract_cover(path: &Path) -> Result<Vec<u8>, FormatError> {
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| FormatError::Corrupt(format!("invalid EPUB archive: {e}")))?;
    let spine = load_spine(&mut archive)?;

    if let Some(ref cover_path) = spine.metadata.cover_path {
        if is_raster_image_path(cover_path) {
            if let Ok(bytes) = read_zip_entry_bytes(&mut archive, cover_path, MAX_ENTRY_BYTES) {
                return Ok(bytes);
            }
        } else if let Ok(xhtml) = read_zip_entry_text(&mut archive, cover_path) {
            // Some EPUB2 files point `<meta name="cover">` to a cover.xhtml wrapper page.
            if let Some(img_path) = extract_first_image_from_xhtml(&xhtml, cover_path) {
                if let Ok(bytes) = read_zip_entry_bytes(&mut archive, &img_path, MAX_ENTRY_BYTES) {
                    return Ok(bytes);
                }
            }
        }
    }

    // Fallback: inspect the first spine chapter (often a cover XHTML wrapper) for its cover image.
    if let Some(first_ch) = spine.chapters.first() {
        if let Ok(xhtml) = read_zip_entry_text(&mut archive, first_ch) {
            if let Some(img_path) = extract_first_image_from_xhtml(&xhtml, first_ch) {
                if let Ok(bytes) = read_zip_entry_bytes(&mut archive, &img_path, MAX_ENTRY_BYTES) {
                    return Ok(bytes);
                }
            }
        }
    }

    Err(FormatError::UnsupportedFormat)
}

pub fn inspect(path: &Path) -> Result<DocumentSummary, FormatError> {
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| FormatError::Corrupt(format!("invalid EPUB archive: {e}")))?;
    let spine = load_spine(&mut archive)?;

    Ok(DocumentSummary {
        format: ComicFormat::Epub,
        page_count: spine.chapters.len(),
        is_text_document: true,
    })
}

pub fn read_resource(path: &Path, resource_path: &str) -> Result<(Vec<u8>, String), FormatError> {
    let decoded = percent_decode(resource_path);
    if !is_safe_archive_path(&decoded) {
        return Err(FormatError::SecurityLimit(
            "unsafe EPUB resource path".to_string(),
        ));
    }
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| FormatError::Corrupt(format!("invalid EPUB archive: {e}")))?;
    let bytes = read_zip_entry_bytes(&mut archive, &decoded, MAX_ENTRY_BYTES)?;
    let mime = mime_for_epub_resource(&decoded).to_string();
    Ok((bytes, mime))
}

pub fn read_book_info(path: &Path) -> Result<EpubBookInfo, FormatError> {
    let file = File::open(path)?;
    let mut archive = ZipArchive::new(file)
        .map_err(|e| FormatError::Corrupt(format!("invalid EPUB archive: {e}")))?;
    let spine = load_spine(&mut archive)?;

    let chapter_index_map: HashMap<String, usize> = spine
        .chapters
        .iter()
        .enumerate()
        .map(|(i, p)| (p.clone(), i))
        .collect();

    let mut toc = Vec::new();
    if let Some(ref nav) = spine.nav_path {
        if let Ok(nav_xml) = read_zip_entry_text(&mut archive, nav) {
            toc = parse_nav_toc(&nav_xml, nav, &chapter_index_map);
        }
    }
    if toc.is_empty() {
        if let Some(ref ncx) = spine.ncx_path {
            if let Ok(ncx_xml) = read_zip_entry_text(&mut archive, ncx) {
                toc = parse_ncx_toc(&ncx_xml, ncx, &chapter_index_map);
            }
        }
    }

    let mut chapter_titles = Vec::with_capacity(spine.chapters.len());
    let mut chapter_lengths = Vec::with_capacity(spine.chapters.len());
    for (idx, ch_path) in spine.chapters.iter().enumerate() {
        let size = archive
            .by_name(ch_path)
            .map(|e| usize::try_from(e.size()).unwrap_or(1024))
            .unwrap_or(1024);
        chapter_lengths.push(size.max(1));
        chapter_titles.push(format!("Chapter {}", idx + 1));
    }

    Ok(EpubBookInfo {
        metadata: spine.metadata,
        toc,
        chapter_titles,
        chapter_lengths,
        is_fixed_layout: spine.is_fixed_layout,
        writing_mode: None,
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
    let xhtml = match read_zip_entry_text(&mut archive, chapter_path) {
        Ok(content) => content,
        Err(FormatError::PasswordProtected) => return Err(FormatError::PasswordProtected),
        Err(FormatError::SecurityLimit(msg)) => return Err(FormatError::SecurityLimit(msg)),
        Err(_) => {
            return Ok(PageContent::TextChapter {
                title: format!("Chapter {}", chapter_index + 1),
                paragraphs: vec!["(Unable to read this chapter entry.)".to_string()],
                html: None,
                chapter_index,
                total_chapters: spine.chapters.len(),
            });
        }
    };
    let chapter_index_map: HashMap<String, usize> = spine
        .chapters
        .iter()
        .enumerate()
        .map(|(i, p)| (p.clone(), i))
        .collect();
    let fallback = format!("Chapter {}", chapter_index + 1);
    let (title, paragraphs) = extract_xhtml_chapter(&xhtml, &fallback);
    let sanitized_html = sanitize_xhtml_to_html(&xhtml, chapter_path, &chapter_index_map);

    Ok(PageContent::TextChapter {
        title,
        paragraphs,
        html: if sanitized_html.is_empty() {
            None
        } else {
            Some(sanitized_html)
        },
        chapter_index,
        total_chapters: spine.chapters.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn build_epub(entries: &[(&str, &[u8])]) -> (std::path::PathBuf, std::path::PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "panel_epub_unit_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("time")
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).expect("mkdir");
        let path = dir.join("test.epub");
        let file = File::create(&path).expect("create epub");
        let mut w = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default();
        for (name, data) in entries {
            w.start_file(*name, opts).expect("start_file");
            w.write_all(data).expect("write_all");
        }
        w.finish().expect("finish");
        (dir, path)
    }

    #[test]
    fn allows_font_obfuscation_but_blocks_real_drm() {
        let font_only = r#"<?xml version="1.0"?>
        <encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#">
            <EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/>
          </EncryptedData>
          <EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#">
            <EncryptionMethod Algorithm="http://ns.adobe.com/pdf/enc#RC"/>
          </EncryptedData>
        </encryption>"#;
        assert!(!encryption_xml_has_drm(font_only));

        let real_drm = r#"<?xml version="1.0"?>
        <encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
          <EncryptedData xmlns="http://www.w3.org/2001/04/xmlenc#">
            <EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
          </EncryptedData>
        </encryption>"#;
        assert!(encryption_xml_has_drm(real_drm));

        // Malformed encryption.xml fails closed (treats as DRM)
        assert!(encryption_xml_has_drm("<encryption><EncryptedData"));
    }

    #[test]
    fn percent_decodes_paths_and_blocks_encoded_traversal() {
        assert_eq!(
            resolve_relative("OEBPS", "My%20Chapter.xhtml"),
            "OEBPS/My Chapter.xhtml"
        );
        let traversal = resolve_relative("OEBPS", "..%2F..%2Fsecret.xml");
        assert!(!is_safe_archive_path(&traversal));
    }

    #[test]
    fn extracts_opf_metadata_and_reads_percent_encoded_chapters() {
        let container = br#"<?xml version="1.0"?>
        <container version="1.0"><rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles></container>"#;
        let opf = br#"<?xml version="1.0"?>
        <package xmlns="http://www.idpf.org/2007/opf">
          <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:title>Dune &amp; Stars</dc:title>
            <dc:creator>Frank Example</dc:creator>
            <dc:language>en</dc:language>
            <dc:description>A desert epic.</dc:description>
            <dc:date>1965-08-01</dc:date>
            <meta property="belongs-to-collection">Chronicles</meta>
          </metadata>
          <manifest>
            <item id="cov" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>
            <item id="c1" href="Chapter%201.xhtml" media-type="application/xhtml+xml"/>
          </manifest>
          <spine page-progression-direction="rtl">
            <itemref idref="c1"/>
          </spine>
        </package>"#;
        let ch1 = br#"<html><body><h1>One</h1><p>Hello&mdash;world&nbsp;!</p></body></html>"#;

        let (dir, path) = build_epub(&[
            ("META-INF/container.xml", container),
            ("OEBPS/content.opf", opf),
            ("OEBPS/cover.jpg", b"fakejpg"),
            ("OEBPS/Chapter 1.xhtml", ch1),
        ]);

        let meta = extract_metadata(&path).expect("metadata");
        assert_eq!(meta.title.as_deref(), Some("Dune & Stars"));
        assert_eq!(meta.creator.as_deref(), Some("Frank Example"));
        assert_eq!(meta.language.as_deref(), Some("en"));
        assert_eq!(meta.description.as_deref(), Some("A desert epic."));
        assert_eq!(meta.series.as_deref(), Some("Chronicles"));
        assert_eq!(meta.year, Some(1965));
        assert_eq!(meta.reading_direction.as_deref(), Some("rtl"));
        assert_eq!(meta.cover_path.as_deref(), Some("OEBPS/cover.jpg"));

        let cover = extract_cover(&path).expect("cover");
        assert_eq!(cover, b"fakejpg");

        match read_chapter(&path, 0).expect("read ch1") {
            PageContent::TextChapter {
                title, paragraphs, ..
            } => {
                assert_eq!(title, "One");
                assert!(paragraphs.iter().any(|p| p.contains("Hello—world")));
            }
            _ => panic!("expected text chapter"),
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn degrades_gracefully_when_chapter_entry_missing() {
        let container = br#"<?xml version="1.0"?>
        <container version="1.0"><rootfiles>
          <rootfile full-path="content.opf"/>
        </rootfiles></container>"#;
        let opf = br#"<?xml version="1.0"?>
        <package><metadata/><manifest>
          <item id="c1" href="missing.xhtml"/>
        </manifest><spine><itemref idref="c1"/></spine></package>"#;

        let (dir, path) =
            build_epub(&[("META-INF/container.xml", container), ("content.opf", opf)]);

        match read_chapter(&path, 0).expect("should degrade gracefully") {
            PageContent::TextChapter { paragraphs, .. } => {
                assert!(paragraphs[0].contains("Unable to read"));
            }
            _ => panic!("expected text chapter"),
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn extracts_cover_from_xhtml_wrapper_and_filename_fallback() {
        let container = br#"<?xml version="1.0"?>
        <container version="1.0"><rootfiles>
          <rootfile full-path="OEBPS/content.opf"/>
        </rootfiles></container>"#;
        let opf = br#"<?xml version="1.0"?>
        <package>
          <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:title>Wrapper Cover Book</dc:title>
          </metadata>
          <manifest>
            <item id="p1" href="text/titlepage.xhtml" media-type="application/xhtml+xml"/>
            <item id="img1" href="images/front_art.png" media-type="image/png"/>
          </manifest>
          <spine><itemref idref="p1"/></spine>
        </package>"#;
        let titlepage = br#"<html xmlns="http://www.w3.org/1999/xhtml">
          <body><svg><image xlink:href="../images/front_art.png"/></svg></body>
        </html>"#;

        let (dir, path) = build_epub(&[
            ("META-INF/container.xml", container),
            ("OEBPS/content.opf", opf),
            ("OEBPS/text/titlepage.xhtml", titlepage),
            ("OEBPS/images/front_art.png", b"fakepng"),
        ]);

        let cover = extract_cover(&path).expect("fallback cover from first spine xhtml");
        assert_eq!(cover, b"fakepng");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
