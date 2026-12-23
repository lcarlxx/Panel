//! Online comic metadata lookup via the ComicVine API.
//!
//! Uses a user-supplied free ComicVine API key (stored in app settings) to search
//! for issues or volumes by comic name, then fetches issue details (series, issue
//! number, publication year, writer, penciller, and plain-text summary).

use serde::Deserialize;
use std::time::Duration;

const COMICVINE_BASE: &str = "https://comicvine.gamespot.com/api";
const USER_AGENT: &str = "PanelComicReader/0.6 (+https://github.com/lcarlxx/Panel)";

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
    lookup_with_base(COMICVINE_BASE, api_key, title, series, issue_number).await
}

/// Same lookup against an arbitrary base URL so tests can point it at a local
/// HTTP server instead of the real ComicVine API.
async fn lookup_with_base(
    base: &str,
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
        "{base}/search/?api_key={}&format=json&resources=issue,volume&query={}&limit=5",
        url_encode_param(key),
        url_encode_param(&query),
    );
    let search_resp = client
        .get(&search_url)
        .send()
        .await
        .map_err(|e| format!("ComicVine request failed: {e}"))?;

    let status = search_resp.status();
    if status.as_u16() == 429 {
        // ComicVine throttles by API key; a retry now would just be throttled again.
        let retry_after = search_resp
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .map(|v| format!(" Retry after {v}."))
            .unwrap_or_default();
        return Err(format!(
            "ComicVine rate limit reached (HTTP 429). Wait a minute and try again.{retry_after}"
        ));
    }
    if status.as_u16() == 401 || status.as_u16() == 403 {
        return Err(
            "ComicVine rejected the API key (HTTP 401/403). Check the key in Settings.".to_string(),
        );
    }
    if !status.is_success() {
        return Err(format!("ComicVine returned HTTP {}", status.as_u16()));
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
    // Only append api_key if the URL points to the official ComicVine HTTPS API host.
    if best.resource_type == "issue" {
        if let Some(detail_url) = best.api_detail_url.as_deref() {
            let is_trusted_cv = reqwest::Url::parse(detail_url)
                .map(|u| {
                    u.scheme() == "https"
                        && u.host_str()
                            .map(|h| h.eq_ignore_ascii_case("comicvine.gamespot.com"))
                            .unwrap_or(false)
                        && u.path().starts_with("/api/")
                })
                .unwrap_or(false);
            if !is_trusted_cv {
                return Err("ComicVine returned an unexpected detail URL host.".to_string());
            }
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

    // â”€â”€ Error-path tests against a tiny local HTTP server (std only) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

    /// Spawns a one-shot HTTP server that answers every request with the given
    /// status, headers, and body. Returns the base URL.
    fn serve_once(status: &'static str, extra_headers: &'static str, body: &'static str) -> String {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        std::thread::spawn(move || {
            if let Ok((mut conn, _)) = listener.accept() {
                let mut buf = [0u8; 1024];
                let _ = conn.read(&mut buf);
                let response = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\n{extra_headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = conn.write_all(response.as_bytes());
            }
        });
        format!("http://127.0.0.1:{port}")
    }

    #[test]
    fn rejects_a_missing_api_key() {
        tauri::async_runtime::block_on(async {
            let err = lookup_with_base("http://127.0.0.1:1", "  ", "Watchmen", None, None)
                .await
                .expect_err("must fail");
            assert!(err.contains("API key is not set"), "got: {err}");
        });
    }

    #[test]
    fn reports_a_network_failure_clearly() {
        tauri::async_runtime::block_on(async {
            // Nothing listens on port 1, so the connection is refused.
            let err = lookup_with_base("http://127.0.0.1:1", "key", "Watchmen", None, None)
                .await
                .expect_err("must fail");
            assert!(err.contains("request failed"), "got: {err}");
        });
    }

    #[test]
    fn reports_rate_limiting_with_retry_hint() {
        tauri::async_runtime::block_on(async {
            let base = serve_once("429 Too Many Requests", "Retry-After: 60\r\n", "{}");
            let err = lookup_with_base(&base, "key", "Watchmen", None, None)
                .await
                .expect_err("must fail");
            assert!(err.contains("rate limit"), "got: {err}");
            assert!(err.contains("60"), "should mention Retry-After: {err}");
        });
    }

    #[test]
    fn reports_a_rejected_api_key() {
        tauri::async_runtime::block_on(async {
            let base = serve_once("401 Unauthorized", "", "{}");
            let err = lookup_with_base(&base, "key", "Watchmen", None, None)
                .await
                .expect_err("must fail");
            assert!(err.contains("rejected the API key"), "got: {err}");
        });
    }

    #[test]
    fn reports_no_results() {
        tauri::async_runtime::block_on(async {
            let base = serve_once("200 OK", "", r#"{"status_code":1,"results":[]}"#);
            let err = lookup_with_base(&base, "key", "Nothing", None, None)
                .await
                .expect_err("must fail");
            assert!(err.contains("No ComicVine results"), "got: {err}");
        });
    }

    #[test]
    fn reports_a_malformed_response() {
        tauri::async_runtime::block_on(async {
            let base = serve_once("200 OK", "", "this is not json");
            let err = lookup_with_base(&base, "key", "Watchmen", None, None)
                .await
                .expect_err("must fail");
            assert!(err.contains("Invalid ComicVine JSON"), "got: {err}");
        });
    }

    #[test]
    fn reports_an_api_level_error() {
        tauri::async_runtime::block_on(async {
            let base = serve_once(
                "200 OK",
                "",
                r#"{"status_code":100,"error":"Invalid API Key","results":[]}"#,
            );
            let err = lookup_with_base(&base, "key", "Watchmen", None, None)
                .await
                .expect_err("must fail");
            assert!(err.contains("Invalid API Key"), "got: {err}");
        });
    }

    #[test]
    fn maps_a_successful_search_result() {
        tauri::async_runtime::block_on(async {
            let base = serve_once(
                "200 OK",
                "",
                r#"{"status_code":1,"results":[{"resource_type":"volume","name":"Watchmen","start_year":"1986","volume":{"name":"Watchmen"},"description":"<p>Heroes &amp; villains</p>"}]}"#,
            );
            let meta = lookup_with_base(&base, "key", "Watchmen", None, None)
                .await
                .expect("should succeed");
            assert_eq!(meta.series.as_deref(), Some("Watchmen"));
            assert_eq!(meta.year, Some(1986));
            assert_eq!(meta.summary.as_deref(), Some("Heroes & villains"));
        });
    }
}
