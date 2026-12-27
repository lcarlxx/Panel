pub mod cb7;
pub mod cba;
pub mod cbr;
pub mod cbt;
pub mod cbz;
pub mod epub;
pub mod epub_rich;
pub mod panel_detect;
pub mod pdf;
pub mod security;
pub mod txt;

/// Clears all in-memory archive/document index caches (called when watched files change).
pub fn clear_archive_caches() {
    cbz::clear_index_cache();
    cbr::clear_index_cache();
    cb7::clear_index_cache();
    cbt::clear_index_cache();
    pdf::clear_document_cache();
}

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ComicFormat {
    Cbz,
    Cbr,
    Cb7,
    Cbt,
    Cba,
    Pdf,
    Epub,
    Txt,
}

impl ComicFormat {
    pub fn from_path(path: &Path) -> Option<Self> {
        let ext = path.extension()?.to_str()?.to_ascii_lowercase();
        match ext.as_str() {
            "cbz" => Some(Self::Cbz),
            "cbr" => Some(Self::Cbr),
            "cb7" => Some(Self::Cb7),
            "cbt" => Some(Self::Cbt),
            "cba" => Some(Self::Cba),
            "pdf" => Some(Self::Pdf),
            "epub" => Some(Self::Epub),
            "txt" => Some(Self::Txt),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Cbz => "cbz",
            Self::Cbr => "cbr",
            Self::Cb7 => "cb7",
            Self::Cbt => "cbt",
            Self::Cba => "cba",
            Self::Pdf => "pdf",
            Self::Epub => "epub",
            Self::Txt => "txt",
        }
    }

    pub fn is_text_document(self) -> bool {
        matches!(self, Self::Epub | Self::Txt)
    }
}

#[derive(Debug, Error)]
pub enum FormatError {
    #[error("Unsupported file format.")]
    UnsupportedFormat,
    #[error("This file is password-protected or DRM-encrypted and cannot be opened.")]
    PasswordProtected,
    #[error("This file could not be read: {0}")]
    Corrupt(String),
    #[error("Blocked for safety: {0}")]
    SecurityLimit(String),
    #[error("No readable pages were found in this file.")]
    EmptyDocument,
    #[error("Requested page index is out of range.")]
    PageOutOfRange,
    #[error("{0}")]
    PdfiumUnavailable(String),
    #[error("Could not access file on disk: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone)]
pub struct DocumentSummary {
    pub format: ComicFormat,
    pub page_count: usize,
    pub is_text_document: bool,
}

#[derive(Debug, Clone)]
pub enum PageContent {
    Image {
        bytes: Vec<u8>,
        mime_type: String,
        width: Option<u32>,
        height: Option<u32>,
    },
    TextChapter {
        title: String,
        paragraphs: Vec<String>,
        html: Option<String>,
        chapter_index: usize,
        total_chapters: usize,
    },
}

pub fn inspect_document(
    path: &Path,
    pdfium_dirs: &[PathBuf],
) -> Result<DocumentSummary, FormatError> {
    let fmt = ComicFormat::from_path(path).ok_or(FormatError::UnsupportedFormat)?;
    match fmt {
        ComicFormat::Cbz => cbz::inspect(path),
        ComicFormat::Cbr => cbr::inspect(path),
        ComicFormat::Cb7 => cb7::inspect(path),
        ComicFormat::Cbt => cbt::inspect(path),
        ComicFormat::Cba => cba::inspect(path),
        ComicFormat::Pdf => pdf::inspect(path, pdfium_dirs),
        ComicFormat::Epub => epub::inspect(path),
        ComicFormat::Txt => txt::inspect(path),
    }
}

pub fn read_document_page(
    path: &Path,
    page_index: usize,
    target_width: Option<u32>,
    pdfium_dirs: &[PathBuf],
) -> Result<PageContent, FormatError> {
    let fmt = ComicFormat::from_path(path).ok_or(FormatError::UnsupportedFormat)?;
    match fmt {
        ComicFormat::Cbz => cbz::read_page(path, page_index),
        ComicFormat::Cbr => cbr::read_page(path, page_index),
        ComicFormat::Cb7 => cb7::read_page(path, page_index),
        ComicFormat::Cbt => cbt::read_page(path, page_index),
        ComicFormat::Cba => cba::read_page(path, page_index),
        ComicFormat::Pdf => {
            pdf::render_page(path, page_index, target_width.unwrap_or(2400), pdfium_dirs)
        }
        ComicFormat::Epub => epub::read_chapter(path, page_index),
        ComicFormat::Txt => txt::read_page(path, page_index),
    }
}

/// Generates a cover JPEG thumbnail (plus optional sampled spot accent color) for any
/// supported format. Text documents return a clean stylized placeholder thumbnail error
/// handled by the UI.
pub fn generate_cover_thumbnail(
    path: &Path,
    max_width: u32,
    max_height: u32,
    pdfium_dirs: &[PathBuf],
) -> Result<(Vec<u8>, Option<String>), FormatError> {
    if ComicFormat::from_path(path) == Some(ComicFormat::Epub) {
        let cover_bytes = epub::extract_cover(path)?;
        let img = security::decode_image_safely(&cover_bytes)?;
        return security::create_thumbnail_and_accent(&img, max_width, max_height);
    }
    let page = read_document_page(path, 0, Some(max_width.max(360)), pdfium_dirs)?;
    match page {
        PageContent::Image { bytes, .. } => {
            let img = security::decode_image_safely(&bytes)?;
            security::create_thumbnail_and_accent(&img, max_width, max_height)
        }
        PageContent::TextChapter { .. } => Err(FormatError::UnsupportedFormat),
    }
}

/// Generates a cover JPEG thumbnail from a specific 0-based page index (or the default
/// cover when `page_index` is `None` or `Some(0)`).
pub fn generate_cover_thumbnail_at_page(
    path: &Path,
    page_index: Option<usize>,
    max_width: u32,
    max_height: u32,
    pdfium_dirs: &[PathBuf],
) -> Result<(Vec<u8>, Option<String>), FormatError> {
    match page_index {
        None | Some(0) => generate_cover_thumbnail(path, max_width, max_height, pdfium_dirs),
        Some(idx) => {
            let page = read_document_page(path, idx, Some(max_width.max(360)), pdfium_dirs)?;
            match page {
                PageContent::Image { bytes, .. } => {
                    let img = security::decode_image_safely(&bytes)?;
                    security::create_thumbnail_and_accent(&img, max_width, max_height)
                }
                PageContent::TextChapter { .. } => Err(FormatError::UnsupportedFormat),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageFormat, Rgb, RgbImage};
    use std::io::{Cursor, Write};

    fn synthetic_png(w: u32, h: u32, color: [u8; 3]) -> Vec<u8> {
        let img = RgbImage::from_pixel(w, h, Rgb(color));
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, ImageFormat::Png)
            .expect("encode synthetic png");
        out.into_inner()
    }

    fn temp_test_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("panel_fmt_test_{tag}_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create temp test dir");
        dir
    }

    #[test]
    fn reads_synthetic_cbz_with_natural_order() {
        let dir = temp_test_dir("cbz");
        let path = dir.join("sample.cbz");
        let file = std::fs::File::create(&path).expect("create cbz");
        let mut writer = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default();

        // Write out of order + junk entries
        writer.start_file("page10.png", opts).expect("p10");
        writer
            .write_all(&synthetic_png(64, 96, [20, 40, 220]))
            .expect("w10");
        writer.start_file("page2.png", opts).expect("p2");
        writer
            .write_all(&synthetic_png(80, 120, [240, 190, 40]))
            .expect("w2");
        writer.start_file("__MACOSX/page2.png", opts).expect("junk");
        writer.write_all(b"junk").expect("wjunk");
        writer.start_file("Thumbs.db", opts).expect("thumbs");
        writer.write_all(b"junk").expect("wthumbs");
        writer.finish().expect("finish cbz");

        let summary = inspect_document(&path, &[]).expect("inspect cbz");
        assert_eq!(summary.format, ComicFormat::Cbz);
        assert_eq!(summary.page_count, 2);

        // Page 0 must be page2.png (80x120), NOT page10.png (64x96)
        match read_document_page(&path, 0, None, &[]).expect("page 0") {
            PageContent::Image { width, height, .. } => {
                assert_eq!((width, height), (Some(80), Some(120)));
            }
            _ => panic!("expected image"),
        }

        // Thumbnail & spot color sampling
        let (thumb_bytes, accent) =
            generate_cover_thumbnail(&path, 200, 300, &[]).expect("thumbnail");
        assert!(!thumb_bytes.is_empty());
        assert!(accent.is_some());

        // Corrupt CBZ never crashes
        let corrupt = dir.join("corrupt.cbz");
        std::fs::write(&corrupt, b"not a zip file").expect("write corrupt");
        assert!(matches!(
            inspect_document(&corrupt, &[]),
            Err(FormatError::Corrupt(_))
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_synthetic_cbt() {
        let dir = temp_test_dir("cbt");
        let path = dir.join("sample.cbt");
        {
            let file = std::fs::File::create(&path).expect("create cbt");
            let mut builder = tar::Builder::new(file);
            let p1 = synthetic_png(50, 70, [200, 50, 50]);
            let mut header = tar::Header::new_gnu();
            header.set_size(p1.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder
                .append_data(&mut header, "001.png", Cursor::new(p1))
                .expect("append");
            builder.finish().expect("finish tar");
        }

        let summary = inspect_document(&path, &[]).expect("inspect cbt");
        assert_eq!(summary.page_count, 1);
        assert!(read_document_page(&path, 0, None, &[]).is_ok());

        let corrupt = dir.join("broken.cbt");
        std::fs::write(&corrupt, b"garbage tar").expect("corrupt cbt");
        assert!(inspect_document(&corrupt, &[]).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_synthetic_cb7_and_detects_encrypted_cb7() {
        let dir = temp_test_dir("cb7");
        let path = dir.join("sample.cb7");
        let png = synthetic_png(60, 80, [40, 180, 120]);
        {
            let mut writer = sevenz_rust2::ArchiveWriter::create(&path).expect("create 7z");
            let entry = sevenz_rust2::ArchiveEntry::new_file("page1.png");
            writer
                .push_archive_entry(entry, Some(Cursor::new(png.as_slice())))
                .expect("push 7z entry");
            writer.finish().expect("finish 7z");
        }

        let summary = inspect_document(&path, &[]).expect("inspect cb7");
        assert_eq!(summary.format, ComicFormat::Cb7);
        assert_eq!(summary.page_count, 1);
        match read_document_page(&path, 0, None, &[]).expect("page 0") {
            PageContent::Image { width, height, .. } => {
                assert_eq!((width, height), (Some(60), Some(80)));
            }
            _ => panic!("expected image"),
        }

        // Encrypted CB7 must report PasswordProtected cleanly
        let enc_path = dir.join("encrypted.cb7");
        {
            let mut writer = sevenz_rust2::ArchiveWriter::create(&enc_path).expect("create enc 7z");
            writer.set_content_methods(vec![
                sevenz_rust2::encoder_options::AesEncoderOptions::new(
                    sevenz_rust2::Password::from("secret"),
                )
                .into(),
            ]);
            let entry = sevenz_rust2::ArchiveEntry::new_file("page1.png");
            writer
                .push_archive_entry(entry, Some(Cursor::new(png.as_slice())))
                .expect("push enc entry");
            writer.finish().expect("finish enc 7z");
        }
        // Attempting to read an encrypted entry returns PasswordProtected or Corrupt without panic
        let enc_res = read_document_page(&enc_path, 0, None, &[]);
        assert!(enc_res.is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_synthetic_cba_and_handles_corrupt_cba() {
        let dir = temp_test_dir("cba");
        let path = dir.join("sample.cba");

        // Build a minimal valid ACE 1.0 Stored archive with one PNG page.
        // ACE CRC16 = lower 16 bits of standard CRC32 (before final XOR inversion, i.e., ~crc32).
        fn ace_crc16(data: &[u8]) -> u16 {
            let mut crc = 0xFFFF_FFFFu32;
            for &b in data {
                crc ^= u32::from(b);
                for _ in 0..8 {
                    if crc & 1 != 0 {
                        crc = (crc >> 1) ^ 0xEDB8_8320;
                    } else {
                        crc >>= 1;
                    }
                }
            }
            (crc & 0xFFFF) as u16
        }

        let png = synthetic_png(48, 64, [230, 120, 40]);
        let png_crc32_raw = {
            let mut crc = 0xFFFF_FFFFu32;
            for &b in &png {
                crc ^= u32::from(b);
                for _ in 0..8 {
                    if crc & 1 != 0 {
                        crc = (crc >> 1) ^ 0xEDB8_8320;
                    } else {
                        crc >>= 1;
                    }
                }
            }
            crc
        };

        let mut out = Vec::new();
        // Main header body
        let mut main_body = Vec::new();
        main_body.push(0u8); // header_type = MAIN (0)
        main_body.extend_from_slice(&0u16.to_le_bytes()); // header_flags
        main_body.extend_from_slice(b"**ACE**"); // magic
        main_body.push(10); // extract_version
        main_body.push(10); // creator_version
        main_body.push(0); // host_os
        main_body.push(0); // volume_number
        main_body.extend_from_slice(&0u32.to_le_bytes()); // datetime
        main_body.extend_from_slice(&[0u8; 8]); // reserved
        main_body.push(0); // advert_len
        out.extend_from_slice(&ace_crc16(&main_body).to_le_bytes());
        out.extend_from_slice(&(main_body.len() as u16).to_le_bytes());
        out.extend_from_slice(&main_body);

        // File header body (Stored)
        let fname = b"page01.png";
        let mut file_body = Vec::new();
        file_body.push(1u8); // header_type = FILE (1)
        file_body.extend_from_slice(&0x0001u16.to_le_bytes()); // ADDSIZE flag
        file_body.extend_from_slice(&(png.len() as u32).to_le_bytes()); // packed_size
        file_body.extend_from_slice(&(png.len() as u32).to_le_bytes()); // original_size
        file_body.extend_from_slice(&0u32.to_le_bytes()); // datetime
        file_body.extend_from_slice(&0u32.to_le_bytes()); // attributes
        file_body.extend_from_slice(&png_crc32_raw.to_le_bytes()); // crc32
        file_body.push(0); // compression_type = Stored (0)
        file_body.push(0); // compression_quality
        file_body.extend_from_slice(&0u16.to_le_bytes()); // parameters
        file_body.extend_from_slice(&0u16.to_le_bytes()); // reserved1
        file_body.extend_from_slice(&(fname.len() as u16).to_le_bytes());
        file_body.extend_from_slice(fname);
        out.extend_from_slice(&ace_crc16(&file_body).to_le_bytes());
        out.extend_from_slice(&(file_body.len() as u16).to_le_bytes());
        out.extend_from_slice(&file_body);
        out.extend_from_slice(&png);

        std::fs::write(&path, out).expect("write cba");

        let summary = inspect_document(&path, &[]).expect("inspect cba");
        assert_eq!(summary.format, ComicFormat::Cba);
        assert_eq!(summary.page_count, 1);
        match read_document_page(&path, 0, None, &[]).expect("cba page 0") {
            PageContent::Image { width, height, .. } => {
                assert_eq!((width, height), (Some(48), Some(64)));
            }
            _ => panic!("expected image"),
        }

        let corrupt = dir.join("corrupt.cba");
        std::fs::write(&corrupt, b"not ace").expect("write corrupt cba");
        assert!(matches!(
            inspect_document(&corrupt, &[]),
            Err(FormatError::Corrupt(_))
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn handles_corrupt_cbr_and_corrupt_pdf_safely() {
        let dir = temp_test_dir("cbr_pdf");
        let corrupt_cbr = dir.join("broken.cbr");
        std::fs::write(&corrupt_cbr, b"not a rar archive").expect("write broken cbr");
        assert!(inspect_document(&corrupt_cbr, &[]).is_err());

        let corrupt_pdf = dir.join("broken.pdf");
        std::fs::write(&corrupt_pdf, b"not a pdf").expect("write broken pdf");
        assert!(matches!(
            inspect_document(&corrupt_pdf, &[]),
            Err(FormatError::Corrupt(_))
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_synthetic_epub_and_detects_drm_epub() {
        let dir = temp_test_dir("epub");
        let path = dir.join("book.epub");
        {
            let file = std::fs::File::create(&path).expect("create epub");
            let mut w = zip::ZipWriter::new(file);
            let opts = zip::write::SimpleFileOptions::default();

            w.start_file("META-INF/container.xml", opts).expect("c");
            w.write_all(
                br#"<?xml version="1.0"?>
                <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
                  <rootfiles>
                    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
                  </rootfiles>
                </container>"#,
            )
            .expect("wc");

            w.start_file("OEBPS/content.opf", opts).expect("opf");
            w.write_all(
                br#"<?xml version="1.0"?>
                <package xmlns="http://www.idpf.org/2007/opf">
                  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
                    <dc:title>Ink &amp; Paper</dc:title>
                    <dc:creator>Panel Author</dc:creator>
                    <dc:date>2026-01-01</dc:date>
                  </metadata>
                  <manifest>
                    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
                  </manifest>
                  <spine>
                    <itemref idref="ch1"/>
                  </spine>
                </package>"#,
            )
            .expect("wopf");

            w.start_file("OEBPS/ch1.xhtml", opts).expect("ch1");
            w.write_all(
                br#"<html><head><title>Opening</title><script>alert(1)</script></head>
                <body><h1>Chapter One</h1><p>First paragraph of text.</p><p>Second paragraph.</p></body></html>"#,
            )
            .expect("wch1");
            w.finish().expect("finish epub");
        }

        let summary = inspect_document(&path, &[]).expect("inspect epub");
        assert_eq!(summary.format, ComicFormat::Epub);
        assert!(summary.is_text_document);
        assert_eq!(summary.page_count, 1);

        match read_document_page(&path, 0, None, &[]).expect("read ch1") {
            PageContent::TextChapter {
                title, paragraphs, ..
            } => {
                assert_eq!(title, "Opening");
                assert!(paragraphs.iter().any(|p| p.contains("First paragraph")));
                // Script content must be stripped
                assert!(!paragraphs.iter().any(|p| p.contains("alert")));
            }
            _ => panic!("expected text chapter"),
        }

        // DRM EPUB detected cleanly
        let drm_path = dir.join("drm.epub");
        {
            let file = std::fs::File::create(&drm_path).expect("drm");
            let mut w = zip::ZipWriter::new(file);
            let opts = zip::write::SimpleFileOptions::default();
            w.start_file("META-INF/encryption.xml", opts).expect("enc");
            w.write_all(
                br#"<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></EncryptedData></encryption>"#,
            )
            .expect("wenc");
            w.finish().expect("f");
        }
        assert!(matches!(
            inspect_document(&drm_path, &[]),
            Err(FormatError::PasswordProtected)
        ));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_synthetic_plain_text_and_paginates() {
        let dir = temp_test_dir("txt");
        let path = dir.join("story.txt");
        let long_para = "Panel reads plain text smoothly. ".repeat(120);
        let content = format!("{long_para}\n\n{long_para}");
        std::fs::write(&path, content).expect("write txt");

        let summary = inspect_document(&path, &[]).expect("inspect txt");
        assert_eq!(summary.format, ComicFormat::Txt);
        assert!(summary.is_text_document);
        assert_eq!(summary.page_count, 4);

        match read_document_page(&path, 1, None, &[]).expect("page 1") {
            PageContent::TextChapter {
                chapter_index,
                total_chapters,
                paragraphs,
                ..
            } => {
                assert_eq!(chapter_index, 1);
                assert_eq!(total_chapters, 4);
                assert!(!paragraphs.is_empty());
            }
            _ => panic!("expected text chapter"),
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
