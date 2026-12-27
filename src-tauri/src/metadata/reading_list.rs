//! Safe, read-only ComicBookLover / ComicRack `.cbl` reading-list parser and matcher.
//!
//! Treats `.cbl` files strictly as untrusted XML:
//! - Enforces a 2 MiB file size cap and a 2,000 entry cap.
//! - Ignores `<!DOCTYPE>` declarations, processing instructions, and external/custom entities.
//! - Never guesses silently when matching issues: ambiguous or partial matches are returned as
//!   `uncertain` so the user can choose manually before saving.

use crate::db::ComicRecord;
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use std::path::Path;

/// Maximum `.cbl` payload size accepted (2 MiB).
pub const MAX_CBL_BYTES: usize = 2 * 1024 * 1024;
/// Maximum number of `<Book>` entries accepted in one reading list.
pub const MAX_CBL_ENTRIES: usize = 2_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CblBookEntry {
    pub series: String,
    pub number: Option<String>,
    pub volume: Option<String>,
    pub year: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedReadingList {
    pub name: String,
    pub books: Vec<CblBookEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CblCandidateDto {
    pub id: i64,
    pub title: String,
    pub series: Option<String>,
    pub issue_number: Option<String>,
    pub volume: Option<String>,
    pub year: Option<i32>,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CblPreviewItemDto {
    pub order_index: usize,
    pub series: String,
    pub number: Option<String>,
    pub volume: Option<String>,
    pub year: Option<i32>,
    /// `"matched"` (unique exact match), `"uncertain"` (multiple or partial), or `"missing"`.
    pub status: String,
    pub matched_comic_id: Option<i64>,
    pub candidates: Vec<CblCandidateDto>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CblImportPreviewDto {
    pub name: String,
    pub total_entries: usize,
    pub matched_count: usize,
    pub uncertain_count: usize,
    pub missing_count: usize,
    pub items: Vec<CblPreviewItemDto>,
}

/// Decodes only the 5 standard XML entities and numeric character references.
/// Custom or external entities are left inert so XXE payloads can never expand.
fn unescape_basic_xml(input: &str) -> String {
    if !input.contains('&') {
        return input.to_string();
    }
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let after_amp = &rest[amp + 1..];
        if let Some(semi) = after_amp.find(';') {
            let entity = &after_amp[..semi];
            let replaced = match entity {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                s if s.starts_with("#x") || s.starts_with("#X") => u32::from_str_radix(&s[2..], 16)
                    .ok()
                    .and_then(char::from_u32),
                s if s.starts_with('#') => s[1..].parse::<u32>().ok().and_then(char::from_u32),
                _ => None,
            };
            if let Some(ch) = replaced {
                out.push(ch);
            } else {
                // Unknown / external entity: keep inert literal instead of expanding.
                out.push('&');
                out.push_str(entity);
                out.push(';');
            }
            rest = &after_amp[semi + 1..];
        } else {
            out.push('&');
            rest = after_amp;
        }
    }
    out.push_str(rest);
    out
}

fn parse_year(raw: &str) -> Option<i32> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let y = trimmed.parse::<i32>().ok()?;
    (1800..=2200).contains(&y).then_some(y)
}

fn non_empty_trimmed(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

/// Parses a `.cbl` XML string strictly with size/entry caps and zero DTD/XXE expansion.
pub fn parse_cbl_xml(xml: &str, fallback_name: &str) -> Result<ParsedReadingList, String> {
    if xml.len() > MAX_CBL_BYTES {
        return Err(format!(
            "Reading list exceeds maximum allowed size ({} MiB).",
            MAX_CBL_BYTES / (1024 * 1024)
        ));
    }

    let mut reader = Reader::from_str(xml);
    let mut buf = Vec::new();
    let mut in_name = false;
    let mut in_books = false;
    let mut name_buf = String::new();
    let mut name: Option<String> = None;
    let mut books: Vec<CblBookEntry> = Vec::new();

    let parse_book_attrs = |e: &quick_xml::events::BytesStart<'_>| -> Option<CblBookEntry> {
        let mut series = String::new();
        let mut number: Option<String> = None;
        let mut volume: Option<String> = None;
        let mut year: Option<i32> = None;

        for attr in e.attributes().flatten() {
            let key = attr.key.as_ref().to_ascii_lowercase();
            let val = unescape_basic_xml(attr.value.as_ref());
            match key.as_str() {
                "series" => series = val.trim().to_string(),
                "number" => number = non_empty_trimmed(&val),
                "volume" => volume = non_empty_trimmed(&val),
                "year" => year = parse_year(&val),
                _ => {}
            }
        }
        if series.is_empty() {
            None
        } else {
            Some(CblBookEntry {
                series,
                number,
                volume,
                year,
            })
        }
    };

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                let tag = e.name().as_ref().to_ascii_lowercase();
                match tag.as_str() {
                    "name" if name.is_none() => {
                        in_name = true;
                        name_buf.clear();
                    }
                    "books" => in_books = true,
                    "book" if in_books => {
                        if let Some(entry) = parse_book_attrs(&e) {
                            if books.len() >= MAX_CBL_ENTRIES {
                                return Err(format!(
                                    "Reading list exceeds maximum allowed entries ({MAX_CBL_ENTRIES})."
                                ));
                            }
                            books.push(entry);
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(e)) => {
                let tag = e.name().as_ref().to_ascii_lowercase();
                if tag == "book" && in_books {
                    if let Some(entry) = parse_book_attrs(&e) {
                        if books.len() >= MAX_CBL_ENTRIES {
                            return Err(format!(
                                "Reading list exceeds maximum allowed entries ({MAX_CBL_ENTRIES})."
                            ));
                        }
                        books.push(entry);
                    }
                }
            }
            Ok(Event::Text(e)) if in_name => {
                name_buf.push_str(e.as_ref());
            }
            Ok(Event::GeneralRef(e)) if in_name => {
                let raw_ref = format!("&{};", e.as_ref());
                name_buf.push_str(&unescape_basic_xml(&raw_ref));
            }
            Ok(Event::End(e)) => {
                let tag = e.name().as_ref().to_ascii_lowercase();
                if tag == "name" {
                    if in_name {
                        if let Some(clean) = non_empty_trimmed(&name_buf) {
                            name = Some(clean);
                        }
                        in_name = false;
                    }
                } else if tag == "books" {
                    in_books = false;
                }
            }
            // Explicitly ignore DOCTYPE, processing instructions, comments, and entity refs.
            Ok(Event::DocType(_)) | Ok(Event::PI(_)) | Ok(Event::Comment(_)) => {}
            Ok(Event::Eof) => break,
            Err(err) => return Err(format!("Invalid .cbl XML: {err}")),
            _ => {}
        }
        buf.clear();
    }

    let resolved_name = name
        .or_else(|| non_empty_trimmed(fallback_name))
        .unwrap_or_else(|| "Imported Reading List".to_string());

    if books.is_empty() {
        return Err("Reading list contains no <Book> entries.".to_string());
    }

    Ok(ParsedReadingList {
        name: resolved_name,
        books,
    })
}

/// Reads a `.cbl` file from disk with a strict size limit before decoding.
pub fn parse_cbl_file(path: &Path) -> Result<ParsedReadingList, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("Cannot read reading list: {e}"))?;
    if !meta.is_file() {
        return Err("Selected reading list path is not a file.".to_string());
    }
    if meta.len() > MAX_CBL_BYTES as u64 {
        return Err(format!(
            "Reading list exceeds maximum allowed size ({} MiB).",
            MAX_CBL_BYTES / (1024 * 1024)
        ));
    }
    let bytes = std::fs::read(path).map_err(|e| format!("Failed to read reading list: {e}"))?;
    if bytes.len() > MAX_CBL_BYTES {
        return Err(format!(
            "Reading list exceeds maximum allowed size ({} MiB).",
            MAX_CBL_BYTES / (1024 * 1024)
        ));
    }
    let xml = String::from_utf8_lossy(&bytes);
    let fallback = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Imported Reading List");
    parse_cbl_xml(&xml, fallback)
}

pub fn normalize_series_name(raw: &str) -> String {
    let lowered = raw.to_lowercase();
    let stripped = lowered
        .trim()
        .strip_prefix("the ")
        .unwrap_or(lowered.trim());
    stripped
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn normalize_issue_number(raw: &str) -> String {
    let trimmed = raw.trim().trim_start_matches('#').trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if let Some((int_part, frac_part)) = trimmed.split_once('.') {
        if int_part.chars().all(|c| c.is_ascii_digit())
            && frac_part.chars().all(|c| c.is_ascii_digit())
        {
            let norm_int = int_part.trim_start_matches('0');
            let norm_int = if norm_int.is_empty() { "0" } else { norm_int };
            let norm_frac = frac_part.trim_end_matches('0');
            return if norm_frac.is_empty() {
                norm_int.to_string()
            } else {
                format!("{norm_int}.{norm_frac}")
            };
        }
    }
    if trimmed.chars().all(|c| c.is_ascii_digit()) {
        let norm = trimmed.trim_start_matches('0');
        if norm.is_empty() {
            "0".to_string()
        } else {
            norm.to_string()
        }
    } else {
        // Strip leading zeros from numeric prefixes on alphanumeric issue numbers (e.g. `01a` -> `1a`)
        let lowered = trimmed.to_ascii_lowercase();
        let digit_prefix_len = lowered.bytes().take_while(|b| b.is_ascii_digit()).count();
        if digit_prefix_len > 0 {
            let (digits, rest) = lowered.split_at(digit_prefix_len);
            let norm_digits = digits.trim_start_matches('0');
            let norm_digits = if norm_digits.is_empty() {
                "0"
            } else {
                norm_digits
            };
            format!("{norm_digits}{rest}")
        } else {
            lowered
        }
    }
}

fn to_candidate(c: &ComicRecord) -> CblCandidateDto {
    CblCandidateDto {
        id: c.id,
        title: c.title.clone(),
        series: c.series.clone(),
        issue_number: c.issue_number.clone(),
        volume: c.volume.clone(),
        year: c.year,
        path: c.path.clone(),
    }
}

fn volume_matches(comic_vol: Option<&str>, entry_vol: Option<&str>) -> bool {
    match (comic_vol, entry_vol) {
        (Some(cv), Some(ev)) => {
            let ncv = normalize_issue_number(cv);
            let nev = normalize_issue_number(ev);
            !ncv.is_empty() && ncv == nev
        }
        _ => false,
    }
}

/// Matches a parsed `.cbl` reading list against the user's library without guessing silently.
pub fn match_reading_list(list: &ParsedReadingList, comics: &[ComicRecord]) -> CblImportPreviewDto {
    struct IndexedComic<'a> {
        comic: &'a ComicRecord,
        norm_series: String,
        norm_title: String,
        norm_issue: String,
    }

    let indexed: Vec<IndexedComic<'_>> = comics
        .iter()
        .map(|c| IndexedComic {
            comic: c,
            norm_series: normalize_series_name(c.series.as_deref().unwrap_or("")),
            norm_title: normalize_series_name(&c.title),
            norm_issue: normalize_issue_number(c.issue_number.as_deref().unwrap_or("")),
        })
        .collect();

    let mut items = Vec::with_capacity(list.books.len());
    let mut matched_count = 0usize;
    let mut uncertain_count = 0usize;
    let mut missing_count = 0usize;

    for (order_index, entry) in list.books.iter().enumerate() {
        let target_series = normalize_series_name(&entry.series);
        let target_issue = normalize_issue_number(entry.number.as_deref().unwrap_or(""));

        let mut exact: Vec<&IndexedComic<'_>> = indexed
            .iter()
            .filter(|ic| {
                let series_ok = !target_series.is_empty()
                    && (ic.norm_series == target_series || ic.norm_title == target_series);
                let issue_ok = if target_issue.is_empty() {
                    ic.norm_issue.is_empty()
                } else {
                    ic.norm_issue == target_issue
                };
                series_ok && issue_ok
            })
            .collect();

        if exact.len() > 1 {
            if let Some(ref ev) = entry.volume {
                let by_vol: Vec<&IndexedComic<'_>> = exact
                    .iter()
                    .copied()
                    .filter(|ic| volume_matches(ic.comic.volume.as_deref(), Some(ev)))
                    .collect();
                if !by_vol.is_empty() {
                    exact = by_vol;
                }
            }
        }

        if exact.len() > 1 {
            if let Some(ey) = entry.year {
                let by_year: Vec<&IndexedComic<'_>> = exact
                    .iter()
                    .copied()
                    .filter(|ic| ic.comic.year == Some(ey))
                    .collect();
                if !by_year.is_empty() {
                    exact = by_year;
                }
            }
        }

        // Strict single exact match => matched ONLY if explicit volume/year don't contradict;
        // contradicting volume/year or multiple exact matches => uncertain (never guess silently).
        if exact.len() == 1 {
            let winner = exact[0].comic;
            let volume_conflicts = entry.volume.as_deref().is_some_and(|ev| {
                winner.volume.as_deref().is_some()
                    && !volume_matches(winner.volume.as_deref(), Some(ev))
            });
            let year_conflicts = entry
                .year
                .is_some_and(|ey| winner.year.is_some_and(|cy| cy != ey));
            if volume_conflicts || year_conflicts {
                uncertain_count += 1;
                items.push(CblPreviewItemDto {
                    order_index,
                    series: entry.series.clone(),
                    number: entry.number.clone(),
                    volume: entry.volume.clone(),
                    year: entry.year,
                    status: "uncertain".to_string(),
                    matched_comic_id: None,
                    candidates: vec![to_candidate(winner)],
                });
                continue;
            }
            matched_count += 1;
            items.push(CblPreviewItemDto {
                order_index,
                series: entry.series.clone(),
                number: entry.number.clone(),
                volume: entry.volume.clone(),
                year: entry.year,
                status: "matched".to_string(),
                matched_comic_id: Some(winner.id),
                candidates: vec![to_candidate(winner)],
            });
            continue;
        }

        if exact.len() > 1 {
            uncertain_count += 1;
            items.push(CblPreviewItemDto {
                order_index,
                series: entry.series.clone(),
                number: entry.number.clone(),
                volume: entry.volume.clone(),
                year: entry.year,
                status: "uncertain".to_string(),
                matched_comic_id: None,
                candidates: exact.iter().map(|ic| to_candidate(ic.comic)).collect(),
            });
            continue;
        }

        // Fallback: partial/fuzzy candidates are ALWAYS marked uncertain for manual selection.
        let partials: Vec<&IndexedComic<'_>> = indexed
            .iter()
            .filter(|ic| {
                if target_series.is_empty() {
                    return false;
                }
                let series_partial = ic.norm_series.contains(&target_series)
                    || target_series.contains(&ic.norm_series) && !ic.norm_series.is_empty()
                    || ic.norm_title.contains(&target_series);
                if !series_partial {
                    return false;
                }
                if target_issue.is_empty() {
                    true
                } else {
                    ic.norm_issue == target_issue || ic.norm_issue.is_empty()
                }
            })
            .take(12)
            .collect();

        if !partials.is_empty() {
            uncertain_count += 1;
            items.push(CblPreviewItemDto {
                order_index,
                series: entry.series.clone(),
                number: entry.number.clone(),
                volume: entry.volume.clone(),
                year: entry.year,
                status: "uncertain".to_string(),
                matched_comic_id: None,
                candidates: partials.iter().map(|ic| to_candidate(ic.comic)).collect(),
            });
        } else {
            missing_count += 1;
            items.push(CblPreviewItemDto {
                order_index,
                series: entry.series.clone(),
                number: entry.number.clone(),
                volume: entry.volume.clone(),
                year: entry.year,
                status: "missing".to_string(),
                matched_comic_id: None,
                candidates: Vec::new(),
            });
        }
    }

    CblImportPreviewDto {
        name: list.name.clone(),
        total_entries: items.len(),
        matched_count,
        uncertain_count,
        missing_count,
        items,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn comic(
        id: i64,
        title: &str,
        series: &str,
        issue: &str,
        volume: Option<&str>,
        year: Option<i32>,
    ) -> ComicRecord {
        ComicRecord {
            id,
            folder_id: Some(1),
            path: format!(r"C:\Comics\{title}.cbz"),
            file_name: format!("{title}.cbz"),
            format: "cbz".into(),
            file_size: 100,
            modified_time: 10,
            content_hash: format!("h{id}"),
            title: title.into(),
            series: Some(series.into()),
            issue_number: Some(issue.into()),
            volume: volume.map(str::to_string),
            year,
            writer: None,
            penciller: None,
            summary: None,
            page_count: 20,
            current_page: 0,
            read_status: "unread".into(),
            reading_direction: "ltr".into(),
            spread_offset: false,
            is_missing: false,
            error_message: None,
            cover_accent: None,
            cover_page_index: None,
            added_at: 1,
            last_read_at: None,
        }
    }

    #[test]
    fn preserves_order_and_classifies_matched_uncertain_missing() {
        let xml = r#"<?xml version="1.0"?>
        <ReadingList>
          <Name>Civil War &amp; Friends</Name>
          <Books>
            <Book Series="The Amazing Spider-Man" Number="001" Volume="2" Year="2006" />
            <Book Series="Saga" Number="2" Year="2012" />
            <Book Series="Batman" Number="5" />
            <Book Series="Unknown Series" Number="99" />
          </Books>
        </ReadingList>"#;

        let parsed = parse_cbl_xml(xml, "fallback").expect("parse");
        assert_eq!(parsed.name, "Civil War & Friends");
        assert_eq!(parsed.books.len(), 4);

        let library = vec![
            comic(
                1,
                "ASM #1 v1",
                "Amazing Spider-Man",
                "1",
                Some("1"),
                Some(1963),
            ),
            comic(
                2,
                "ASM #1 v2",
                "Amazing Spider-Man",
                "1",
                Some("2"),
                Some(2006),
            ),
            comic(3, "Saga #2", "Saga", "002", None, Some(2012)),
            comic(4, "Batman #5 (1940)", "Batman", "5", None, Some(1940)),
            comic(5, "Batman #5 (2011)", "Batman", "5", None, Some(2011)),
        ];

        let preview = match_reading_list(&parsed, &library);
        assert_eq!(preview.matched_count, 2);
        assert_eq!(preview.uncertain_count, 1);
        assert_eq!(preview.missing_count, 1);

        // Order preserved and volume disambiguates ASM #1
        assert_eq!(preview.items[0].order_index, 0);
        assert_eq!(preview.items[0].status, "matched");
        assert_eq!(preview.items[0].matched_comic_id, Some(2));

        // Leading-zero issue number normalizes cleanly
        assert_eq!(preview.items[1].order_index, 1);
        assert_eq!(preview.items[1].status, "matched");
        assert_eq!(preview.items[1].matched_comic_id, Some(3));

        // Two Batman #5 copies remain uncertain (never guesses silently)
        assert_eq!(preview.items[2].order_index, 2);
        assert_eq!(preview.items[2].status, "uncertain");
        assert_eq!(preview.items[2].matched_comic_id, None);
        assert_eq!(preview.items[2].candidates.len(), 2);

        // Missing stays missing
        assert_eq!(preview.items[3].order_index, 3);
        assert_eq!(preview.items[3].status, "missing");
        assert!(preview.items[3].candidates.is_empty());
    }

    #[test]
    fn ignores_xxe_doctype_and_custom_entities_safely() {
        let xxe = r#"<?xml version="1.0"?>
        <!DOCTYPE ReadingList [
          <!ENTITY secret SYSTEM "file:///etc/passwd">
        ]>
        <ReadingList>
          <Name>Safe &secret; List</Name>
          <Books>
            <Book Series="Test &secret;" Number="1" />
          </Books>
        </ReadingList>"#;

        let parsed = parse_cbl_xml(xxe, "fallback").expect("parse safely");
        assert!(parsed.name.contains("&secret;"));
        assert!(!parsed.name.contains("root:"));
        assert_eq!(parsed.books[0].series, "Test &secret;");
    }

    #[test]
    fn rejects_oversized_cbl_payload_and_too_many_entries() {
        let huge = "a".repeat(MAX_CBL_BYTES + 1);
        assert!(parse_cbl_xml(&huge, "huge").is_err());

        let mut many = String::from("<ReadingList><Name>Too Big</Name><Books>");
        for i in 0..=MAX_CBL_ENTRIES {
            many.push_str(&format!(r#"<Book Series="X" Number="{i}" />"#));
        }
        many.push_str("</Books></ReadingList>");
        assert!(parse_cbl_xml(&many, "many").is_err());
    }
}
