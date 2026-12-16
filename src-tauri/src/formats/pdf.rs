//! On-demand PDF rendering via `pdfium-render` (dynamically loads BSD-licensed `pdfium.dll`).

use crate::formats::security::MAX_IMAGE_DIMENSION;
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use image::ImageFormat;
use pdfium_render::prelude::*;
use std::io::Cursor;
use std::path::{Path, PathBuf};

fn bind_pdfium(search_dirs: &[PathBuf]) -> Result<Pdfium, FormatError> {
    // 1. Explicit environment override (useful for dev / CI)
    if let Ok(env_path) = std::env::var("PDFIUM_DLL_PATH") {
        let p = PathBuf::from(&env_path);
        let target = if p.is_dir() {
            Pdfium::pdfium_platform_library_name_at_path(&p)
        } else {
            p
        };
        if let Ok(bindings) = Pdfium::bind_to_library(target) {
            return Ok(Pdfium::new(bindings));
        }
    }

    // 2. App resource dirs & executable dir
    for dir in search_dirs {
        let candidate = Pdfium::pdfium_platform_library_name_at_path(dir);
        if candidate.exists() {
            if let Ok(bindings) = Pdfium::bind_to_library(&candidate) {
                return Ok(Pdfium::new(bindings));
            }
        }
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = Pdfium::pdfium_platform_library_name_at_path(dir);
            if candidate.exists() {
                if let Ok(bindings) = Pdfium::bind_to_library(&candidate) {
                    return Ok(Pdfium::new(bindings));
                }
            }
        }
    }

    // 3. System library search path
    Pdfium::bind_to_system_library()
        .map(Pdfium::new)
        .map_err(|_| {
            FormatError::PdfiumUnavailable(
                "PDFium library (pdfium.dll) not found. Install a release build or place pdfium.dll next to Panel.".to_string(),
            )
        })
}

fn map_pdf_err(err: PdfiumError) -> FormatError {
    let msg = err.to_string();
    let lower = msg.to_ascii_lowercase();
    if lower.contains("password") || lower.contains("security") {
        FormatError::PasswordProtected
    } else {
        FormatError::Corrupt(format!("invalid PDF document: {msg}"))
    }
}

pub fn inspect(path: &Path, search_dirs: &[PathBuf]) -> Result<DocumentSummary, FormatError> {
    // Quick header sanity check even before loading PDFium so obviously corrupt non-PDFs
    // report a clear corrupt error immediately.
    let header = std::fs::read(path).map_err(FormatError::Io)?;
    if header.len() < 5
        || !header[..header.len().min(1024)]
            .windows(5)
            .any(|w| w == b"%PDF-")
    {
        return Err(FormatError::Corrupt(
            "file does not contain a valid PDF header".to_string(),
        ));
    }

    let pdfium = bind_pdfium(search_dirs)?;
    let doc = pdfium.load_pdf_from_file(path, None).map_err(map_pdf_err)?;
    let count = usize::try_from(doc.pages().len()).unwrap_or(0);
    if count == 0 {
        return Err(FormatError::EmptyDocument);
    }

    Ok(DocumentSummary {
        format: ComicFormat::Pdf,
        page_count: count,
        comic_info: None,
        is_text_document: false,
    })
}

pub fn render_page(
    path: &Path,
    page_index: usize,
    target_width: u32,
    search_dirs: &[PathBuf],
) -> Result<PageContent, FormatError> {
    let pdfium = bind_pdfium(search_dirs)?;
    let doc = pdfium.load_pdf_from_file(path, None).map_err(map_pdf_err)?;

    let idx = i32::try_from(page_index).map_err(|_| FormatError::PageOutOfRange)?;
    let page = doc
        .pages()
        .get(idx)
        .map_err(|_| FormatError::PageOutOfRange)?;

    let clamped_w = target_width.clamp(240, MAX_IMAGE_DIMENSION.min(4096)) as i32;
    let render_config = PdfRenderConfig::new()
        .set_target_width(clamped_w)
        .set_maximum_height(MAX_IMAGE_DIMENSION.min(6144) as i32);

    let image = page
        .render_with_config(&render_config)
        .map_err(map_pdf_err)?
        .as_image()
        .map_err(map_pdf_err)?;

    let w = image.width();
    let h = image.height();
    let mut out = Cursor::new(Vec::new());
    image
        .write_to(&mut out, ImageFormat::Png)
        .map_err(|e| FormatError::Corrupt(format!("failed to encode PDF page: {e}")))?;

    Ok(PageContent::Image {
        bytes: out.into_inner(),
        mime_type: "image/png".to_string(),
        width: Some(w),
        height: Some(h),
    })
}

/// Extracts embedded text directly from a PDF page's text layer without OCR.
pub fn extract_page_text(
    path: &Path,
    page_index: usize,
    search_dirs: &[PathBuf],
) -> Result<String, FormatError> {
    let pdfium = bind_pdfium(search_dirs)?;
    let doc = pdfium.load_pdf_from_file(path, None).map_err(map_pdf_err)?;
    let idx = i32::try_from(page_index).map_err(|_| FormatError::PageOutOfRange)?;
    let page = doc
        .pages()
        .get(idx)
        .map_err(|_| FormatError::PageOutOfRange)?;
    let text = page.text().map_err(map_pdf_err)?.all();
    Ok(text)
}
