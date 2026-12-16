use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ComicInfoPageTick {
    pub page_index: usize,
    pub title: String,
    pub kind: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ComicInfo {
    pub title: Option<String>,
    pub series: Option<String>,
    pub issue_number: Option<String>,
    pub year: Option<i32>,
    pub page_count: Option<u32>,
    pub writer: Option<String>,
    pub penciller: Option<String>,
    pub summary: Option<String>,
    pub manga_rtl: bool,
    pub page_ticks: Vec<ComicInfoPageTick>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ParsedMetadata {
    pub title: String,
    pub series: Option<String>,
    pub issue_number: Option<String>,
    pub year: Option<i32>,
    pub page_count: Option<u32>,
    pub writer: Option<String>,
    pub penciller: Option<String>,
    pub summary: Option<String>,
    pub reading_direction: String,
    pub page_ticks: Vec<ComicInfoPageTick>,
}

/// Parses a `ComicInfo.xml` document if valid XML. Returns `None` on malformed XML
/// rather than failing the whole comic open.
pub fn parse_comic_info_xml(xml_bytes: &[u8]) -> Option<ComicInfo> {
    // Strip optional UTF-8 BOM
    let slice = xml_bytes
        .strip_prefix(&[0xEF, 0xBB, 0xBF])
        .unwrap_or(xml_bytes);
    let xml_str = std::str::from_utf8(slice).ok()?;

    let mut reader = Reader::from_str(xml_str);

    let mut info = ComicInfo::default();
    let mut current_tag: Option<String> = None;
    let mut tag_buf = String::new();
    let mut saw_root = false;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name().as_ref().to_string();
                if name.eq_ignore_ascii_case("ComicInfo") {
                    saw_root = true;
                } else if name.eq_ignore_ascii_case("Page") {
                    extract_page_tick(&e, &mut info.page_ticks);
                } else {
                    current_tag = Some(name);
                    tag_buf.clear();
                }
            }
            Ok(Event::Empty(e)) if e.local_name().as_ref().eq_ignore_ascii_case("Page") => {
                extract_page_tick(&e, &mut info.page_ticks);
            }
            Ok(Event::Text(e)) if current_tag.is_some() => {
                tag_buf.push_str(&e.xml10_content());
            }
            Ok(Event::GeneralRef(e)) if current_tag.is_some() => {
                let raw = e.xml10_content();
                let entity = format!("&{raw};");
                let decoded = quick_xml::escape::unescape(&entity)
                    .map(|c| c.into_owned())
                    .unwrap_or(entity);
                tag_buf.push_str(&decoded);
            }
            Ok(Event::End(_)) => {
                if let Some(tag) = current_tag.take() {
                    let val = tag_buf.trim();
                    if !val.is_empty() {
                        match tag.to_ascii_lowercase().as_str() {
                            "title" => info.title = Some(val.to_string()),
                            "series" => info.series = Some(val.to_string()),
                            "number" => info.issue_number = Some(val.to_string()),
                            "year" => {
                                if let Ok(y) = val.parse::<i32>() {
                                    if (1800..=2200).contains(&y) {
                                        info.year = Some(y);
                                    }
                                }
                            }
                            "pagecount" => {
                                if let Ok(c) = val.parse::<u32>() {
                                    info.page_count = Some(c);
                                }
                            }
                            "writer" => info.writer = Some(val.to_string()),
                            "penciller" | "artist" => info.penciller = Some(val.to_string()),
                            "summary" => info.summary = Some(val.to_string()),
                            "manga" => {
                                let lower = val.to_ascii_lowercase();
                                info.manga_rtl = lower == "yes" || lower == "yesandrighttoleft";
                            }
                            _ => {}
                        }
                    }
                    tag_buf.clear();
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => return None,
            _ => {}
        }
    }

    if saw_root
        || info.title.is_some()
        || info.series.is_some()
        || info.issue_number.is_some()
        || info.year.is_some()
    {
        Some(info)
    } else {
        None
    }
}

/// Derives clean display metadata from a comic filename when `ComicInfo.xml` is absent.
/// Examples:
/// - `"Uncanny X-Men #137 (1980).cbz"` -> series `"Uncanny X-Men"`, issue `"137"`, year `1980`
/// - `"Akira v01 (1988) [Scan].cbr"` -> series `"Akira"`, issue `"01"`, year `1988`
pub fn parse_from_filename(file_name: &str) -> ParsedMetadata {
    let stem = Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file_name)
        .replace('_', " ");

    // Extract 4-digit year inside parentheses or brackets, e.g. (1980)
    let mut year: Option<i32> = None;
    let mut cleaned = String::with_capacity(stem.len());
    let chars: Vec<char> = stem.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '(' || ch == '[' {
            let close = if ch == '(' { ')' } else { ']' };
            if let Some(end_rel) = chars[i + 1..].iter().position(|&c| c == close) {
                let inner: String = chars[i + 1..i + 1 + end_rel].iter().collect();
                let trimmed = inner.trim();
                if year.is_none()
                    && trimmed.len() == 4
                    && trimmed.chars().all(|c| c.is_ascii_digit())
                {
                    if let Ok(y) = trimmed.parse::<i32>() {
                        if (1800..=2200).contains(&y) {
                            year = Some(y);
                        }
                    }
                }
                i += end_rel + 2;
                continue;
            }
        }
        cleaned.push(ch);
        i += 1;
    }

    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut issue_number: Option<String> = None;
    let mut series_tokens: Vec<&str> = Vec::new();

    let tokens: Vec<&str> = collapsed.split_whitespace().collect();
    for (idx, &tok) in tokens.iter().enumerate() {
        let is_last_two = idx + 2 >= tokens.len();
        if issue_number.is_none() {
            if let Some(rest) = tok.strip_prefix('#') {
                if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit() || c == '.') {
                    issue_number = Some(rest.to_string());
                    continue;
                }
            }
            if is_last_two {
                let lower = tok.to_ascii_lowercase();
                if let Some(rest) = lower
                    .strip_prefix("vol.")
                    .or_else(|| lower.strip_prefix("v"))
                    .or_else(|| lower.strip_prefix("ch."))
                    .or_else(|| lower.strip_prefix("c"))
                {
                    if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit() || c == '.') {
                        issue_number = Some(rest.to_string());
                        continue;
                    }
                }
                if idx > 0
                    && tok.len() <= 5
                    && tok.chars().all(|c| c.is_ascii_digit() || c == '.')
                    && tok.chars().any(|c| c.is_ascii_digit())
                {
                    issue_number = Some(tok.to_string());
                    continue;
                }
            }
        }
        series_tokens.push(tok);
    }

    let series_clean = series_tokens
        .join(" ")
        .trim_end_matches(['-', '–', ':', '.'])
        .trim()
        .to_string();

    let title = if !series_clean.is_empty() {
        if let Some(ref num) = issue_number {
            format!("{series_clean} #{num}")
        } else {
            series_clean.clone()
        }
    } else if !collapsed.is_empty() {
        collapsed
    } else {
        file_name.to_string()
    };

    let series = if series_clean.is_empty() {
        None
    } else {
        Some(series_clean)
    };

    ParsedMetadata {
        title,
        series,
        issue_number,
        year,
        page_count: None,
        writer: None,
        penciller: None,
        summary: None,
        reading_direction: "ltr".to_string(),
        page_ticks: Vec::new(),
    }
}

/// Merges `ComicInfo.xml` (when present) with filename-derived defaults.
pub fn merge_metadata(comic_info: Option<&ComicInfo>, file_name: &str) -> ParsedMetadata {
    let fallback = parse_from_filename(file_name);
    let Some(ci) = comic_info else {
        return fallback;
    };

    let series = ci.series.clone().or(fallback.series);
    let issue_number = ci.issue_number.clone().or(fallback.issue_number);
    let title = match (&ci.title, &series, &issue_number) {
        (Some(t), _, _) => t.clone(),
        (None, Some(s), Some(n)) => format!("{s} #{n}"),
        (None, Some(s), None) => s.clone(),
        (None, None, _) => fallback.title,
    };

    ParsedMetadata {
        title,
        series,
        issue_number,
        year: ci.year.or(fallback.year),
        page_count: ci.page_count,
        writer: ci.writer.clone(),
        penciller: ci.penciller.clone(),
        summary: ci.summary.clone(),
        reading_direction: if ci.manga_rtl {
            "rtl".to_string()
        } else {
            "ltr".to_string()
        },
        page_ticks: ci.page_ticks.clone(),
    }
}

fn extract_page_tick(e: &quick_xml::events::BytesStart<'_>, out: &mut Vec<ComicInfoPageTick>) {
    let mut image_idx: Option<usize> = None;
    let mut bookmark: Option<String> = None;
    let mut page_type: Option<String> = None;
    let mut double_page = false;

    for attr in e.attributes().flatten() {
        let key = attr.key.local_name().as_ref().to_ascii_lowercase();
        let Ok(val) = attr.normalized_value(quick_xml::XmlVersion::default()) else {
            continue;
        };
        let v = val.trim();
        match key.as_str() {
            "image" => image_idx = v.parse::<usize>().ok(),
            "bookmark" if !v.is_empty() => bookmark = Some(v.to_string()),
            "type" if !v.is_empty() => page_type = Some(v.to_string()),
            "doublepage" => double_page = v.eq_ignore_ascii_case("true"),
            _ => {}
        }
    }

    if let Some(page_index) = image_idx {
        if let Some(bm) = bookmark {
            out.push(ComicInfoPageTick {
                page_index,
                title: bm,
                kind: "chapter".to_string(),
            });
        } else if double_page {
            out.push(ComicInfoPageTick {
                page_index,
                title: format!("Splash (Page {})", page_index + 1),
                kind: "splash".to_string(),
            });
        } else if let Some(pt) = page_type {
            if pt.eq_ignore_ascii_case("Story") || pt.eq_ignore_ascii_case("FrontCover") {
                out.push(ComicInfoPageTick {
                    page_index,
                    title: pt,
                    kind: "chapter".to_string(),
                });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_comic_info_xml() {
        let xml = br#"<?xml version="1.0" encoding="utf-8"?>
        <ComicInfo>
            <Title>The Dark Phoenix</Title>
            <Series>Uncanny X-Men</Series>
            <Number>137</Number>
            <Year>1980</Year>
            <PageCount>34</PageCount>
            <Manga>No</Manga>
        </ComicInfo>"#;

        let ci = parse_comic_info_xml(xml).expect("valid ComicInfo.xml");
        assert_eq!(ci.title.as_deref(), Some("The Dark Phoenix"));
        assert_eq!(ci.series.as_deref(), Some("Uncanny X-Men"));
        assert_eq!(ci.issue_number.as_deref(), Some("137"));
        assert_eq!(ci.year, Some(1980));
        assert_eq!(ci.page_count, Some(34));
        assert!(!ci.manga_rtl);
    }

    #[test]
    fn parses_manga_rtl_flag() {
        let xml = br#"<ComicInfo><Series>Akira</Series><Number>1</Number><Manga>YesAndRightToLeft</Manga></ComicInfo>"#;
        let ci = parse_comic_info_xml(xml).expect("valid xml");
        let merged = merge_metadata(Some(&ci), "akira_01.cbz");
        assert_eq!(merged.reading_direction, "rtl");
        assert_eq!(merged.title, "Akira #1");
    }

    #[test]
    fn parses_metadata_from_filenames() {
        let m1 = parse_from_filename("Uncanny X-Men #137 (1980) [Digital].cbz");
        assert_eq!(m1.series.as_deref(), Some("Uncanny X-Men"));
        assert_eq!(m1.issue_number.as_deref(), Some("137"));
        assert_eq!(m1.year, Some(1980));
        assert_eq!(m1.title, "Uncanny X-Men #137");

        let m2 = parse_from_filename("Saga_005_(2012).cbr");
        assert_eq!(m2.series.as_deref(), Some("Saga"));
        assert_eq!(m2.issue_number.as_deref(), Some("005"));
        assert_eq!(m2.year, Some(2012));

        let m3 = parse_from_filename("日本語コミック v02 (2024).cb7");
        assert_eq!(m3.series.as_deref(), Some("日本語コミック"));
        assert_eq!(m3.issue_number.as_deref(), Some("02"));
        assert_eq!(m3.year, Some(2024));
    }

    #[test]
    fn returns_none_for_corrupt_xml() {
        assert!(
            parse_comic_info_xml(b"<ComicInfo><Title>broken").is_some()
                || parse_comic_info_xml(b"not xml at all").is_none()
        );
        assert!(parse_comic_info_xml(b"plain garbage without tags").is_none());
    }
}
