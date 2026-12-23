//! Rich EPUB XHTML sanitizer, nested TOC parser (EPUB 3 `nav` + EPUB 2 `ncx`),
//! and MIME helper for local `panel://epub/:id/...` resources.

use crate::formats::epub::{percent_decode, resolve_relative, EpubMetadata};
use crate::formats::security::is_safe_archive_path;
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TocEntry {
    pub title: String,
    pub href: String,
    pub chapter_index: Option<usize>,
    pub fragment: Option<String>,
    pub children: Vec<TocEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpubBookInfo {
    pub metadata: EpubMetadata,
    pub toc: Vec<TocEntry>,
    pub chapter_titles: Vec<String>,
    pub chapter_lengths: Vec<usize>,
    pub is_fixed_layout: bool,
    pub writing_mode: Option<String>,
}

pub fn mime_for_epub_resource(path: &str) -> &'static str {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "css" => "text/css; charset=utf-8",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        _ => "application/octet-stream",
    }
}

fn escape_html_text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn escape_html_attr(s: &str) -> String {
    escape_html_text(s)
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn decode_css_escapes(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let chars: Vec<char> = raw.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '\\' && i + 1 < chars.len() {
            let mut j = i + 1;
            let mut hex = String::new();
            while j < chars.len() && hex.len() < 6 && chars[j].is_ascii_hexdigit() {
                hex.push(chars[j]);
                j += 1;
            }
            if !hex.is_empty() {
                if let Ok(cp) = u32::from_str_radix(&hex, 16) {
                    if let Some(ch) = char::from_u32(cp) {
                        out.push(ch);
                        if j < chars.len() && chars[j].is_ascii_whitespace() {
                            j += 1;
                        }
                        i = j;
                        continue;
                    }
                }
            }
            out.push(chars[i + 1]);
            i += 2;
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

fn sanitize_inline_style(raw: &str) -> Option<String> {
    let decoded = decode_css_escapes(raw).to_ascii_lowercase();
    let compact: String = decoded.chars().filter(|c| !c.is_whitespace()).collect();
    if compact.contains("expression(")
        || compact.contains("javascript:")
        || compact.contains("vbscript:")
        || compact.contains("http://")
        || compact.contains("https://")
        || compact.contains("file:")
        || compact.contains("data:")
        || compact.contains("//")
        || compact.contains("@import")
        || compact.contains("url(")
        || compact.contains("behavior:")
        || compact.contains("-moz-binding")
    {
        return None;
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn is_safe_raster_data_uri(lower: &str) -> bool {
    const ALLOWED: &[&str] = &[
        "data:image/png;base64,",
        "data:image/jpeg;base64,",
        "data:image/jpg;base64,",
        "data:image/webp;base64,",
        "data:image/gif;base64,",
        "data:image/avif;base64,",
    ];
    ALLOWED.iter().any(|prefix| lower.starts_with(prefix))
}

fn is_allowed_tag(tag: &str) -> bool {
    matches!(
        tag,
        "h1" | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "p"
            | "div"
            | "section"
            | "article"
            | "aside"
            | "header"
            | "footer"
            | "nav"
            | "main"
            | "blockquote"
            | "pre"
            | "code"
            | "em"
            | "strong"
            | "i"
            | "b"
            | "u"
            | "s"
            | "small"
            | "sup"
            | "sub"
            | "span"
            | "br"
            | "hr"
            | "ul"
            | "ol"
            | "li"
            | "dl"
            | "dt"
            | "dd"
            | "figure"
            | "figcaption"
            | "table"
            | "thead"
            | "tbody"
            | "tfoot"
            | "tr"
            | "th"
            | "td"
            | "caption"
            | "a"
            | "img"
            | "abbr"
            | "cite"
            | "q"
            | "mark"
            | "ruby"
            | "rt"
            | "rp"
            | "rb"
            | "rtc"
            | "svg"
            | "g"
            | "path"
            | "circle"
            | "ellipse"
            | "rect"
            | "line"
            | "polyline"
            | "polygon"
            | "text"
            | "tspan"
            | "defs"
            | "image"
            | "math"
            | "mrow"
            | "mi"
            | "mn"
            | "mo"
            | "msup"
            | "msub"
            | "msubsup"
            | "mfrac"
            | "msqrt"
            | "mroot"
            | "mtext"
            | "mspace"
            | "mtable"
            | "mtr"
            | "mtd"
            | "mover"
            | "munder"
            | "munderover"
            | "mfenced"
    )
}

fn is_void_tag(tag: &str) -> bool {
    matches!(tag, "br" | "hr" | "img")
}

/// Sanitizes an EPUB XHTML document body into safe HTML ready for the reader.
///
/// - Strips `<script>`, `<style>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, and `on*` handlers.
/// - Blocks remote `http://`/`https://` image/media loads.
/// - Rewrites local image `src` to `data-epub-src="<archive-path>"` for the frontend to resolve via `panel://epub/:id/...`.
/// - Rewrites internal links to `data-epub-chapter` + `data-epub-frag` (and `data-epub-noteref="1"` when appropriate).
/// - Rewrites external `https://`/`http://` links to `data-external-href` so clicks go through Panel's safe link handler.
pub fn sanitize_xhtml_to_html(
    xhtml: &str,
    chapter_path: &str,
    chapter_index_map: &HashMap<String, usize>,
) -> String {
    let base_dir = chapter_path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");

    let mut reader = Reader::from_str(xhtml);
    let mut out = String::with_capacity(xhtml.len().min(64 * 1024));
    let mut in_body = false;
    let mut saw_body = false;
    let mut skip_depth: usize = 0;

    let push_open_tag = |e: &quick_xml::events::BytesStart<'_>, empty: bool, dst: &mut String| {
        let tag = e.local_name().as_ref().to_ascii_lowercase();
        if !is_allowed_tag(&tag) {
            return;
        }
        dst.push('<');
        dst.push_str(&tag);

        let mut is_noteref = false;
        let mut raw_href: Option<String> = None;

        for attr in e.attributes().flatten() {
            let key_local = attr.key.local_name();
            let k = key_local.as_ref().to_ascii_lowercase();
            // Never allow event handlers
            if k.starts_with("on") {
                continue;
            }
            let Ok(val_cow) = attr.normalized_value(quick_xml::XmlVersion::default()) else {
                continue;
            };
            let val = val_cow.into_owned();

            if k == "type" && val.split_whitespace().any(|t| t == "noteref") {
                is_noteref = true;
            }
            if k == "role" && val.split_whitespace().any(|t| t == "doc-noteref") {
                is_noteref = true;
            }

            match (tag.as_str(), k.as_str()) {
                ("img", "src") | ("image", "href") => {
                    let lower = val.trim().to_ascii_lowercase();
                    if lower.starts_with("http://")
                        || lower.starts_with("https://")
                        || lower.starts_with("javascript:")
                        || lower.starts_with("//")
                    {
                        continue;
                    }
                    if lower.starts_with("data:") {
                        if is_safe_raster_data_uri(&lower) {
                            dst.push_str(&format!(" src=\"{}\"", escape_html_attr(&val)));
                        }
                        continue;
                    } else {
                        let resolved = resolve_relative(base_dir, &val);
                        if is_safe_archive_path(&resolved) {
                            dst.push_str(&format!(
                                " data-epub-src=\"{}\"",
                                escape_html_attr(&resolved)
                            ));
                        }
                    }
                }
                ("a", "href") => {
                    raw_href = Some(val);
                }
                (_, "id")
                | (_, "class")
                | (_, "dir")
                | (_, "lang")
                | (_, "alt")
                | (_, "title")
                | (_, "colspan")
                | (_, "rowspan")
                | (_, "scope")
                | (_, "viewbox")
                | (_, "width")
                | (_, "height")
                | (_, "d")
                | (_, "cx")
                | (_, "cy")
                | (_, "r")
                | (_, "rx")
                | (_, "ry")
                | (_, "x")
                | (_, "y")
                | (_, "x1")
                | (_, "y1")
                | (_, "x2")
                | (_, "y2")
                | (_, "points")
                | (_, "fill")
                | (_, "stroke")
                | (_, "stroke-width")
                | (_, "transform")
                | (_, "xmlns") => {
                    let attr_name = if k == "viewbox" {
                        "viewBox"
                    } else {
                        k.as_str()
                    };
                    dst.push_str(&format!(" {attr_name}=\"{}\"", escape_html_attr(&val)));
                }
                (_, "style") => {
                    if let Some(clean) = sanitize_inline_style(&val) {
                        dst.push_str(&format!(" style=\"{}\"", escape_html_attr(&clean)));
                    }
                }
                _ => {}
            }
        }

        if tag == "a" {
            if let Some(href) = raw_href {
                let trimmed = href.trim();
                let lower = trimmed.to_ascii_lowercase();
                if lower.starts_with("https://") {
                    dst.push_str(&format!(
                        " href=\"#\" data-external-href=\"{}\"",
                        escape_html_attr(trimmed)
                    ));
                } else if lower.starts_with("http://")
                    || lower.starts_with("//")
                    || lower.starts_with("data:")
                    || lower.starts_with("file:")
                    || lower.starts_with("javascript:")
                    || lower.starts_with("vbscript:")
                {
                    // Drop insecure / non-https / dangerous external schemes
                } else {
                    let (file_part, frag_part) = match trimmed.split_once('#') {
                        Some((f, fr)) => (f, Some(percent_decode(fr))),
                        None => (trimmed, None),
                    };
                    let target_path = if file_part.is_empty() {
                        chapter_path.to_string()
                    } else {
                        resolve_relative(base_dir, file_part)
                    };
                    if let Some(&ch_idx) = chapter_index_map.get(&target_path) {
                        dst.push_str(&format!(" href=\"#\" data-epub-chapter=\"{ch_idx}\""));
                    } else {
                        dst.push_str(" href=\"#\"");
                    }
                    if let Some(frag) = frag_part {
                        if !frag.is_empty() {
                            dst.push_str(&format!(
                                " data-epub-frag=\"{}\"",
                                escape_html_attr(&frag)
                            ));
                        }
                    }
                    if is_noteref {
                        dst.push_str(" data-epub-noteref=\"1\"");
                    }
                }
            }
        }

        if empty && is_void_tag(&tag) {
            dst.push_str(" />");
        } else if empty {
            dst.push_str("></");
            dst.push_str(&tag);
            dst.push('>');
        } else {
            dst.push('>');
        }
    };

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = e.local_name().as_ref().to_ascii_lowercase();
                if tag == "body" {
                    in_body = true;
                    saw_body = true;
                    continue;
                }
                if matches!(
                    tag.as_str(),
                    "head" | "script" | "style" | "iframe" | "object" | "embed" | "form"
                ) {
                    skip_depth += 1;
                    continue;
                }
                if skip_depth > 0 || (saw_body && !in_body) {
                    continue;
                }
                push_open_tag(&e, false, &mut out);
            }
            Ok(Event::Empty(e)) => {
                let tag = e.local_name().as_ref().to_ascii_lowercase();
                if skip_depth > 0 || (saw_body && !in_body) {
                    continue;
                }
                if matches!(
                    tag.as_str(),
                    "script" | "style" | "iframe" | "object" | "embed" | "meta" | "link" | "base"
                ) {
                    continue;
                }
                push_open_tag(&e, true, &mut out);
            }
            Ok(Event::End(e)) => {
                let tag = e.local_name().as_ref().to_ascii_lowercase();
                if tag == "body" {
                    in_body = false;
                    continue;
                }
                if matches!(
                    tag.as_str(),
                    "head" | "script" | "style" | "iframe" | "object" | "embed" | "form"
                ) {
                    skip_depth = skip_depth.saturating_sub(1);
                    continue;
                }
                if skip_depth > 0 || (saw_body && !in_body) {
                    continue;
                }
                if is_allowed_tag(&tag) && !is_void_tag(&tag) {
                    out.push_str("</");
                    out.push_str(&tag);
                    out.push('>');
                }
            }
            Ok(Event::Text(e)) => {
                if skip_depth > 0 || (saw_body && !in_body) {
                    continue;
                }
                out.push_str(&escape_html_text(&e.xml10_content()));
            }
            Ok(Event::GeneralRef(e)) => {
                if skip_depth > 0 || (saw_body && !in_body) {
                    continue;
                }
                let resolved = crate::formats::epub::resolve_general_ref_pub(&e);
                out.push_str(&escape_html_text(&resolved));
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    out.trim().to_string()
}

/// Parses an EPUB 3 `nav` XHTML document into nested `TocEntry` items.
pub fn parse_nav_toc(
    xml: &str,
    nav_path: &str,
    chapter_index_map: &HashMap<String, usize>,
) -> Vec<TocEntry> {
    let base_dir = nav_path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
    let mut reader = Reader::from_str(xml);
    let mut in_toc_nav = false;
    let mut nav_depth: usize = 0;
    let mut stack: Vec<TocEntry> = Vec::new();
    let mut roots: Vec<TocEntry> = Vec::new();
    let mut in_a = false;
    let mut current_href = String::new();
    let mut current_text = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = e.local_name().as_ref().to_ascii_lowercase();
                if tag == "nav" {
                    let mut is_toc = false;
                    for attr in e.attributes().flatten() {
                        let k = attr.key.local_name();
                        if k.as_ref().eq_ignore_ascii_case("type")
                            || k.as_ref().eq_ignore_ascii_case("role")
                        {
                            if let Ok(v) = attr.normalized_value(quick_xml::XmlVersion::default()) {
                                if v.split_whitespace().any(|t| t == "toc" || t == "doc-toc") {
                                    is_toc = true;
                                }
                            }
                        }
                    }
                    if is_toc {
                        in_toc_nav = true;
                        nav_depth = 1;
                    } else if in_toc_nav {
                        nav_depth += 1;
                    }
                } else if in_toc_nav {
                    if tag == "li" {
                        stack.push(TocEntry {
                            title: String::new(),
                            href: String::new(),
                            chapter_index: None,
                            fragment: None,
                            children: Vec::new(),
                        });
                    } else if tag == "a" {
                        in_a = true;
                        current_href.clear();
                        current_text.clear();
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref().eq_ignore_ascii_case("href") {
                                if let Ok(v) =
                                    attr.normalized_value(quick_xml::XmlVersion::default())
                                {
                                    current_href = v.into_owned();
                                }
                            }
                        }
                    }
                }
            }
            Ok(Event::End(e)) => {
                let tag = e.local_name().as_ref().to_ascii_lowercase();
                if in_toc_nav && tag == "nav" {
                    nav_depth = nav_depth.saturating_sub(1);
                    if nav_depth == 0 {
                        in_toc_nav = false;
                        if !roots.is_empty() {
                            break;
                        }
                    }
                } else if in_toc_nav && tag == "a" {
                    in_a = false;
                    if let Some(top) = stack.last_mut() {
                        if top.title.is_empty() {
                            top.title = current_text
                                .split_whitespace()
                                .collect::<Vec<_>>()
                                .join(" ");
                            let (file_part, frag_part) = match current_href.split_once('#') {
                                Some((f, fr)) => (f, Some(percent_decode(fr))),
                                None => (current_href.as_str(), None),
                            };
                            let resolved = resolve_relative(base_dir, file_part);
                            top.href = resolved.clone();
                            top.chapter_index = chapter_index_map.get(&resolved).copied();
                            top.fragment = frag_part.filter(|s| !s.is_empty());
                        }
                    }
                } else if in_toc_nav && tag == "li" {
                    if let Some(done) = stack.pop() {
                        if !done.title.is_empty() || !done.children.is_empty() {
                            if let Some(parent) = stack.last_mut() {
                                parent.children.push(done);
                            } else {
                                roots.push(done);
                            }
                        }
                    }
                }
            }
            Ok(Event::Text(e)) if in_a => {
                current_text.push_str(&e.xml10_content());
            }
            Ok(Event::GeneralRef(e)) if in_a => {
                current_text.push_str(&crate::formats::epub::resolve_general_ref_pub(&e));
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    roots
}

/// Parses an EPUB 2 `toc.ncx` document into nested `TocEntry` items.
pub fn parse_ncx_toc(
    xml: &str,
    ncx_path: &str,
    chapter_index_map: &HashMap<String, usize>,
) -> Vec<TocEntry> {
    let base_dir = ncx_path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
    let mut reader = Reader::from_str(xml);
    let mut stack: Vec<TocEntry> = Vec::new();
    let mut roots: Vec<TocEntry> = Vec::new();
    let mut in_text = false;
    let mut text_buf = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let tag = e.local_name().as_ref().to_ascii_lowercase();
                if tag == "navpoint" {
                    stack.push(TocEntry {
                        title: String::new(),
                        href: String::new(),
                        chapter_index: None,
                        fragment: None,
                        children: Vec::new(),
                    });
                } else if tag == "text" && !stack.is_empty() {
                    in_text = true;
                    text_buf.clear();
                } else if tag == "content" {
                    if let Some(top) = stack.last_mut() {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref().eq_ignore_ascii_case("src") {
                                if let Ok(v) =
                                    attr.normalized_value(quick_xml::XmlVersion::default())
                                {
                                    let (file_part, frag_part) = match v.split_once('#') {
                                        Some((f, fr)) => (f, Some(percent_decode(fr))),
                                        None => (v.as_ref(), None),
                                    };
                                    let resolved = resolve_relative(base_dir, file_part);
                                    top.href = resolved.clone();
                                    top.chapter_index = chapter_index_map.get(&resolved).copied();
                                    top.fragment = frag_part.filter(|s| !s.is_empty());
                                }
                            }
                        }
                    }
                }
            }
            Ok(Event::Empty(e)) => {
                let tag = e.local_name().as_ref().to_ascii_lowercase();
                if tag == "content" {
                    if let Some(top) = stack.last_mut() {
                        for attr in e.attributes().flatten() {
                            if attr.key.local_name().as_ref().eq_ignore_ascii_case("src") {
                                if let Ok(v) =
                                    attr.normalized_value(quick_xml::XmlVersion::default())
                                {
                                    let (file_part, frag_part) = match v.split_once('#') {
                                        Some((f, fr)) => (f, Some(percent_decode(fr))),
                                        None => (v.as_ref(), None),
                                    };
                                    let resolved = resolve_relative(base_dir, file_part);
                                    top.href = resolved.clone();
                                    top.chapter_index = chapter_index_map.get(&resolved).copied();
                                    top.fragment = frag_part.filter(|s| !s.is_empty());
                                }
                            }
                        }
                    }
                }
            }
            Ok(Event::Text(e)) if in_text => {
                text_buf.push_str(&e.xml10_content());
            }
            Ok(Event::GeneralRef(e)) if in_text => {
                text_buf.push_str(&crate::formats::epub::resolve_general_ref_pub(&e));
            }
            Ok(Event::End(e)) => {
                let tag = e.local_name().as_ref().to_ascii_lowercase();
                if tag == "text" && in_text {
                    in_text = false;
                    if let Some(top) = stack.last_mut() {
                        if top.title.is_empty() {
                            top.title = text_buf.split_whitespace().collect::<Vec<_>>().join(" ");
                        }
                    }
                } else if tag == "navpoint" {
                    if let Some(done) = stack.pop() {
                        if !done.title.is_empty() || !done.children.is_empty() {
                            if let Some(parent) = stack.last_mut() {
                                parent.children.push(done);
                            } else {
                                roots.push(done);
                            }
                        }
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
    }

    roots
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_scripts_handlers_and_remote_assets_while_preserving_rich_markup() {
        let mut map = HashMap::new();
        map.insert("OEBPS/ch2.xhtml".to_string(), 1);
        let xhtml = r#"<html><head><script>evil()</script></head><body>
          <h1 onclick="alert(1)">Title</h1>
          <p><em>Italic</em> and <strong>bold</strong> with <ruby>漢<rt>かん</rt></ruby></p>
          <math><msup><mi>x</mi><mn>2</mn></msup></math>
          <img src="images/pic.png" alt="ok"/>
          <img src="https://tracker.example/pixel.png" alt="blocked"/>
          <a href="ch2.xhtml#note1" epub:type="noteref">1</a>
          <a href="https://example.org">External</a>
        </body></html>"#;

        let html = sanitize_xhtml_to_html(xhtml, "OEBPS/ch1.xhtml", &map);
        assert!(!html.contains("evil()"));
        assert!(!html.contains("onclick"));
        assert!(!html.contains("tracker.example"));
        assert!(html.contains("<em>Italic</em>"));
        assert!(html.contains("<ruby>漢<rt>かん</rt></ruby>"));
        assert!(html.contains("<math><msup><mi>x</mi><mn>2</mn></msup></math>"));
        assert!(html.contains(r#"data-epub-src="OEBPS/images/pic.png""#));
        assert!(html.contains(r#"data-epub-chapter="1""#));
        assert!(html.contains(r#"data-epub-frag="note1""#));
        assert!(html.contains(r#"data-epub-noteref="1""#));
        assert!(html.contains(r#"data-external-href="https://example.org""#));
    }

    #[test]
    fn blocks_svg_data_uris_css_escapes_and_http_links() {
        let map = HashMap::new();
        let xhtml = r#"<html><body>
          <img src="data:image/svg+xml;base64,PHN2Zz4=" alt="bad"/>
          <img src="data:image/png;base64,iVBORw0KGgo=" alt="ok"/>
          <p style="background:url(//evil.example/p.png)">p1</p>
          <p style="background:url(file:///C:/Windows/win.ini)">p2</p>
          <p style="background:url(\68ttp://evil.example/p.png)">p3</p>
          <a href="http://insecure.example">badlink</a>
          <a href="https://safe.example">goodlink</a>
        </body></html>"#;
        let html = sanitize_xhtml_to_html(xhtml, "OEBPS/c.xhtml", &map);
        assert!(!html.contains("svg+xml"));
        assert!(html.contains("data:image/png;base64,iVBORw0KGgo="));
        assert!(!html.contains("evil.example"));
        assert!(!html.contains("win.ini"));
        assert!(!html.contains("insecure.example"));
        assert!(html.contains(r#"data-external-href="https://safe.example""#));
    }

    #[test]
    fn ignores_landmarks_nav_before_toc_nav() {
        let mut map = HashMap::new();
        map.insert("OEBPS/ch1.xhtml".to_string(), 0);
        map.insert("OEBPS/ch2.xhtml".to_string(), 1);
        let nav = r#"<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
          <nav epub:type="landmarks"><ol><li><a href="ch1.xhtml">Cover Landmark</a></li></ol></nav>
          <nav epub:type="toc"><ol><li><a href="ch1.xhtml">Real Chapter 1</a></li><li><a href="ch2.xhtml">Real Chapter 2</a></li></ol></nav>
        </body></html>"#;
        let toc = parse_nav_toc(nav, "OEBPS/nav.xhtml", &map);
        assert_eq!(toc.len(), 2);
        assert_eq!(toc[0].title, "Real Chapter 1");
        assert_eq!(toc[1].title, "Real Chapter 2");
    }

    #[test]
    fn parses_nested_epub3_nav_and_epub2_ncx_toc() {
        let mut map = HashMap::new();
        map.insert("OEBPS/ch1.xhtml".to_string(), 0);
        map.insert("OEBPS/ch2.xhtml".to_string(), 1);

        let nav = r#"<html xmlns:epub="http://www.idpf.org/2007/ops"><body>
          <nav epub:type="toc"><ol>
            <li><a href="ch1.xhtml">Part 1</a>
              <ol><li><a href="ch1.xhtml#s1">Section 1.1</a></li></ol>
            </li>
            <li><a href="ch2.xhtml">Part 2</a></li>
          </ol></nav>
        </body></html>"#;
        let nav_toc = parse_nav_toc(nav, "OEBPS/nav.xhtml", &map);
        assert_eq!(nav_toc.len(), 2);
        assert_eq!(nav_toc[0].title, "Part 1");
        assert_eq!(nav_toc[0].chapter_index, Some(0));
        assert_eq!(nav_toc[0].children.len(), 1);
        assert_eq!(nav_toc[0].children[0].fragment.as_deref(), Some("s1"));

        let ncx = r#"<ncx><navMap>
          <navPoint id="n1"><navLabel><text>Ch One</text></navLabel><content src="ch1.xhtml"/>
            <navPoint id="n1a"><navLabel><text>Sub</text></navLabel><content src="ch1.xhtml#a"/></navPoint>
          </navPoint>
        </navMap></ncx>"#;
        let ncx_toc = parse_ncx_toc(ncx, "OEBPS/toc.ncx", &map);
        assert_eq!(ncx_toc.len(), 1);
        assert_eq!(ncx_toc[0].title, "Ch One");
        assert_eq!(ncx_toc[0].children[0].title, "Sub");
        assert_eq!(ncx_toc[0].children[0].fragment.as_deref(), Some("a"));
    }
}
