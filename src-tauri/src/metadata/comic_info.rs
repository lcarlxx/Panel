//! Filename-based comic metadata parser.
//!
//! Derives clean display metadata (title, series, issue number, publication year)
//! directly from a comic's filename.

#[derive(Debug, Clone)]
pub struct ParsedMetadata {
    pub title: String,
    pub series: Option<String>,
    pub issue_number: Option<String>,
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

    let normalized = stem.replace(['_', '.'], " ");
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
                    && idx + 1 == tokens.len()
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
        writer: None,
        penciller: None,
        summary: None,
        reading_direction: "ltr".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
