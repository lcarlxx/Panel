//! Isolated offline OCR backend.
//!
//! On Windows 10/11, uses the built-in `Windows.Media.Ocr` WinRT engine via the
//! MIT/Apache-2.0 `windows` crate — 100% offline with zero external binaries or
//! model downloads. Isolated under `platform/` so Linux/macOS backends (`ocrs`
//! or Tesseract) can be added cleanly later.

use image::DynamicImage;

#[cfg(target_os = "windows")]
pub fn recognize_image_text(img: &DynamicImage) -> Result<String, String> {
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;

    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .map_err(|e| format!("Windows OCR engine unavailable for current profile language: {e}"))?;

    let max_dim = OcrEngine::MaxImageDimension().unwrap_or(2600).min(2400);
    let scaled;
    let work_img = if img.width() > max_dim || img.height() > max_dim {
        scaled = img.thumbnail(max_dim, max_dim);
        &scaled
    } else {
        img
    };

    let rgba = work_img.to_rgba8();
    let (w, h) = rgba.dimensions();
    if w == 0 || h == 0 {
        return Ok(String::new());
    }

    let writer = DataWriter::new().map_err(|e| format!("OCR buffer init failed: {e}"))?;
    writer
        .WriteBytes(rgba.as_raw())
        .map_err(|e| format!("OCR buffer write failed: {e}"))?;
    let buffer = writer
        .DetachBuffer()
        .map_err(|e| format!("OCR buffer detach failed: {e}"))?;

    let bitmap =
        SoftwareBitmap::CreateCopyFromBuffer(&buffer, BitmapPixelFormat::Rgba8, w as i32, h as i32)
            .map_err(|e| format!("OCR bitmap creation failed: {e}"))?;

    let op = engine
        .RecognizeAsync(&bitmap)
        .map_err(|e| format!("OCR recognition start failed: {e}"))?;
    let result = op
        .join()
        .map_err(|e| format!("OCR recognition failed: {e}"))?;
    let text = result
        .Text()
        .map_err(|e| format!("OCR result read failed: {e}"))?;
    Ok(text.to_string())
}

#[cfg(not(target_os = "windows"))]
pub fn recognize_image_text(_img: &DynamicImage) -> Result<String, String> {
    Err(
        "Offline OCR is currently implemented for Windows; Linux/macOS support planned."
            .to_string(),
    )
}
