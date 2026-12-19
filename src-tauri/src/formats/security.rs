use crate::formats::FormatError;
use image::{DynamicImage, GenericImageView, ImageFormat, ImageReader, Limits};
use std::io::{Cursor, Read};

/// Maximum entries allowed in a single archive (zip-bomb defense).
pub const MAX_ARCHIVE_ENTRIES: usize = 10_000;
/// Maximum decompressed bytes for a single archive entry (100 MiB).
pub const MAX_ENTRY_BYTES: usize = 100 * 1024 * 1024;
/// Maximum total declared uncompressed bytes across an archive (4 GiB).
pub const MAX_ARCHIVE_UNCOMPRESSED_BYTES: u64 = 4 * 1024 * 1024 * 1024;
/// Maximum bytes for XML/text/EPUB chapter content (25 MiB).
pub const MAX_TEXT_ENTRY_BYTES: usize = 25 * 1024 * 1024;
/// Maximum image width or height before refusing to decode (OOM defense).
pub const MAX_IMAGE_DIMENSION: u32 = 16_384;
/// Maximum total pixel count (100 megapixels ~ 400 MB RGBA worst-case).
pub const MAX_IMAGE_PIXELS: u64 = 100_000_000;

/// Guards against path traversal ("zip slip") entries.
pub fn is_safe_archive_path(raw: &str) -> bool {
    if raw.is_empty() || raw.contains('\0') {
        return false;
    }
    let normalized = raw.replace('\\', "/");
    if normalized.starts_with('/') {
        return false;
    }
    // Reject Windows drive letters like "C:" or "C:/..."
    let bytes = normalized.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return false;
    }
    for segment in normalized.split('/') {
        if segment == ".." {
            return false;
        }
    }
    true
}

/// Reads from a stream strictly up to `max_bytes`, failing with `FormatError::SecurityLimit`
/// if the stream produces more than `max_bytes` bytes (prevents spoofed-size zip bombs).
pub fn read_bounded<R: Read>(reader: R, max_bytes: usize) -> Result<Vec<u8>, FormatError> {
    let mut limited = reader.take((max_bytes as u64).saturating_add(1));
    let mut buf = Vec::new();
    limited.read_to_end(&mut buf)?;
    if buf.len() > max_bytes {
        return Err(FormatError::SecurityLimit(format!(
            "archive entry exceeded maximum allowed size of {} MiB",
            max_bytes / (1024 * 1024)
        )));
    }
    Ok(buf)
}

/// Probes image dimensions from header bytes without allocating the full pixel buffer,
/// enforcing `MAX_IMAGE_DIMENSION` and `MAX_IMAGE_PIXELS`.
pub fn validate_and_probe_image(bytes: &[u8]) -> Result<(u32, u32, String), FormatError> {
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| FormatError::Corrupt(format!("unreadable image header: {e}")))?;

    let format = reader
        .format()
        .ok_or_else(|| FormatError::Corrupt("unrecognized image format".to_string()))?;

    let (w, h) = reader
        .into_dimensions()
        .map_err(|e| FormatError::Corrupt(format!("invalid image dimensions: {e}")))?;

    if w == 0 || h == 0 {
        return Err(FormatError::Corrupt(
            "image has zero dimensions".to_string(),
        ));
    }
    if w > MAX_IMAGE_DIMENSION || h > MAX_IMAGE_DIMENSION {
        return Err(FormatError::SecurityLimit(format!(
            "image dimensions {w}x{h} exceed safety limit ({MAX_IMAGE_DIMENSION}px)"
        )));
    }
    if u64::from(w) * u64::from(h) > MAX_IMAGE_PIXELS {
        return Err(FormatError::SecurityLimit(format!(
            "image pixel count ({w}x{h}) exceeds safety limit"
        )));
    }

    Ok((w, h, mime_for_image_format(format).to_string()))
}

/// Decodes an image safely after validating dimensions and applying decoder memory limits.
pub fn decode_image_safely(bytes: &[u8]) -> Result<DynamicImage, FormatError> {
    let _ = validate_and_probe_image(bytes)?;
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| FormatError::Corrupt(format!("unreadable image: {e}")))?;

    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_IMAGE_DIMENSION);
    limits.max_image_height = Some(MAX_IMAGE_DIMENSION);
    limits.max_alloc = Some(512 * 1024 * 1024);
    reader.limits(limits);

    reader
        .decode()
        .map_err(|e| FormatError::Corrupt(format!("failed to decode image: {e}")))
}

/// Encodes a thumbnail JPEG and samples a high-contrast spot accent hex color if available.
pub fn create_thumbnail_and_accent(
    img: &DynamicImage,
    max_width: u32,
    max_height: u32,
) -> Result<(Vec<u8>, Option<String>), FormatError> {
    let thumb = img.thumbnail(max_width.max(32), max_height.max(32));
    let accent = sample_spot_color(&thumb);

    let mut out = Cursor::new(Vec::new());
    thumb
        .to_rgb8()
        .write_to(&mut out, ImageFormat::Jpeg)
        .map_err(|e| FormatError::Corrupt(format!("failed to encode thumbnail: {e}")))?;
    Ok((out.into_inner(), accent))
}

/// Computes WCAG 2.1 relative luminance for an sRGB color.
fn relative_luminance(r: u8, g: u8, b: u8) -> f64 {
    fn channel(c: u8) -> f64 {
        let s = f64::from(c) / 255.0;
        if s <= 0.03928 {
            s / 12.92
        } else {
            ((s + 0.055) / 1.055).powf(2.4)
        }
    }
    0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/// Computes WCAG contrast ratio against deep matte charcoal `#111111`.
pub fn contrast_against_charcoal(r: u8, g: u8, b: u8) -> f64 {
    let l_fg = relative_luminance(r, g, b);
    let l_bg = relative_luminance(0x11, 0x11, 0x11);
    let (hi, lo) = if l_fg >= l_bg {
        (l_fg, l_bg)
    } else {
        (l_bg, l_fg)
    };
    (hi + 0.05) / (lo + 0.05)
}

/// Samples a vibrant, WCAG AA high-contrast (>= 4.5:1 on `#111111`) accent color
/// from a cover thumbnail. Returns `None` if the cover is monochrome or low-contrast
/// so the UI falls back cleanly to the neutral theme accent.
pub fn sample_spot_color(img: &DynamicImage) -> Option<String> {
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        return None;
    }
    let step_x = (w / 24).max(1);
    let step_y = (h / 24).max(1);

    let mut best_score: f32 = 0.0;
    let mut best_rgb: Option<(u8, u8, u8)> = None;

    for y in (0..h).step_by(step_y as usize) {
        for x in (0..w).step_by(step_x as usize) {
            let p = img.get_pixel(x, y);
            let r = f32::from(p[0]) / 255.0;
            let g = f32::from(p[1]) / 255.0;
            let b = f32::from(p[2]) / 255.0;
            let max = r.max(g).max(b);
            let min = r.min(g).min(b);
            let delta = max - min;
            if delta < 0.28 {
                continue;
            }
            let luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            if !(0.24..=0.88).contains(&luma) {
                continue;
            }
            let sat = if max > 0.0 { delta / max } else { 0.0 };
            let score = sat * (1.0 - (luma - 0.6).abs());
            if score > best_score {
                best_score = score;
                best_rgb = Some((p[0], p[1], p[2]));
            }
        }
    }

    let (mut r, mut g, mut b) = best_rgb?;
    // Gently brighten toward white if needed so the sampled spot color meets WCAG AA (>= 4.5:1)
    // against `#111111` charcoal.
    for _ in 0..8 {
        if contrast_against_charcoal(r, g, b) >= 4.5 {
            break;
        }
        r = r.saturating_add(((255 - r) / 4).max(8));
        g = g.saturating_add(((255 - g) / 4).max(8));
        b = b.saturating_add(((255 - b) / 4).max(8));
    }

    if contrast_against_charcoal(r, g, b) < 4.5 {
        return None;
    }

    Some(format!("#{r:02x}{g:02x}{b:02x}"))
}

pub fn mime_for_image_format(fmt: ImageFormat) -> &'static str {
    match fmt {
        ImageFormat::Jpeg => "image/jpeg",
        ImageFormat::Png => "image/png",
        ImageFormat::WebP => "image/webp",
        ImageFormat::Gif => "image/gif",
        ImageFormat::Bmp => "image/bmp",
        ImageFormat::Avif => "image/avif",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_zip_slip_paths() {
        assert!(!is_safe_archive_path("../evil.jpg"));
        assert!(!is_safe_archive_path("a/../../evil.jpg"));
        assert!(!is_safe_archive_path("/etc/passwd"));
        assert!(!is_safe_archive_path(r"C:\Windows\win.ini"));
        assert!(!is_safe_archive_path("bad\0name.png"));
        assert!(is_safe_archive_path("chapter 01/page_001.jpg"));
    }

    #[test]
    fn enforces_bounded_read() {
        let data = vec![1u8; 100];
        assert!(read_bounded(Cursor::new(&data), 100).is_ok());
        assert!(matches!(
            read_bounded(Cursor::new(&data), 50),
            Err(FormatError::SecurityLimit(_))
        ));
    }

    #[test]
    fn sampled_spot_color_meets_wcag_aa_contrast_or_falls_back() {
        // Monochrome gray cover -> falls back to None
        let mono = DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
            32,
            32,
            image::Rgb([90, 90, 90]),
        ));
        assert!(sample_spot_color(&mono).is_none());

        // Vibrant dark-ish crimson cover -> brightened to meet >= 4.5:1 on #111111
        let crimson = DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
            32,
            32,
            image::Rgb([180, 35, 35]),
        ));
        let hex = sample_spot_color(&crimson).expect("should sample vibrant color");
        let r = u8::from_str_radix(&hex[1..3], 16).expect("r");
        let g = u8::from_str_radix(&hex[3..5], 16).expect("g");
        let b = u8::from_str_radix(&hex[5..7], 16).expect("b");
        assert!(contrast_against_charcoal(r, g, b) >= 4.5);
    }

    #[test]
    fn is_safe_archive_path_rejects_absolute_and_traversal() {
        assert!(is_safe_archive_path("images/page1.png"));
        assert!(is_safe_archive_path("dir/images/page1.png"));
        // Backslashes are normalized to '/', so this has no ".." segment.
        assert!(is_safe_archive_path(r"images\page1.png"));
        assert!(!is_safe_archive_path("../evil.png"));
        assert!(!is_safe_archive_path("a/../evil.png"));
        assert!(!is_safe_archive_path(r"a\..\evil.png"));
        assert!(!is_safe_archive_path("/evil.png"));
        assert!(!is_safe_archive_path("C:/evil.png"));
        assert!(!is_safe_archive_path(""));
        assert!(!is_safe_archive_path("a/b\0c"));
    }

    #[test]
    fn read_bounded_caps_a_lying_stream() {
        let ten: Vec<u8> = (0..10).collect();
        // Under the cap: succeeds with exactly the bytes read.
        let ok = read_bounded(&ten[..], 10).expect("within limit");
        assert_eq!(ok, ten);
        // Over the cap: the stream keeps producing, so it must be rejected.
        assert!(matches!(
            read_bounded(&ten[..], 5),
            Err(FormatError::SecurityLimit(_))
        ));
    }

    #[test]
    fn validate_and_probe_image_rejects_absurd_dimensions() {
        let img = image::RgbImage::from_pixel(1, 1, image::Rgb([0, 0, 0]));
        let mut png = Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(img)
            .write_to(&mut png, ImageFormat::Png)
            .expect("encode");
        let bytes = png.into_inner();

        // A valid 1x1 image passes the probe.
        let (w, h, mime) = validate_and_probe_image(&bytes).expect("valid png");
        assert_eq!((w, h), (1, 1));
        assert_eq!(mime, "image/png");

        // Garbage is an error, never a panic.
        assert!(validate_and_probe_image(b"not an image at all").is_err());
    }

    #[test]
    fn ui_theme_pairs_meet_wcag_aa() {
        // Mirrors src/styles/tokens.css. Every text/background pair the UI uses
        // must stay >= 4.5:1 (WCAG AA for normal text) in every shipped theme.
        fn ratio(fg: (u8, u8, u8), bg: (u8, u8, u8)) -> f64 {
            let l = |(r, g, b): (u8, u8, u8)| {
                let ch = |c: u8| {
                    let c = f64::from(c) / 255.0;
                    if c <= 0.04045 {
                        c / 12.92
                    } else {
                        ((c + 0.055) / 1.055).powf(2.4)
                    }
                };
                0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
            };
            let (a, b) = (l(fg), l(bg));
            let (hi, lo) = if a >= b { (a, b) } else { (b, a) };
            (hi + 0.05) / (lo + 0.05)
        }
        let canvas = [(0x11, 0x11, 0x11), (0x00, 0x00, 0x00), (0xf3, 0xef, 0xe6)];
        let surface = [(0x1b, 0x1b, 0x1b), (0x00, 0x00, 0x00), (0xff, 0xff, 0xff)];
        let primary = [(0xf5, 0xf2, 0xea), (0xff, 0xff, 0xff), (0x11, 0x11, 0x11)];
        let secondary = [(0xb9, 0xb5, 0xaa), (0xe5, 0xe5, 0xe5), (0x4a, 0x47, 0x40)];
        let accent = [(0xf0, 0xc4, 0x3b), (0xff, 0xee, 0x00), (0xb8, 0x34, 0x2a)];
        for i in 0..3 {
            for (fg, label) in [
                (primary[i], "primary"),
                (secondary[i], "secondary"),
                (accent[i], "accent"),
            ] {
                for (bg, bg_label) in [(canvas[i], "canvas"), (surface[i], "surface")] {
                    let r = ratio(fg, bg);
                    assert!(r >= 4.5, "theme {i}: {label} on {bg_label} is {r:.2}");
                }
            }
        }
    }

    #[test]
    fn decode_image_safely_rejects_garbage_without_panicking() {
        assert!(decode_image_safely(b"definitely not an image").is_err());
    }
}
