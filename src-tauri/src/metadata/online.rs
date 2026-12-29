//! Online comic metadata lookup via the ComicVine API.
//!
//! Uses a user-supplied free ComicVine API key (stored in app settings) to search
//! for issues or volumes by comic name, then fetches issue details (series, issue
//! number, publication year, writer, penciller, and plain-text summary).

use serde::Deserialize;
use std::sync::OnceLock;
use std::time::Duration;

const COMICVINE_BASE: &str = "https://comicvine.gamespot.com/api";
const USER_AGENT: &str = "PanelComicReader/0.7.5 (+https://github.com/lcarlxx/Panel)";

fn shared_http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    match CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(12))
            .build()
            .map_err(|e| format!("Failed to initialize HTTP client: {e}"))
    }) {
        Ok(c) => Ok(c),
        Err(e) => Err(e.clone()),
    }
}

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
struct CvVolumesResponse {
    #[serde(default)]
    status_code: i64,
    #[serde(default)]
    results: Vec<CvVolumeCandidate>,
}

#[derive(Debug, Deserialize)]
struct CvVolumeCandidate {
    id: i64,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    start_year: Option<String>,
    #[serde(default)]
    count_of_issues: Option<i64>,
    #[serde(default)]
    deck: Option<String>,
    #[serde(default)]
    description: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CvIssuesListResponse {
    #[serde(default)]
    status_code: i64,
    #[serde(default)]
    results: Vec<CvSearchResult>,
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

/// Strips basic HTML tags and decodes HTML entities in a single pass for ComicVine descriptions.
pub fn strip_html(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut stripped = String::with_capacity(input.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '<' {
            // Only treat `<` as an HTML tag if followed by ASCII letter, `/`, `!`, or `?`
            // AND closed by a matching `>` so literal math like `2 < 3` is preserved.
            let next_is_tag = chars
                .get(i + 1)
                .is_some_and(|c| c.is_ascii_alphabetic() || matches!(c, '/' | '!' | '?'));
            if next_is_tag {
                if let Some(rel_close) = chars[i + 1..].iter().position(|&c| c == '>') {
                    stripped.push(' ');
                    i += rel_close + 2;
                    continue;
                }
            }
        }
        stripped.push(chars[i]);
        i += 1;
    }

    // Single-pass HTML entity decoder (so `&amp;lt;` becomes `&lt;`, never `<`).
    let mut decoded = String::with_capacity(stripped.len());
    let sbytes = stripped.as_bytes();
    let mut pos = 0;
    while pos < stripped.len() {
        if sbytes[pos] == b'&' {
            if let Some(rel_semi) = stripped[pos + 1..].find(';') {
                if rel_semi <= 12 {
                    let entity = &stripped[pos + 1..pos + 1 + rel_semi];
                    let replacement: Option<String> = match entity {
                        "amp" => Some("&".to_string()),
                        "lt" => Some("<".to_string()),
                        "gt" => Some(">".to_string()),
                        "quot" => Some("\"".to_string()),
                        "apos" | "#39" => Some("'".to_string()),
                        "nbsp" => Some(" ".to_string()),
                        "mdash" => Some("—".to_string()),
                        "ndash" => Some("–".to_string()),
                        "hellip" => Some("…".to_string()),
                        "lsquo" => Some("‘".to_string()),
                        "rsquo" => Some("’".to_string()),
                        "ldquo" => Some("“".to_string()),
                        "rdquo" => Some("”".to_string()),
                        _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                            u32::from_str_radix(&entity[2..], 16)
                                .ok()
                                .and_then(char::from_u32)
                                .map(|c| c.to_string())
                        }
                        _ if entity.starts_with('#') => entity[1..]
                            .parse::<u32>()
                            .ok()
                            .and_then(char::from_u32)
                            .map(|c| c.to_string()),
                        _ => None,
                    };
                    if let Some(rep) = replacement {
                        decoded.push_str(&rep);
                        pos += rel_semi + 2;
                        continue;
                    }
                }
            }
        }
        let ch = stripped[pos..].chars().next().unwrap_or(' ');
        decoded.push(ch);
        pos += ch.len_utf8();
    }

    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn parse_year(date_str: Option<&str>) -> Option<i64> {
    let raw = date_str?.trim();
    raw.get(..4)?
        .parse::<i64>()
        .ok()
        .filter(|&y| (1900..=2100).contains(&y))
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
        let is_penciller_role = role.split([',', '/', ';']).any(|part| {
            let r = part.trim();
            r.contains("penciler") || r.contains("penciller") || r == "artist"
        });
        if is_penciller_role && !pencillers.contains(&name) {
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

fn normalize_issue_for_query(raw: &str) -> String {
    let trimmed = raw.trim().trim_start_matches('#').trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if let Some((int_part, frac_part)) = trimmed.split_once('.') {
        if int_part.chars().all(|c| c.is_ascii_digit())
            && frac_part.chars().all(|c| c.is_ascii_digit())
        {
            let ni = int_part.trim_start_matches('0');
            let ni = if ni.is_empty() { "0" } else { ni };
            let nf = frac_part.trim_end_matches('0');
            return if nf.is_empty() {
                ni.to_string()
            } else {
                format!("{ni}.{nf}")
            };
        }
    }
    if trimmed.chars().all(|c| c.is_ascii_digit()) {
        let ni = trimmed.trim_start_matches('0');
        if ni.is_empty() {
            "0".to_string()
        } else {
            ni.to_string()
        }
    } else {
        trimmed.to_string()
    }
}

fn is_likely_translation_text(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    [
        "translation of",
        "french translation",
        "spanish translation",
        "german translation",
        "italian translation",
        "portuguese translation",
        "polish translation",
        "russian translation",
        "dutch translation",
        "czech translation",
        "swedish translation",
        "edition of",
        "reprints the",
        "foreign edition",
        "translated into",
        "panini comics",
        "edición",
        "édition",
        "ausgabe",
        "edizione",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn pick_best_summary(deck: Option<&str>, description: Option<&str>) -> Option<String> {
    let clean_deck = deck.map(strip_html).filter(|s| s.chars().count() >= 10);
    let clean_desc = description
        .map(strip_html)
        .filter(|s| s.chars().count() >= 10);
    match (clean_deck, clean_desc) {
        (Some(d), Some(desc)) => {
            // ComicVine `deck` is often a short stub like "French translation of X."
            // or a one-liner; prefer the full description when deck is tiny.
            if d.len() < 80 && desc.len() > d.len() {
                Some(desc)
            } else {
                Some(d)
            }
        }
        (Some(d), None) => Some(d),
        (None, Some(desc)) => Some(desc),
        (None, None) => None,
    }
}

fn build_search_query(title: &str, series: Option<&str>, issue_number: Option<&str>) -> String {
    if let Some(s) = series.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(n) = issue_number
            .map(normalize_issue_for_query)
            .filter(|n| !n.is_empty())
        {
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
    lookup_with_base(COMICVINE_BASE, api_key, title, series, issue_number, None).await
}

/// Same as `lookup_comicvine`, accepting an optional publication year hint (e.g. from filename)
/// to disambiguate identically named series and translations.
pub async fn lookup_comicvine_with_year(
    api_key: &str,
    title: &str,
    series: Option<&str>,
    issue_number: Option<&str>,
    year_hint: Option<i64>,
) -> Result<OnlineMetadata, String> {
    lookup_with_base(
        COMICVINE_BASE,
        api_key,
        title,
        series,
        issue_number,
        year_hint,
    )
    .await
}

fn check_cv_status(
    status: reqwest::StatusCode,
    retry_after_hdr: Option<&str>,
) -> Result<(), String> {
    if status.as_u16() == 429 {
        let retry_after = retry_after_hdr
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
    Ok(())
}

async fn fetch_issue_detail(
    client: &reqwest::Client,
    key: &str,
    detail_url: &str,
) -> Result<Option<OnlineMetadata>, String> {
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
    let Ok(resp) = client.get(&full_detail_url).send().await else {
        return Ok(None);
    };
    if resp.status().as_u16() == 429
        || resp.status().as_u16() == 401
        || resp.status().as_u16() == 403
    {
        let retry_hdr = resp
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        check_cv_status(resp.status(), retry_hdr.as_deref())?;
    }
    if !resp.status().is_success() {
        return Ok(None);
    }
    let Ok(detail) = resp.json::<CvDetailResponse>().await else {
        return Ok(None);
    };
    if detail.status_code != 1 {
        return Ok(None);
    }
    let Some(issue) = detail.results else {
        return Ok(None);
    };
    let (writer, penciller) = extract_credits(&issue.person_credits);
    let summary = pick_best_summary(issue.deck.as_deref(), issue.description.as_deref());
    let found_series = issue.volume.and_then(|v| v.name);
    Ok(Some(OnlineMetadata {
        title: issue.name.filter(|s| !s.trim().is_empty()),
        series: found_series,
        issue_number: issue.issue_number.filter(|s| !s.trim().is_empty()),
        year: parse_year(issue.cover_date.as_deref()),
        writer,
        penciller,
        summary,
    }))
}

/// Deterministic two-step lookup using `/volumes/` + `/issues/` when both series and issue
/// number are known. Avoids fuzzy `/search/` mismatches like foreign translation volumes or
/// similarly numbered crossover issues (e.g. `The Tick #100` instead of `Invincible #100`).
async fn lookup_exact_volume_issue(
    client: &reqwest::Client,
    base: &str,
    key: &str,
    series: &str,
    norm_issue: &str,
    year_hint: Option<i64>,
) -> Result<Option<OnlineMetadata>, String> {
    let target_series_lower = series.trim().to_ascii_lowercase();
    let target_issue_num = norm_issue
        .split('.')
        .next()
        .and_then(|p| p.parse::<i64>().ok());

    let volumes_url = format!(
        "{base}/volumes/?api_key={}&format=json&filter=name:{}&limit=20&field_list=id,name,start_year,count_of_issues,deck,description",
        url_encode_param(key),
        url_encode_param(series.trim()),
    );
    let Ok(vol_resp) = client.get(&volumes_url).send().await else {
        return Ok(None);
    };
    if vol_resp.status().as_u16() == 429
        || vol_resp.status().as_u16() == 401
        || vol_resp.status().as_u16() == 403
    {
        let retry_hdr = vol_resp
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        check_cv_status(vol_resp.status(), retry_hdr.as_deref())?;
    }
    if !vol_resp.status().is_success() {
        return Ok(None);
    }
    let Ok(vol_parsed) = vol_resp.json::<CvVolumesResponse>().await else {
        return Ok(None);
    };
    if vol_parsed.status_code != 1 || vol_parsed.results.is_empty() {
        return Ok(None);
    }

    let mut ranked: Vec<(&CvVolumeCandidate, i64)> = vol_parsed
        .results
        .iter()
        .map(|v| {
            let mut score = 0i64;
            let vname = v.name.as_deref().unwrap_or("").trim().to_ascii_lowercase();
            let vname_no_the = vname.strip_prefix("the ").unwrap_or(&vname);
            let target_no_the = target_series_lower
                .strip_prefix("the ")
                .unwrap_or(&target_series_lower);
            if vname == target_series_lower {
                score += 60;
            } else if vname_no_the == target_no_the {
                score += 55;
            } else if vname.contains(&target_series_lower) || target_series_lower.contains(&vname) {
                score += 15;
            }

            let count = v.count_of_issues.unwrap_or(0);
            if let Some(inum) = target_issue_num {
                if count >= inum {
                    score += 45;
                } else if count > 0 {
                    score -= 35;
                }
            }
            // Longer canonical runs generally outrank short reprints/translations when tied.
            score += count.min(20);

            if let (Some(target_y), Some(sy)) = (year_hint, parse_year(v.start_year.as_deref())) {
                if sy == target_y {
                    score += 55;
                } else if sy < target_y {
                    score += 20;
                    let age = target_y - sy;
                    if age <= 20 {
                        score += 10;
                    }
                } else {
                    // Volume started *after* this issue was published — strongly unlikely.
                    score -= 40;
                }
            }

            let text_blob = format!(
                "{} {}",
                v.deck.as_deref().unwrap_or(""),
                v.description.as_deref().unwrap_or("")
            );
            if is_likely_translation_text(&text_blob) {
                score -= 80;
            }
            (v, score)
        })
        .collect();
    ranked.sort_by_key(|b| std::cmp::Reverse(b.1));

    // Try up to top 3 matching volumes until one actually contains this exact issue number.
    for (vol, score) in ranked.into_iter().take(3) {
        if score < 20 {
            break;
        }
        let issues_url = format!(
            "{base}/issues/?api_key={}&format=json&filter=volume:{},issue_number:{}&limit=5&field_list=name,issue_number,cover_date,description,deck,volume,api_detail_url",
            url_encode_param(key),
            vol.id,
            url_encode_param(norm_issue),
        );
        let Ok(issue_resp) = client.get(&issues_url).send().await else {
            continue;
        };
        if issue_resp.status().as_u16() == 429
            || issue_resp.status().as_u16() == 401
            || issue_resp.status().as_u16() == 403
        {
            let retry_hdr = issue_resp
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);
            check_cv_status(issue_resp.status(), retry_hdr.as_deref())?;
        }
        if !issue_resp.status().is_success() {
            continue;
        }
        let Ok(issues_parsed) = issue_resp.json::<CvIssuesListResponse>().await else {
            continue;
        };
        if issues_parsed.status_code != 1 {
            continue;
        }
        let Some(best_issue) = issues_parsed.results.iter().max_by_key(|iss| {
            let mut s = 0i64;
            if let (Some(ty), Some(iy)) = (year_hint, parse_year(iss.cover_date.as_deref())) {
                let diff = (iy - ty).abs();
                if diff == 0 {
                    s += 50;
                } else if diff == 1 {
                    s += 25;
                } else {
                    s -= diff.min(30);
                }
            }
            if pick_best_summary(iss.deck.as_deref(), iss.description.as_deref()).is_some() {
                s += 10;
            }
            s
        }) else {
            continue;
        };

        // Sanity check: if our filename has a year and this issue's cover date is wildly off (>5y)
        // and there is another candidate volume, try the next volume first.
        if let (Some(ty), Some(iy)) = (year_hint, parse_year(best_issue.cover_date.as_deref())) {
            if (iy - ty).abs() > 5 {
                continue;
            }
        }

        let vol_summary = pick_best_summary(vol.deck.as_deref(), vol.description.as_deref());
        if let Some(detail_url) = best_issue.api_detail_url.as_deref() {
            if let Some(mut detailed) = fetch_issue_detail(client, key, detail_url).await? {
                if detailed.summary.is_none() {
                    detailed.summary = vol_summary;
                }
                return Ok(Some(detailed));
            }
        }

        let summary = pick_best_summary(
            best_issue.deck.as_deref(),
            best_issue.description.as_deref(),
        )
        .or(vol_summary);
        let found_series = best_issue
            .volume
            .as_ref()
            .and_then(|v| v.name.clone())
            .or_else(|| vol.name.clone());
        return Ok(Some(OnlineMetadata {
            title: best_issue.name.clone().filter(|s| !s.trim().is_empty()),
            series: found_series,
            issue_number: best_issue
                .issue_number
                .clone()
                .filter(|s| !s.trim().is_empty()),
            year: parse_year(best_issue.cover_date.as_deref()),
            writer: None,
            penciller: None,
            summary,
        }));
    }

    Ok(None)
}

/// Same lookup against an arbitrary base URL so tests can point it at a local
/// HTTP server instead of the real ComicVine API.
async fn lookup_with_base(
    base: &str,
    api_key: &str,
    title: &str,
    series: Option<&str>,
    issue_number: Option<&str>,
    year_hint: Option<i64>,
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

    let client = shared_http_client()?;

    // Step 1: Prefer exact `/volumes/` -> `/issues/` lookup when series & issue number are known.
    let norm_target_issue = issue_number
        .map(normalize_issue_for_query)
        .filter(|s| !s.is_empty());
    let clean_series = series.map(str::trim).filter(|s| !s.is_empty());
    if let (Some(s), Some(ref n)) = (clean_series, &norm_target_issue) {
        if let Some(exact) = lookup_exact_volume_issue(client, base, key, s, n, year_hint).await? {
            return Ok(exact);
        }
    }

    // Step 2: Fallback to `/search/` (one-shots, TPBs, or titles not matching exact volume name).
    let search_url = format!(
        "{base}/search/?api_key={}&format=json&resources=issue,volume&query={}&limit=20",
        url_encode_param(key),
        url_encode_param(&query),
    );
    let search_resp = client
        .get(&search_url)
        .send()
        .await
        .map_err(|e| format!("ComicVine request failed: {e}"))?;

    let retry_hdr = search_resp
        .headers()
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    check_cv_status(search_resp.status(), retry_hdr.as_deref())?;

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

    let norm_target_series = clean_series.map(|s| s.to_ascii_lowercase());

    let best = parsed
        .results
        .iter()
        .max_by_key(|r| {
            let mut score = 0i32;
            if r.resource_type == "issue" {
                score += 25;
            }
            if let (Some(ref target), Some(ref cand)) = (&norm_target_issue, &r.issue_number) {
                let norm_cand = normalize_issue_for_query(cand);
                if &norm_cand == target {
                    score += 40;
                } else {
                    score -= 15;
                }
            }
            if let Some(ref ts) = norm_target_series {
                let vol_name = r
                    .volume
                    .as_ref()
                    .and_then(|v| v.name.as_deref())
                    .or(r.name.as_deref())
                    .unwrap_or("")
                    .trim()
                    .to_ascii_lowercase();
                let vol_no_the = vol_name.strip_prefix("the ").unwrap_or(&vol_name);
                let ts_no_the = ts.strip_prefix("the ").unwrap_or(ts);
                if vol_name == *ts || vol_no_the == ts_no_the {
                    score += 40;
                } else if vol_name.contains(ts) || ts.contains(&vol_name) {
                    score += 10;
                } else {
                    score -= 20;
                }
            }
            if let (Some(ty), Some(ry)) = (
                year_hint,
                parse_year(r.cover_date.as_deref().or(r.start_year.as_deref())),
            ) {
                let diff = (ry - ty).abs();
                if diff == 0 {
                    score += 30;
                } else if diff == 1 {
                    score += 15;
                } else if r.resource_type == "issue" && diff > 3 {
                    score -= 25;
                }
            }
            let text_blob = format!(
                "{} {}",
                r.deck.as_deref().unwrap_or(""),
                r.description.as_deref().unwrap_or("")
            );
            if is_likely_translation_text(&text_blob) {
                score -= 80;
            }
            if pick_best_summary(r.deck.as_deref(), r.description.as_deref()).is_some() {
                score += 8;
            }
            score
        })
        .ok_or_else(|| format!("No ComicVine results found for \"{query}\"."))?;

    // If it's an issue with a detail URL, fetch person_credits (writer / penciller)
    if best.resource_type == "issue" {
        if let Some(detail_url) = best.api_detail_url.as_deref() {
            if let Some(detailed) = fetch_issue_detail(client, key, detail_url).await? {
                return Ok(detailed);
            }
        }
    }

    let summary = pick_best_summary(best.deck.as_deref(), best.description.as_deref());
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
        assert_eq!(
            build_search_query("Invincible #077", Some("Invincible"), Some("077")),
            "Invincible 77"
        );
        assert_eq!(normalize_issue_for_query("001.50"), "1.5");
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
            let err = lookup_with_base("http://127.0.0.1:1", "  ", "Watchmen", None, None, None)
                .await
                .expect_err("must fail");
            assert!(err.contains("API key is not set"), "got: {err}");
        });
    }

    #[test]
    fn reports_a_network_failure_clearly() {
        tauri::async_runtime::block_on(async {
            // Nothing listens on port 1, so the connection is refused.
            let err = lookup_with_base("http://127.0.0.1:1", "key", "Watchmen", None, None, None)
                .await
                .expect_err("must fail");
            assert!(err.contains("request failed"), "got: {err}");
        });
    }

    #[test]
    fn reports_rate_limiting_with_retry_hint() {
        tauri::async_runtime::block_on(async {
            let base = serve_once("429 Too Many Requests", "Retry-After: 60\r\n", "{}");
            let err = lookup_with_base(&base, "key", "Watchmen", None, None, None)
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
            let err = lookup_with_base(&base, "key", "Watchmen", None, None, None)
                .await
                .expect_err("must fail");
            assert!(err.contains("rejected the API key"), "got: {err}");
        });
    }

    #[test]
    fn reports_no_results() {
        tauri::async_runtime::block_on(async {
            let base = serve_once("200 OK", "", r#"{"status_code":1,"results":[]}"#);
            let err = lookup_with_base(&base, "key", "Nothing", None, None, None)
                .await
                .expect_err("must fail");
            assert!(err.contains("No ComicVine results"), "got: {err}");
        });
    }

    #[test]
    fn reports_a_malformed_response() {
        tauri::async_runtime::block_on(async {
            let base = serve_once("200 OK", "", "this is not json");
            let err = lookup_with_base(&base, "key", "Watchmen", None, None, None)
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
            let err = lookup_with_base(&base, "key", "Watchmen", None, None, None)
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
            let meta = lookup_with_base(&base, "key", "Watchmen", None, None, None)
                .await
                .expect("should succeed");
            assert_eq!(meta.series.as_deref(), Some("Watchmen"));
            assert_eq!(meta.year, Some(1986));
            assert_eq!(meta.summary.as_deref(), Some("Heroes & villains"));
        });
    }

    #[test]
    fn prefers_english_canonical_volume_and_exact_issue_for_invincible_077() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        std::thread::spawn(move || {
            for _ in 0..2 {
                if let Ok((mut conn, _)) = listener.accept() {
                    let mut buf = [0u8; 2048];
                    let n = conn.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let body = if req.contains("/volumes/") {
                        r#"{"status_code":1,"results":[
                            {"id":999,"name":"Invincible","start_year":"2005","count_of_issues":24,"deck":"French translation of Invincible ."},
                            {"id":10567,"name":"Invincible","start_year":"2003","count_of_issues":144,"deck":"Published by Image Comics."}
                        ]}"#
                    } else if req.contains("/issues/")
                        && req.contains("volume:10567")
                        && req.contains("issue_number:77")
                    {
                        r#"{"status_code":1,"results":[
                            {"resource_type":"issue","name":"The Viltrumite War","issue_number":"77","cover_date":"2011-01-26","volume":{"name":"Invincible"},"deck":"Short deck.","description":"<p>The Viltrumite War reaches its brutal climax as Mark Grayson faces Conquest in deep space.</p>"}
                        ]}"#
                    } else {
                        r#"{"status_code":1,"results":[]}"#
                    };
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = conn.write_all(response.as_bytes());
                }
            }
        });

        let base = format!("http://127.0.0.1:{port}");
        tauri::async_runtime::block_on(async {
            let meta = lookup_with_base(
                &base,
                "key",
                "Invincible #077",
                Some("Invincible"),
                Some("077"),
                Some(2011),
            )
            .await
            .expect("should match Invincible #77");
            assert_eq!(meta.series.as_deref(), Some("Invincible"));
            assert_eq!(meta.issue_number.as_deref(), Some("77"));
            assert_eq!(meta.year, Some(2011));
            assert!(meta
                .summary
                .as_deref()
                .unwrap_or("")
                .contains("Viltrumite War"));
        });
    }

    #[test]
    fn parse_year_does_not_panic_on_multibyte_utf8() {
        assert_eq!(parse_year(Some("日本語")), None);
        assert_eq!(parse_year(Some("「「2020")), None);
        assert_eq!(parse_year(Some("2024-05-01")), Some(2024));
    }

    #[test]
    fn rejects_tiny_summary_stubs_and_falls_back_to_volume_summary() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        assert_eq!(pick_best_summary(Some("."), None), None);
        assert_eq!(pick_best_summary(Some("  "), Some("<p>ok</p>")), None);

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        std::thread::spawn(move || {
            for _ in 0..2 {
                if let Ok((mut conn, _)) = listener.accept() {
                    let mut buf = [0u8; 2048];
                    let n = conn.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let body = if req.contains("/volumes/") {
                        r#"{"status_code":1,"results":[
                            {"id":7190,"name":"The Further Adventures of Cyclops and Phoenix","start_year":"1996","count_of_issues":4,"deck":"The origin of how Nathaniel Essex became Mister Sinister!"}
                        ]}"#
                    } else if req.contains("/issues/") && req.contains("volume:7190") {
                        r#"{"status_code":1,"results":[
                            {"resource_type":"issue","name":"Part 3","issue_number":"3","cover_date":"1996-08-31","volume":{"name":"The Further Adventures of Cyclops and Phoenix"},"deck":".","description":""}
                        ]}"#
                    } else {
                        r#"{"status_code":1,"results":[]}"#
                    };
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = conn.write_all(response.as_bytes());
                }
            }
        });

        let base = format!("http://127.0.0.1:{port}");
        tauri::async_runtime::block_on(async {
            let meta = lookup_with_base(
                &base,
                "key",
                "Further Adventures of Cyclops and Phoenix 003",
                Some("Further Adventures of Cyclops and Phoenix"),
                Some("003"),
                Some(1996),
            )
            .await
            .expect("should match and fall back to volume summary");
            assert_eq!(
                meta.summary.as_deref(),
                Some("The origin of how Nathaniel Essex became Mister Sinister!")
            );
        });
    }

    #[test]
    fn exact_start_year_beats_older_volume_with_same_name() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let port = listener.local_addr().expect("addr").port();
        std::thread::spawn(move || {
            for _ in 0..2 {
                if let Ok((mut conn, _)) = listener.accept() {
                    let mut buf = [0u8; 2048];
                    let n = conn.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let body = if req.contains("/volumes/") {
                        r#"{"status_code":1,"results":[
                            {"id":69352,"name":"Ben 10","start_year":"2013","count_of_issues":4,"deck":"Older Cartoon Network tie-in series."},
                            {"id":171767,"name":"Ben 10","start_year":"2026","count_of_issues":7,"deck":"Dynamite Entertainment 2026 reboot series."}
                        ]}"#
                    } else if req.contains("/issues/") && req.contains("volume:171767") {
                        r#"{"status_code":1,"results":[
                            {"resource_type":"issue","name":"Hero Time","issue_number":"1","cover_date":"2026-03-01","volume":{"name":"Ben 10"},"description":"<p>Ben Tennyson discovers the Omnitrix in this all-new Dynamite series.</p>"}
                        ]}"#
                    } else {
                        r#"{"status_code":1,"results":[]}"#
                    };
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = conn.write_all(response.as_bytes());
                }
            }
        });

        let base = format!("http://127.0.0.1:{port}");
        tauri::async_runtime::block_on(async {
            let meta = lookup_with_base(
                &base,
                "key",
                "Ben 10 #001",
                Some("Ben 10"),
                Some("001"),
                Some(2026),
            )
            .await
            .expect("should prefer 2026 volume");
            assert_eq!(meta.year, Some(2026));
            assert!(meta
                .summary
                .as_deref()
                .unwrap_or("")
                .contains("Dynamite series"));
        });
    }
}
