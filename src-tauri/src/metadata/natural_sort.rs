use std::cmp::Ordering;
use std::path::Path;

/// Natural-order comparator: compares embedded unsigned integer runs numerically
/// so `"page2.jpg"` sorts before `"page10.jpg"`. Case-insensitive for ASCII letters,
/// with a deterministic raw-string tie-breaker.
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut ia = a.chars().peekable();
    let mut ib = b.chars().peekable();

    loop {
        match (ia.peek(), ib.peek()) {
            (None, None) => return a.cmp(b),
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(&ca), Some(&cb)) if ca.is_ascii_digit() && cb.is_ascii_digit() => {
                let mut na = String::new();
                while let Some(&c) = ia.peek() {
                    if c.is_ascii_digit() {
                        na.push(c);
                        ia.next();
                    } else {
                        break;
                    }
                }
                let mut nb = String::new();
                while let Some(&c) = ib.peek() {
                    if c.is_ascii_digit() {
                        nb.push(c);
                        ib.next();
                    } else {
                        break;
                    }
                }

                let ta = na.trim_start_matches('0');
                let tb = nb.trim_start_matches('0');

                let ord = ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb));
                if ord != Ordering::Equal {
                    return ord;
                }
                // Same numeric value: fewer leading zeros first (e.g. "2" before "02"),
                // unless exact tie.
                let len_ord = na.len().cmp(&nb.len());
                if len_ord != Ordering::Equal {
                    return len_ord;
                }
            }
            (Some(&ca), Some(&cb)) => {
                ia.next();
                ib.next();
                let la = ca.to_ascii_lowercase();
                let lb = cb.to_ascii_lowercase();
                if la != lb {
                    return la.cmp(&lb);
                }
            }
        }
    }
}

/// Returns true if an archive entry path is OS junk or metadata that should be skipped.
pub fn is_junk_entry(entry_path: &str) -> bool {
    let normalized = entry_path.replace('\\', "/");
    if normalized.ends_with('/') {
        return true;
    }
    for segment in normalized.split('/') {
        if segment.eq_ignore_ascii_case("__MACOSX") {
            return true;
        }
    }
    let file_name = normalized.rsplit('/').next().unwrap_or(&normalized);
    if file_name.is_empty()
        || file_name.starts_with("._")
        || file_name.eq_ignore_ascii_case("thumbs.db")
        || file_name.eq_ignore_ascii_case(".ds_store")
        || file_name.eq_ignore_ascii_case("desktop.ini")
    {
        return true;
    }
    false
}

/// Returns true if the archive entry has a supported comic page image extension.
pub fn is_supported_image_entry(entry_path: &str) -> bool {
    if is_junk_entry(entry_path) {
        return false;
    }
    let ext = Path::new(entry_path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    matches!(
        ext.as_deref(),
        Some("jpg" | "jpeg" | "png" | "webp" | "gif" | "avif" | "bmp")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sorts_pages_naturally() {
        let mut pages = vec![
            "page10.jpg",
            "page2.jpg",
            "page1.jpg",
            "page100.jpg",
            "page20.jpg",
            "Page3.JPG",
        ];
        pages.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(
            pages,
            vec![
                "page1.jpg",
                "page2.jpg",
                "Page3.JPG",
                "page10.jpg",
                "page20.jpg",
                "page100.jpg",
            ]
        );
    }

    #[test]
    fn handles_huge_numeric_runs_without_overflow() {
        assert_eq!(
            natural_cmp(
                "img99999999999999999999999.png",
                "img100000000000000000000000.png"
            ),
            Ordering::Less
        );
    }

    #[test]
    fn filters_junk_and_non_image_entries() {
        assert!(is_junk_entry("__MACOSX/page01.jpg"));
        assert!(is_junk_entry("folder/Thumbs.db"));
        assert!(is_junk_entry(".DS_Store"));
        assert!(is_junk_entry("._page01.png"));
        assert!(is_junk_entry("subdir/"));
        assert!(!is_supported_image_entry("ComicInfo.xml"));
        assert!(!is_supported_image_entry("notes.txt"));
        assert!(is_supported_image_entry("chapter01/page01.webp"));
        assert!(is_supported_image_entry("cover.JPEG"));
    }
}
