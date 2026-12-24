//! Offline image analysis for comic readers:
//! - Conservative automatic margin/border crop detection (<= 12% per edge)
//! - Gutter-projection comic panel detection for Guided Panel View (LTR/RTL)

use crate::db::{CropMarginsDto, PanelRectInput};
use image::{imageops::FilterType, GenericImageView};

const MAX_CROP_FRACTION: f64 = 0.12;
const ANALYSIS_MAX_DIM: u32 = 320;

fn luminance(r: u8, g: u8, b: u8) -> f32 {
    0.299 * f32::from(r) + 0.587 * f32::from(g) + 0.114 * f32::from(b)
}

fn load_small_luma(bytes: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    let img = image::load_from_memory(bytes).ok()?;
    let (w, h) = img.dimensions();
    if w < 16 || h < 16 {
        return None;
    }
    let scale = (ANALYSIS_MAX_DIM as f32 / w.max(h) as f32).min(1.0);
    let sw = ((w as f32 * scale).round() as u32).max(16);
    let sh = ((h as f32 * scale).round() as u32).max(16);
    let resized = img.resize_exact(sw, sh, FilterType::Triangle).to_luma8();
    Some((sw, sh, resized.into_raw()))
}

fn is_uniform_border_line(vals: impl Iterator<Item = u8>, ref_luma: u8) -> bool {
    let mut total = 0usize;
    let mut matching = 0usize;
    for v in vals {
        total += 1;
        if v.abs_diff(ref_luma) <= 18 {
            matching += 1;
        }
    }
    total > 0 && (matching as f64 / total as f64) >= 0.95
}

/// Detects uniform light or dark scanner borders on each page edge.
/// Clamps conservatively to `MAX_CROP_FRACTION` (12%) per edge so full-bleed art
/// and dark splash pages are never clipped aggressively.
pub fn detect_crop_margins(bytes: &[u8]) -> CropMarginsDto {
    let zero = CropMarginsDto {
        top: 0.0,
        right: 0.0,
        bottom: 0.0,
        left: 0.0,
    };
    let Some((w, h, gray)) = load_small_luma(bytes) else {
        return zero;
    };
    let wu = w as usize;
    let hu = h as usize;
    let max_x = ((wu as f64) * MAX_CROP_FRACTION).floor() as usize;
    let max_y = ((hu as f64) * MAX_CROP_FRACTION).floor() as usize;

    // Sample corner reference luma for light (>= 225) or dark (<= 28) borders only
    let corner_avg = |samples: &[u8]| -> Option<u8> {
        let sum: u32 = samples.iter().map(|&x| u32::from(x)).sum();
        let avg = (sum / samples.len().max(1) as u32) as u8;
        if avg >= 225 || avg <= 28 {
            Some(avg)
        } else {
            None
        }
    };

    let top_ref = corner_avg(&[gray[0], gray[wu - 1]]);
    let bot_ref = corner_avg(&[gray[(hu - 1) * wu], gray[hu * wu - 1]]);
    let left_ref = corner_avg(&[gray[0], gray[(hu - 1) * wu]]);
    let right_ref = corner_avg(&[gray[wu - 1], gray[hu * wu - 1]]);

    let mut top = 0usize;
    if let Some(r) = top_ref {
        while top < max_y
            && is_uniform_border_line(gray[top * wu..(top + 1) * wu].iter().copied(), r)
        {
            top += 1;
        }
    }
    let mut bottom = 0usize;
    if let Some(r) = bot_ref {
        while bottom < max_y
            && is_uniform_border_line(
                gray[(hu - 1 - bottom) * wu..(hu - bottom) * wu]
                    .iter()
                    .copied(),
                r,
            )
        {
            bottom += 1;
        }
    }
    let mut left = 0usize;
    if let Some(r) = left_ref {
        while left < max_x && is_uniform_border_line((0..hu).map(|y| gray[y * wu + left]), r) {
            left += 1;
        }
    }
    let mut right = 0usize;
    if let Some(r) = right_ref {
        while right < max_x
            && is_uniform_border_line((0..hu).map(|y| gray[y * wu + (wu - 1 - right)]), r)
        {
            right += 1;
        }
    }

    // Leave a tiny safety breathing margin (0.5%) so borders aren't razor-clipped
    let to_frac = |px: usize, dim: usize| -> f64 {
        if px < 2 {
            return 0.0;
        }
        ((px as f64 / dim as f64) - 0.005).clamp(0.0, MAX_CROP_FRACTION)
    };

    CropMarginsDto {
        top: to_frac(top, hu),
        right: to_frac(right, wu),
        bottom: to_frac(bottom, hu),
        left: to_frac(left, wu),
    }
}

fn find_bands(is_gutter: &[bool], min_content: usize) -> Vec<(usize, usize)> {
    let mut bands = Vec::new();
    let mut start: Option<usize> = None;
    for (i, &g) in is_gutter.iter().enumerate() {
        if !g && start.is_none() {
            start = Some(i);
        } else if g {
            if let Some(s) = start.take() {
                if i - s >= min_content {
                    bands.push((s, i));
                }
            }
        }
    }
    if let Some(s) = start {
        if is_gutter.len() - s >= min_content {
            bands.push((s, is_gutter.len()));
        }
    }
    bands
}

fn is_gutter_slice(vals: impl Iterator<Item = u8>, gutter_luma: u8) -> bool {
    let mut total = 0usize;
    let mut matches = 0usize;
    for v in vals {
        total += 1;
        if v.abs_diff(gutter_luma) <= 20 {
            matches += 1;
        }
    }
    total > 0 && (matches as f64 / total as f64) >= 0.96
}

fn fallback_grid(direction: &str) -> Vec<PanelRectInput> {
    let mut panels = Vec::with_capacity(4);
    let rtl = direction.eq_ignore_ascii_case("rtl");
    for row in 0..2 {
        for col in 0..2 {
            let c = if rtl { 1 - col } else { col };
            panels.push(PanelRectInput {
                x: 0.02 + c as f64 * 0.49,
                y: 0.02 + row as f64 * 0.49,
                w: 0.47,
                h: 0.47,
                source: Some("auto".to_string()),
            });
        }
    }
    panels
}

/// Detects comic panels via recursive horizontal/vertical gutter projection.
/// Returns normalized rectangles sorted in LTR or RTL reading order.
pub fn detect_panels(bytes: &[u8], direction: &str) -> Vec<PanelRectInput> {
    let Some(img) = image::load_from_memory(bytes).ok() else {
        return fallback_grid(direction);
    };
    let (ow, oh) = img.dimensions();
    if ow < 32 || oh < 32 {
        return fallback_grid(direction);
    }
    let scale = (ANALYSIS_MAX_DIM as f32 / ow.max(oh) as f32).min(1.0);
    let w = ((ow as f32 * scale).round() as usize).max(32);
    let h = ((oh as f32 * scale).round() as usize).max(32);
    let rgb = img
        .resize_exact(w as u32, h as u32, FilterType::Triangle)
        .to_rgb8();
    let mut gray = Vec::with_capacity(w * h);
    for px in rgb.pixels() {
        gray.push(luminance(px[0], px[1], px[2]).round() as u8);
    }

    // Estimate gutter background luma from edge pixels (prefers white or black gutters)
    let mut edge_sum = 0u64;
    let mut edge_count = 0u64;
    for x in 0..w {
        edge_sum += u64::from(gray[x]) + u64::from(gray[(h - 1) * w + x]);
        edge_count += 2;
    }
    let gutter_luma = (edge_sum / edge_count.max(1)) as u8;
    if !(gutter_luma >= 210 || gutter_luma <= 40) {
        return fallback_grid(direction);
    }

    let min_row_h = (h / 12).max(12);
    let min_col_w = (w / 10).max(12);
    let row_gutters: Vec<bool> = (0..h)
        .map(|y| is_gutter_slice(gray[y * w..(y + 1) * w].iter().copied(), gutter_luma))
        .collect();
    let row_bands = find_bands(&row_gutters, min_row_h);
    if row_bands.is_empty() {
        return fallback_grid(direction);
    }

    let rtl = direction.eq_ignore_ascii_case("rtl");
    let mut out = Vec::new();
    for (y0, y1) in row_bands {
        let col_gutters: Vec<bool> = (0..w)
            .map(|x| is_gutter_slice((y0..y1).map(|y| gray[y * w + x]), gutter_luma))
            .collect();
        let mut col_bands = find_bands(&col_gutters, min_col_w);
        if rtl {
            col_bands.reverse();
        }
        if col_bands.is_empty() {
            out.push(PanelRectInput {
                x: 0.02,
                y: y0 as f64 / h as f64,
                w: 0.96,
                h: (y1 - y0) as f64 / h as f64,
                source: Some("auto".to_string()),
            });
        } else {
            for (x0, x1) in col_bands {
                out.push(PanelRectInput {
                    x: x0 as f64 / w as f64,
                    y: y0 as f64 / h as f64,
                    w: (x1 - x0) as f64 / w as f64,
                    h: (y1 - y0) as f64 / h as f64,
                    source: Some("auto".to_string()),
                });
            }
        }
    }

    if out.len() <= 1 || out.len() > 24 {
        fallback_grid(direction)
    } else {
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgb, RgbImage};
    use std::io::Cursor;

    fn encode_png(img: &RgbImage) -> Vec<u8> {
        let mut buf = Vec::new();
        img.write_to(&mut Cursor::new(&mut buf), ImageFormat::Png)
            .expect("png");
        buf
    }

    #[test]
    fn detects_conservative_white_margins_without_clipping_art() {
        let mut img = RgbImage::from_pixel(200, 300, Rgb([255, 255, 255]));
        for y in 20..280 {
            for x in 15..185 {
                img.put_pixel(x, y, Rgb([40, 80, 140]));
            }
        }
        let margins = detect_crop_margins(&encode_png(&img));
        assert!(margins.left > 0.04 && margins.left <= MAX_CROP_FRACTION);
        assert!(margins.right > 0.04 && margins.right <= MAX_CROP_FRACTION);
        assert!(margins.top > 0.03 && margins.top <= MAX_CROP_FRACTION);
        assert!(margins.bottom > 0.03 && margins.bottom <= MAX_CROP_FRACTION);
    }

    #[test]
    fn detects_four_comic_panels_in_ltr_and_rtl_order() {
        let mut img = RgbImage::from_pixel(200, 200, Rgb([255, 255, 255]));
        for (x0, y0, x1, y1) in [
            (10, 10, 90, 90),
            (110, 10, 190, 90),
            (10, 110, 90, 190),
            (110, 110, 190, 190),
        ] {
            for y in y0..y1 {
                for x in x0..x1 {
                    img.put_pixel(x, y, Rgb([20, 20, 20]));
                }
            }
        }
        let bytes = encode_png(&img);
        let ltr = detect_panels(&bytes, "ltr");
        assert_eq!(ltr.len(), 4);
        assert!(ltr[0].x < ltr[1].x);

        let rtl = detect_panels(&bytes, "rtl");
        assert_eq!(rtl.len(), 4);
        assert!(rtl[0].x > rtl[1].x);
    }
}
