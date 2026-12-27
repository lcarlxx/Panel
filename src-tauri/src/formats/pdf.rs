//! On-demand PDF rendering via `pdfium-render` (dynamically loads BSD-licensed `pdfium.dll`).

use crate::formats::security::MAX_IMAGE_DIMENSION;
use crate::formats::{ComicFormat, DocumentSummary, FormatError, PageContent};
use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use pdfium_render::prelude::*;
use std::collections::HashMap;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::SystemTime;

type PdfStamp = (u64, Option<SystemTime>);

enum PdfReq {
    Inspect {
        path: PathBuf,
        reply: mpsc::Sender<Result<DocumentSummary, FormatError>>,
    },
    Render {
        path: PathBuf,
        stamp: Option<PdfStamp>,
        page_index: usize,
        target_width: u32,
        reply: mpsc::Sender<Result<PageContent, FormatError>>,
    },
    ExtractText {
        path: PathBuf,
        stamp: Option<PdfStamp>,
        page_index: usize,
        reply: mpsc::Sender<Result<String, FormatError>>,
    },
    ClearCache,
}

fn pdf_stamp(path: &Path) -> Option<PdfStamp> {
    let meta = std::fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()))
}

const MAX_CACHED_PDF_DOCS: usize = 3;

static PDF_WORKER: OnceLock<Result<Mutex<mpsc::Sender<PdfReq>>, String>> = OnceLock::new();

fn pdf_worker_tx(
    search_dirs: &[PathBuf],
) -> Result<&'static Mutex<mpsc::Sender<PdfReq>>, FormatError> {
    match PDF_WORKER.get_or_init(|| {
        // Verify PDFium binds cleanly on the shared process handle before spawning actor.
        let pdfium = shared_pdfium(search_dirs).map_err(|e| e.to_string())?;
        let (tx, rx) = mpsc::channel::<PdfReq>();
        std::thread::Builder::new()
            .name("panel-pdfium-actor".to_string())
            .spawn(move || {
                // Keep a small LRU of open PdfDocument handles confined to this single thread
                // so `!Send` PDFium handles are never shared across threads (`PERF-03`).
                let mut docs: HashMap<PathBuf, (Option<PdfStamp>, u64, PdfDocument<'static>)> =
                    HashMap::new();
                let mut access_seq: u64 = 0;
                while let Ok(req) = rx.recv() {
                    match req {
                        PdfReq::ClearCache => docs.clear(),
                        PdfReq::Inspect { path, reply } => {
                            let res = (|| {
                                let doc = pdfium
                                    .load_pdf_from_file(&path, None)
                                    .map_err(map_pdf_err)?;
                                let count = usize::try_from(doc.pages().len()).unwrap_or(0);
                                if count == 0 {
                                    return Err(FormatError::EmptyDocument);
                                }
                                Ok(DocumentSummary {
                                    format: ComicFormat::Pdf,
                                    page_count: count,
                                    is_text_document: false,
                                })
                            })();
                            let _ = reply.send(res);
                        }
                        PdfReq::Render {
                            path,
                            stamp,
                            page_index,
                            target_width,
                            reply,
                        } => {
                            let res = (|| {
                                access_seq = access_seq.wrapping_add(1);
                                let needs_reload = docs
                                    .get(&path)
                                    .map(|(cs, _, _)| *cs != stamp)
                                    .unwrap_or(true);
                                if needs_reload {
                                    if docs.len() >= MAX_CACHED_PDF_DOCS
                                        && !docs.contains_key(&path)
                                    {
                                        if let Some(evict) = docs
                                            .iter()
                                            .min_by_key(|(_, (_, seq, _))| *seq)
                                            .map(|(k, _)| k.clone())
                                        {
                                            docs.remove(&evict);
                                        }
                                    }
                                    let loaded = pdfium
                                        .load_pdf_from_file(&path, None)
                                        .map_err(map_pdf_err)?;
                                    docs.insert(path.clone(), (stamp, access_seq, loaded));
                                } else if let Some(entry) = docs.get_mut(&path) {
                                    entry.1 = access_seq;
                                }
                                let (_, _, doc) =
                                    docs.get(&path).ok_or(FormatError::PageOutOfRange)?;
                                let idx = i32::try_from(page_index)
                                    .map_err(|_| FormatError::PageOutOfRange)?;
                                let page = doc
                                    .pages()
                                    .get(idx)
                                    .map_err(|_| FormatError::PageOutOfRange)?;
                                let clamped_w =
                                    target_width.clamp(240, MAX_IMAGE_DIMENSION.min(6400)) as i32;
                                let render_config = PdfRenderConfig::new()
                                    .set_target_width(clamped_w)
                                    .set_maximum_height(MAX_IMAGE_DIMENSION.min(9600) as i32);
                                let image = page
                                    .render_with_config(&render_config)
                                    .map_err(map_pdf_err)?
                                    .as_image()
                                    .map_err(map_pdf_err)?;
                                let w = image.width();
                                let h = image.height();
                                let mut out = Cursor::new(Vec::new());
                                let encoder = PngEncoder::new_with_quality(
                                    &mut out,
                                    CompressionType::Fast,
                                    FilterType::Sub,
                                );
                                image.write_with_encoder(encoder).map_err(|e| {
                                    FormatError::Corrupt(format!("failed to encode PDF page: {e}"))
                                })?;
                                Ok(PageContent::Image {
                                    bytes: out.into_inner(),
                                    mime_type: "image/png".to_string(),
                                    width: Some(w),
                                    height: Some(h),
                                })
                            })();
                            let _ = reply.send(res);
                        }
                        PdfReq::ExtractText {
                            path,
                            stamp,
                            page_index,
                            reply,
                        } => {
                            let res = (|| {
                                access_seq = access_seq.wrapping_add(1);
                                let needs_reload = docs
                                    .get(&path)
                                    .map(|(cs, _, _)| *cs != stamp)
                                    .unwrap_or(true);
                                if needs_reload {
                                    if docs.len() >= MAX_CACHED_PDF_DOCS
                                        && !docs.contains_key(&path)
                                    {
                                        if let Some(evict) = docs
                                            .iter()
                                            .min_by_key(|(_, (_, seq, _))| *seq)
                                            .map(|(k, _)| k.clone())
                                        {
                                            docs.remove(&evict);
                                        }
                                    }
                                    let loaded = pdfium
                                        .load_pdf_from_file(&path, None)
                                        .map_err(map_pdf_err)?;
                                    docs.insert(path.clone(), (stamp, access_seq, loaded));
                                } else if let Some(entry) = docs.get_mut(&path) {
                                    entry.1 = access_seq;
                                }
                                let (_, _, doc) =
                                    docs.get(&path).ok_or(FormatError::PageOutOfRange)?;
                                let idx = i32::try_from(page_index)
                                    .map_err(|_| FormatError::PageOutOfRange)?;
                                let page = doc
                                    .pages()
                                    .get(idx)
                                    .map_err(|_| FormatError::PageOutOfRange)?;
                                page.text().map_err(map_pdf_err).map(|t| t.all())
                            })();
                            let _ = reply.send(res);
                        }
                    }
                }
            })
            .map_err(|e| format!("failed to spawn PDFium worker: {e}"))?;
        Ok(Mutex::new(tx))
    }) {
        Ok(tx) => Ok(tx),
        Err(msg) => Err(FormatError::PdfiumUnavailable(msg.clone())),
    }
}

pub fn clear_document_cache() {
    if let Some(Ok(tx)) = PDF_WORKER.get() {
        if let Ok(guard) = tx.lock() {
            let _ = guard.send(PdfReq::ClearCache);
        }
    }
}

/// The live PDFium instance for this process.
///
/// PDFium is process-global (`FPDF_InitLibrary` / `FPDF_DestroyLibrary`) and is not cheap to
/// reload: once a `Pdfium` is dropped, a later `bind_to_library` in the same process fails and
/// every PDF page renders as "pdfium.dll not found". Binding once and sharing the handle keeps
/// scanning, thumbnails, paging, and OCR working across arbitrarily many calls.
pub fn shared_pdfium(search_dirs: &[PathBuf]) -> Result<&'static Pdfium, FormatError> {
    static PDFIUM: OnceLock<Result<Pdfium, String>> = OnceLock::new();
    match PDFIUM.get_or_init(|| bind_pdfium(search_dirs).map_err(|e| e.to_string())) {
        Ok(pdfium) => Ok(pdfium),
        Err(message) => Err(FormatError::PdfiumUnavailable(message.clone())),
    }
}

fn bind_pdfium(search_dirs: &[PathBuf]) -> Result<Pdfium, FormatError> {
    // 1. Explicit environment override (useful for dev / CI)
    if let Ok(env_path) = std::env::var("PDFIUM_DLL_PATH") {
        let p = PathBuf::from(&env_path);
        let target = if p.is_dir() {
            Pdfium::pdfium_platform_library_name_at_path(&p)
        } else {
            p
        };
        if let Some(pdfium) = try_bind(&target) {
            return Ok(pdfium);
        }
    }

    // 2. App resource dirs & executable dir
    for dir in search_dirs {
        let candidate = Pdfium::pdfium_platform_library_name_at_path(dir);
        if let Some(pdfium) = try_bind(&candidate) {
            return Ok(pdfium);
        }
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let candidate = Pdfium::pdfium_platform_library_name_at_path(dir);
            if let Some(pdfium) = try_bind(&candidate) {
                return Ok(pdfium);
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

/// Attempts to load PDFium bindings from `candidate`.
///
/// `pdfium-render` feeding a bare directory to `LoadLibraryExW` fails with
/// `ERROR_MOD_NOT_FOUND` (126) on Windows; only a path to the actual file loads. When
/// `candidate` is a directory, the platform library name is appended before binding.
fn try_bind(candidate: &std::path::Path) -> Option<Pdfium> {
    let path = if candidate.is_dir() {
        Pdfium::pdfium_platform_library_name_at_path(candidate)
    } else {
        candidate.to_path_buf()
    };
    if !path.exists() {
        return None;
    }
    Pdfium::bind_to_library(&path).ok().map(Pdfium::new)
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
    // Quick header sanity check (first 1 KiB only) even before loading PDFium so obviously
    // corrupt non-PDFs report a clear corrupt error immediately without reading huge files.
    let mut header = [0u8; 1024];
    let mut file = std::fs::File::open(path).map_err(FormatError::Io)?;
    let n = file.read(&mut header).map_err(FormatError::Io)?;
    if n < 5 || !header[..n].windows(5).any(|w| w == b"%PDF-") {
        return Err(FormatError::Corrupt(
            "file does not contain a valid PDF header".to_string(),
        ));
    }

    let tx = pdf_worker_tx(search_dirs)?;
    let (reply_tx, reply_rx) = mpsc::channel();
    let req = PdfReq::Inspect {
        path: path.to_path_buf(),
        reply: reply_tx,
    };
    tx.lock()
        .map_err(|_| FormatError::Corrupt("PDFium worker lock poisoned".to_string()))?
        .send(req)
        .map_err(|_| FormatError::Corrupt("PDFium worker terminated".to_string()))?;
    reply_rx
        .recv()
        .map_err(|_| FormatError::Corrupt("PDFium worker dropped inspect reply".to_string()))?
}

pub fn render_page(
    path: &Path,
    page_index: usize,
    target_width: u32,
    search_dirs: &[PathBuf],
) -> Result<PageContent, FormatError> {
    let tx = pdf_worker_tx(search_dirs)?;
    let (reply_tx, reply_rx) = mpsc::channel();
    let req = PdfReq::Render {
        path: path.to_path_buf(),
        stamp: pdf_stamp(path),
        page_index,
        target_width,
        reply: reply_tx,
    };
    tx.lock()
        .map_err(|_| FormatError::Corrupt("PDF worker lock poisoned".to_string()))?
        .send(req)
        .map_err(|_| FormatError::Corrupt("PDF worker channel closed".to_string()))?;
    reply_rx
        .recv()
        .map_err(|_| FormatError::Corrupt("PDF worker failed to respond".to_string()))?
}

/// Extracts embedded text directly from a PDF page's text layer without OCR.
pub fn extract_page_text(
    path: &Path,
    page_index: usize,
    search_dirs: &[PathBuf],
) -> Result<String, FormatError> {
    let tx = pdf_worker_tx(search_dirs)?;
    let (reply_tx, reply_rx) = mpsc::channel();
    let req = PdfReq::ExtractText {
        path: path.to_path_buf(),
        stamp: pdf_stamp(path),
        page_index,
        reply: reply_tx,
    };
    tx.lock()
        .map_err(|_| FormatError::Corrupt("PDF worker lock poisoned".to_string()))?
        .send(req)
        .map_err(|_| FormatError::Corrupt("PDF worker channel closed".to_string()))?;
    reply_rx
        .recv()
        .map_err(|_| FormatError::Corrupt("PDF worker failed to respond".to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Regression test: PDFium is process-global, and dropping the `Pdfium` handle used to
    /// make every later bind fail ("pdfium.dll not found") because `FPDF_InitLibrary` cannot
    /// be re-run after `FPDF_DestroyLibrary`. Repeated lookups must return the same instance.
    ///
    /// Only meaningful on a machine with a local `pdfium.dll` (CI downloads one); otherwise
    /// the lookup legitimately fails and there is nothing to compare.
    #[test]
    fn shared_pdfium_is_not_dropped_between_calls() {
        let Some(dir) = local_pdfium_dir() else {
            eprintln!("skipping: no local pdfium.dll");
            return;
        };
        let dirs = [dir];

        let first = shared_pdfium(&dirs).is_ok();
        for attempt in 1..=5 {
            assert_eq!(
                shared_pdfium(&dirs).is_ok(),
                first,
                "pdfium availability changed on attempt {attempt}"
            );
        }
        if first {
            assert!(
                std::ptr::eq(
                    shared_pdfium(&dirs).expect("shared pdfium"),
                    shared_pdfium(&dirs).expect("shared pdfium"),
                ),
                "shared_pdfium must return one stable instance"
            );
        }
    }

    fn local_pdfium_dir() -> Option<PathBuf> {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("libs")
            .join("x64");
        let has_dll = ["pdfium.dll", "libpdfium.so", "libpdfium.dylib"]
            .iter()
            .any(|name| dir.join(name).is_file());
        has_dll.then_some(dir)
    }
}
