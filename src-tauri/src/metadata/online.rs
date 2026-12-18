//! Online comic metadata lookup via the ComicVine API.
//!
//! Uses a user-supplied free ComicVine API key (stored in app settings) to search
//! for issues or volumes by comic name, then fetches issue details (series, issue
//! number, publication year, writer, penciller, and plain-text summary).

use serde::Deserialize;
use std::time::Duration;

const COMICVINE_BASE: &str = "https://comicvine.gamespot.com/api";
const USER_AGENT: &str = "PanelComicReader/0.3 (+https://github.com/lcarlxx/Panel)";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OnlineMetadata {
    pub title: Option<String>,
    pub series: Option<String>,
    pub issue_number: Option<String>,
    pub year: Option<i64>,
    pub writer: Option<String>,
    pub penciller: Option<String>,
    pub summary: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CvSearchResponse {
    #[serde(default)]
    status_code: i64,
    #[serde(default)]
    error: String,
    #[serde(default)]
    results: Vec<CvSearchResult>,
}

#[derive(Debug, Deserialize)]
struct CvSearchResult {
    #[serde(default)]
    resource_type: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    issue_number: Option<String>,
    #[serde(default)]
    cover_date: Option<String>,
    #[serde(default)]
    start_year: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    deck: Option<String>,
    #[serde(default)]
    volume: Option<CvVolumeRef>,
    #[serde(default)]
    api_detail_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CvVolumeRef {
    #[serde(default)]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CvDetailResponse {
    #[serde(default)]
    status_code: i64,
    #[serde(default)]
    results: Option<CvIssueDetail>,
}

#[derive(Debug, Deserialize)]
struct CvIssueDetail {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    issue_number: Option<String>,
    #[serde(default)]
    cover_date: Option<String>,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    deck: Option<String>,
    #[serde(default)]
    volume: Option<CvVolumeRef>,
    #[serde(default)]
    person_credits: Vec<CvPersonCredit>,
}

#[derive(Debug, Deserialize)]
struct CvPersonCredit {
    #[serde(default)]
    name: String,
    #[serde(default)]
    role: String,
}

/// Strips basic HTML tags and collapses whitespace for ComicVine descriptions.
pub fn strip_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => {
                in_tag = true;
                out.push(' ');
            }
            '>' => {
                in_tag = false;
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    let decoded = out
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ");
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn parse_year(date_str: Option<&str>) -> Option<i64> {
    let raw = date_str?.trim();
    if raw.len() >= 4 {
        raw[..4]
            .parse::<i64>()
            .ok()
            .filter(|&y| (1900..=2100).contains(&y))
    } else {
        None
    }
}

fn extract_credits(credits: &[CvPersonCredit]) -> (Option<String>, Option<String>) {
    let mut writers: Vec<&str> = Vec::new();
    let mut pencillers: Vec<&str> = Vec::new();

    for c in credits {
        let name = c.name.trim();
        if name.is_empty() {
            continue;
        }
        let role = c.role.to_ascii_lowercase();
        if (role.contains("writer") || role.contains("script") || role.contains("plot"))
            && !writers.contains(&name)
        {
            writers.push(name);
        }
        if (role.contains("penciler") || role.contains("penciller") || role.contains("artist"))
            && !pencillers.contains(&name)
        {
            pencillers.push(name);
        }
    }

    let writer = if writers.is_empty() {
        None
    } else {
        Some(writers.join(", "))
    };
    let penciller = if pencillers.is_empty() {
        None
    } else {
        Some(pencillers.join(", "))
    };
    (writer, penciller)
}

fn build_search_query(title: &str, series: Option<&str>, issue_number: Option<&str>) -> String {
    if let Some(s) = series.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(n) = issue_number.map(str::trim).filter(|n| !n.is_empty()) {
            return format!("{s} {n}");
        }
        return s.to_string();
    }
    title.trim().to_string()
}

fn url_encode_param(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            b' ' => out.push_str("%20"),
            _ => {
                use std::fmt::Write as _;
                let _ = write!(&mut out, "%{byte:02X}");
            }
        }
    }
    out
}

/// Queries ComicVine for the best matching issue/volume and returns enriched metadata.
pub async fn lookup_comicvine(
    api_key: &str,
    title: &str,
    series: Option<&str>,
    issue_number: Option<&str>,
) -> Result<OnlineMetadata, String> {
    let key = api_key.trim();
    if key.is_empty() {
        return Err(
            "ComicVine API key is not set. Add a free key in Settings (comicvine.gamespot.com/api)."
                .to_string(),
        );
    }

    let query = build_search_query(title, series, issue_number);
    if query.is_empty() {
        return Err("Comic has no title to search for.".to_string());
    }

    let client = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    let search_url = format!(
        "{COMICVINE_BASE}/search/?api_key={}&format=json&resources=issue,volume&query={}&limit=5",
        url_encode_param(key),
        url_encode_param(&query),
    );
    let search_resp = client
        .get(&search_url)
        .send()
        .await
        .map_err(|e| format!("ComicVine request failed: {e}"))?;

    if !search_resp.status().is_success() {
        return Err(format!(
            "ComicVine returned HTTP {}",
            search_resp.status().as_u16()
        ));
    }

    let parsed: CvSearchResponse = search_resp
        .json()
        .await
        .map_err(|e| format!("Invalid ComicVine JSON response: {e}"))?;

    if parsed.status_code != 1 {
        let msg = if parsed.error.is_empty() {
            format!("status {}", parsed.status_code)
        } else {
            parsed.error
        };
        return Err(format!("ComicVine API error: {msg}"));
    }

    // Prefer an issue match over a volume match
    let best = parsed
        .results
        .iter()
        .find(|r| r.resource_type == "issue")
        .or_else(|| parsed.results.first())
        .ok_or_else(|| format!("No ComicVine results found for \"{query}\"."))?;

    // If it's an issue with a detail URL, fetch person_credits (writer / penciller)
    if best.resource_type == "issue" {
        if let Some(detail_url) = best.api_detail_url.as_deref() {
            let sep = if detail_url.contains('?') { '&' } else { '?' };
            let full_detail_url = format!(
                "{detail_url}{sep}api_key={}&format=json&field_list=name,issue_number,cover_date,description,deck,volume,person_credits",
                url_encode_param(key),
            );
            if let Ok(resp) = client.get(&full_detail_url).send().await {
                if resp.status().is_success() {
                    if let Ok(detail) = resp.json::<CvDetailResponse>().await {
                        if detail.status_code == 1 {
                            if let Some(issue) = detail.results {
                                let (writer, penciller) = extract_credits(&issue.person_credits);
                                let raw_summary = issue.deck.or(issue.description);
                                let summary = raw_summary
                                    .as_deref()
                                    .map(strip_html)
                                    .filter(|s| !s.is_empty());
                                let found_series = issue.volume.and_then(|v| v.name);
                                return Ok(OnlineMetadata {
                                    title: issue.name.filter(|s| !s.trim().is_empty()),
                                    series: found_series,
                                    issue_number: issue
                                        .issue_number
                                        .filter(|s| !s.trim().is_empty()),
                                    year: parse_year(issue.cover_date.as_deref()),
                                    writer,
                                    penciller,
                                    summary,
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    let raw_summary = best.deck.clone().or_else(|| best.description.clone());
    let summary = raw_summary
        .as_deref()
        .map(strip_html)
        .filter(|s| !s.is_empty());
    let found_series = best
        .volume
        .as_ref()
        .and_then(|v| v.name.clone())
        .or_else(|| {
            if best.resource_type == "volume" {
                best.name.clone()
            } else {
                None
            }
        });

    Ok(OnlineMetadata {
        title: best.name.clone().filter(|s| !s.trim().is_empty()),
        series: found_series,
        issue_number: best.issue_number.clone().filter(|s| !s.trim().is_empty()),
        year: parse_year(best.cover_date.as_deref().or(best.start_year.as_deref())),
        writer: None,
        penciller: None,
        summary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_html_and_entities() {
        let html = "<p>Peter Parker &amp; <b>MJ</b> face the Goblin&#39;s return.</p>";
        assert_eq!(
            strip_html(html),
            "Peter Parker & MJ face the Goblin's return."
        );
    }

    #[test]
    fn extracts_writer_and_penciller_from_credits() {
        let credits = vec![
            CvPersonCredit {
                name: "Alan Moore".to_string(),
                role: "writer".to_string(),
            },
            CvPersonCredit {
                name: "Dave Gibbons".to_string(),
                role: "penciler, inker, letterer".to_string(),
            },
        ];
        let (w, p) = extract_credits(&credits);
        assert_eq!(w.as_deref(), Some("Alan Moore"));
        assert_eq!(p.as_deref(), Some("Dave Gibbons"));
    }

    #[test]
    fn builds_query_from_series_and_issue() {
        assert_eq!(
            build_search_query("Batman 001", Some("Batman"), Some("1")),
            "Batman 1"
        );
        assert_eq!(build_search_query("Watchmen", None, None), "Watchmen");
    }
}
