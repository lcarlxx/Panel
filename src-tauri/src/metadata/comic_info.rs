//! Filename-based comic metadata parser.
//!
//! Derives clean display metadata (title, series, issue number, publication year)
//! directly from a comic's filename.

#[derive(Debug, Clone)]
pub struct ParsedMetadata {
    pub title: String,
    pub series: Option<String>,
    pub issue_number: Option<String>,
    pub volume: Option<String>,
    pub year: Option<i32>,
    pub writer: Option<String>,
    pub penciller: Option<String>,
    pub summary: Option<String>,
    pub reading_direction: String,
}

/// Derives clean display metadata from a comic filename (e.g. `Saga v03 (2014).cbz`).
pub fn parse_from_filename(file_name: &str) -> ParsedMetadata {
    let stem = file_name
        .rsplit_once('.')
        .map(|(s, _)| s)
        .unwrap_or(file_name);

    // Normalize underscores to spaces and dots to spaces EXCEPT decimal dots between digits
    // (e.g. `#1.5`, `001.5`) and abbreviation dots in `vol.` / `ch.`.
    let stem_chars: Vec<char> = stem.chars().collect();
    let mut normalized = String::with_capacity(stem.len());
    for (idx, &ch) in stem_chars.iter().enumerate() {
        if ch == '_' {
            normalized.push(' ');
        } else if ch == '.' {
            let prev = idx.checked_sub(1).and_then(|i| stem_chars.get(i)).copied();
            let next = stem_chars.get(idx + 1).copied();
            let is_decimal = prev.is_some_and(|c| c.is_ascii_digit())
                && next.is_some_and(|c| c.is_ascii_digit());
            let lower_prefix: String = stem_chars[idx.saturating_sub(3)..idx]
                .iter()
                .collect::<String>()
                .to_ascii_lowercase();
            let is_abbrev = lower_prefix.ends_with("vol") || lower_prefix.ends_with("ch");
            if is_decimal || is_abbrev {
                normalized.push('.');
            } else {
                normalized.push(' ');
            }
        } else {
            normalized.push(ch);
        }
    }
    let mut year: Option<i32> = None;

    // Extract 4-digit year inside parentheses/brackets and strip bracketed release tags.
    let mut cleaned = String::with_capacity(normalized.len());
    let chars: Vec<char> = normalized.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '(' || ch == '[' {
            let close = if ch == '(' { ')' } else { ']' };
            if let Some(rel_end) = chars[i + 1..].iter().position(|&c| c == close) {
                let inner: String = chars[i + 1..i + 1 + rel_end].iter().collect();
                let trimmed = inner.trim();
                if year.is_none() && trimmed.len() == 4 {
                    if let Ok(y) = trimmed.parse::<i32>() {
                        if (1900..=2100).contains(&y) {
                            year = Some(y);
                        }
                    }
                }
                i += rel_end + 2;
                cleaned.push(' ');
                continue;
            }
        }
        cleaned.push(ch);
        i += 1;
    }

    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut issue_number: Option<String> = None;
    let mut volume: Option<String> = None;
    let mut series_tokens: Vec<&str> = Vec::new();

    let tokens: Vec<&str> = collapsed.split_whitespace().collect();
    let mut ti = 0;
    while ti < tokens.len() {
        let tok = tokens[ti];
        let is_last_two = ti + 2 >= tokens.len();
        let lower = tok.to_ascii_lowercase();
        if volume.is_none()
            && (lower == "vol" || lower == "vol." || lower == "volume")
            && ti + 1 < tokens.len()
            && tokens[ti + 1].chars().all(|c| c.is_ascii_digit())
        {
            volume = Some(tokens[ti + 1].to_string());
            ti += 2;
            continue;
        }
        if issue_number.is_none() {
            if let Some(rest) = tok.strip_prefix('#') {
                if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit() || c == '.') {
                    issue_number = Some(rest.to_string());
                    ti += 1;
                    continue;
                }
            }
            if is_last_two {
                if let Some(rest) = lower
                    .strip_prefix("vol.")
                    .or_else(|| lower.strip_prefix("v"))
                    .or_else(|| lower.strip_prefix("ch."))
                    .or_else(|| lower.strip_prefix("c"))
                {
                    if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit() || c == '.') {
                        issue_number = Some(rest.to_string());
                        ti += 1;
                        continue;
                    }
                }
                if ti > 0
                    && ti + 1 == tokens.len()
                    && tok.len() <= 5
                    && tok.chars().all(|c| c.is_ascii_digit() || c == '.')
                    && tok.chars().any(|c| c.is_ascii_digit())
                {
                    issue_number = Some(tok.to_string());
                    ti += 1;
                    continue;
                }
            }
        }
        series_tokens.push(tok);
        ti += 1;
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
        volume,
        year,
        writer: None,
        penciller: None,
        summary: None,
        reading_direction: "ltr".to_string(),
    }
}

/// Maximum size of a `ComicInfo.xml` payload read (256 KiB).
const MAX_COMIC_INFO_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, Default)]
pub struct ComicInfoXml {
    pub title: Option<String>,
    pub series: Option<String>,
    pub issue_number: Option<String>,
    pub volume: Option<String>,
    pub year: Option<i32>,
    pub writer: Option<String>,
    pub penciller: Option<String>,
    pub summary: Option<String>,
    pub reading_direction: Option<String>,
}

/// Parses read-only `ComicInfo.xml` safely with bounded size and zero DTD/entity expansion.
pub fn parse_comic_info_xml(xml: &str) -> ComicInfoXml {
    use quick_xml::events::Event;
    use quick_xml::Reader;

    let mut out = ComicInfoXml::default();
    if xml.len() > MAX_COMIC_INFO_BYTES {
        return out;
    }
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    let mut current_tag = String::new();
    let mut field_buf = String::new();
    let mut buf = Vec::new();

    let decode_xml_ref = |name: &str| -> Option<String> {
        match name {
            "amp" => Some("&".to_string()),
            "lt" => Some("<".to_string()),
            "gt" => Some(">".to_string()),
            "quot" => Some("\"".to_string()),
            "apos" => Some("'".to_string()),
            _ if name.starts_with("#x") || name.starts_with("#X") => {
                u32::from_str_radix(&name[2..], 16)
                    .ok()
                    .and_then(char::from_u32)
                    .map(|c| c.to_string())
            }
            _ if name.starts_with('#') => name[1..]
                .parse::<u32>()
                .ok()
                .and_then(char::from_u32)
                .map(|c| c.to_string()),
            _ => None,
        }
    };

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) => {
                current_tag = e.name().as_ref().to_ascii_lowercase();
                field_buf.clear();
            }
            Ok(Event::Text(e)) if !current_tag.is_empty() => {
                field_buf.push_str(e.as_ref());
            }
            Ok(Event::CData(e)) if !current_tag.is_empty() => {
                field_buf.push_str(e.as_ref());
            }
            Ok(Event::GeneralRef(e)) if !current_tag.is_empty() => {
                if let Some(decoded) = decode_xml_ref(e.as_ref()) {
                    field_buf.push_str(&decoded);
                }
            }
            Ok(Event::End(_)) => {
                let text = field_buf.trim().to_string();
                if !current_tag.is_empty() && !text.is_empty() {
                    match current_tag.as_str() {
                        "title" if out.title.is_none() => out.title = Some(text),
                        "series" if out.series.is_none() => out.series = Some(text),
                        "number" if out.issue_number.is_none() => out.issue_number = Some(text),
                        "volume" if out.volume.is_none() => out.volume = Some(text),
                        "year" if out.year.is_none() => {
                            if let Ok(y) = text.parse::<i32>() {
                                if (1900..=2100).contains(&y) {
                                    out.year = Some(y);
                                }
                            }
                        }
                        "writer" if out.writer.is_none() => out.writer = Some(text),
                        "penciller" if out.penciller.is_none() => out.penciller = Some(text),
                        "summary" if out.summary.is_none() => out.summary = Some(text),
                        "manga" if out.reading_direction.is_none() => {
                            let lower = text.to_ascii_lowercase();
                            if lower == "yes" || lower == "yesandrighttoleft" {
                                out.reading_direction = Some("rtl".to_string());
                            }
                        }
                        _ => {}
                    }
                }
                current_tag.clear();
                field_buf.clear();
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    out
}

/// Attempts a strictly read-only lookup of `ComicInfo.xml` either as a sidecar next to
/// the file or inside a CBZ archive (bounded to 256 KiB).
pub fn read_comic_info_for_file(path: &std::path::Path) -> Option<ComicInfoXml> {
    if let Some(parent) = path.parent() {
        let sidecar = parent.join("ComicInfo.xml");
        if let Ok(meta) = std::fs::metadata(&sidecar) {
            if meta.is_file() && meta.len() <= MAX_COMIC_INFO_BYTES as u64 {
                if let Ok(raw) = std::fs::read_to_string(&sidecar) {
                    return Some(parse_comic_info_xml(&raw));
                }
            }
        }
    }
    if path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("cbz"))
        .unwrap_or(false)
    {
        let file = std::fs::File::open(path).ok()?;
        let mut archive = zip::ZipArchive::new(file).ok()?;
        for i in 0..archive.len().min(1000) {
            let entry = archive.by_index(i).ok()?;
            let Ok(name) = entry.name() else {
                continue;
            };
            if name.eq_ignore_ascii_case("comicinfo.xml")
                || name.to_ascii_lowercase().ends_with("/comicinfo.xml")
            {
                if entry.size() > MAX_COMIC_INFO_BYTES as u64 {
                    return None;
                }
                let bytes =
                    crate::formats::security::read_bounded(entry, MAX_COMIC_INFO_BYTES).ok()?;
                let raw = String::from_utf8_lossy(&bytes);
                return Some(parse_comic_info_xml(&raw));
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_bounded_read_only_comic_info_xml() {
        let xml = r#"
        <ComicInfo>
          <Series>Akira</Series>
          <Number>1</Number>
          <Title>Part One</Title>
          <Year>1982</Year>
          <Writer>Katsuhiro Otomo</Writer>
          <Penciller>Katsuhiro Otomo</Penciller>
          <Summary>Neo-Tokyo 2019.</Summary>
          <Manga>YesAndRightToLeft</Manga>
        </ComicInfo>"#;
        let info = parse_comic_info_xml(xml);
        assert_eq!(info.series.as_deref(), Some("Akira"));
        assert_eq!(info.issue_number.as_deref(), Some("1"));
        assert_eq!(info.title.as_deref(), Some("Part One"));
        assert_eq!(info.year, Some(1982));
        assert_eq!(info.writer.as_deref(), Some("Katsuhiro Otomo"));
        assert_eq!(info.reading_direction.as_deref(), Some("rtl"));
    }

    #[test]
    fn parses_metadata_from_filenames() {
        let m = parse_from_filename("Spider-Man_012_(2022)_[Digital].cbz");
        assert_eq!(m.series.as_deref(), Some("Spider-Man"));
        assert_eq!(m.issue_number.as_deref(), Some("012"));
        assert_eq!(m.year, Some(2022));
        assert_eq!(m.title, "Spider-Man #012");

        let m2 = parse_from_filename("One Piece v104 (2023).cbr");
        assert_eq!(m2.series.as_deref(), Some("One Piece"));
        assert_eq!(m2.issue_number.as_deref(), Some("104"));
        assert_eq!(m2.year, Some(2023));

        let m3 = parse_from_filename(
            "Ben 10 004 (2026) (Series) (Dynamite Entertainment) (Digital) (LeDuch-DCP).cbz",
        );
        assert_eq!(m3.series.as_deref(), Some("Ben 10"));
        assert_eq!(m3.issue_number.as_deref(), Some("004"));
        assert_eq!(m3.year, Some(2026));
        assert_eq!(m3.title, "Ben 10 #004");
    }
}
