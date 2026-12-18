//! Offline OCR through an external engine, for platforms without a built-in engine.
//!
//! Windows has `Windows.Media.Ocr`, so [`super::ocr`] uses that on Windows and falls
//! back to this module everywhere else. Tesseract is the only realistic offline
//! engine that ships for Linux *and* macOS, and it is invoked as a subprocess rather
//! than linked: that keeps the build free of native OCR dev packages, so Linux and
//! macOS CI can compile this module without installing Tesseract.
//!
//! Resolution order:
//!   1. `PANEL_OCR_ENGINE` — an explicit path to a Tesseract-compatible binary.
//!   2. `tesseract` on `PATH`.
//!
//! The engine is expected to accept `tesseract <image> stdout [-l <lang>]` and print
//! recognised text to stdout.

// Compiled on every target so its logic is unit-tested on all three OSes, but only
// Windows-unused here: Windows uses the built-in engine. Keeping the allowance narrow
// means dead code still warns on Linux and macOS.
#![cfg_attr(target_os = "windows", allow(dead_code))]

use image::DynamicImage;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

/// Environment variable to point at a specific OCR binary.
pub const ENGINE_ENV: &str = "PANEL_OCR_ENGINE";

/// Image dimension cap, matching the Windows backend's limit so both platforms
/// pre-scale large pages the same way before recognition.
const MAX_DIM: u32 = 2400;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Engine {
    pub program: OsString,
    /// Arguments that must precede the image path (e.g. `cmd /C` in tests).
    pub leading_args: Vec<OsString>,
}

impl Engine {
    pub fn new<P: Into<OsString>>(program: P) -> Self {
        Self {
            program: program.into(),
            leading_args: Vec::new(),
        }
    }
}

/// Builds the argument list for a `tesseract`-compatible engine.
///
/// Kept separate from process spawning so the contract is unit-tested directly.
pub fn engine_args(png: &Path, lang: Option<&str>) -> Vec<OsString> {
    let mut args = vec![png.as_os_str().to_os_string(), OsString::from("stdout")];
    if let Some(lang) = lang.map(str::trim).filter(|l| !l.is_empty()) {
        args.push(OsString::from("-l"));
        args.push(OsString::from(lang));
    }
    args
}

/// Chooses the engine to use.
///
/// Split from [`resolve_engine`] so it can be tested without touching process-global
/// environment variables or `PATH`.
pub fn select_engine(explicit: Option<&OsStr>, tesseract_available: bool) -> Option<Engine> {
    match explicit.map(|v| v.to_string_lossy().trim().to_string()) {
        Some(path) if !path.is_empty() => Some(Engine::new(path)),
        _ if tesseract_available => Some(Engine::new("tesseract")),
        _ => None,
    }
}

fn command_available(program: &str) -> bool {
    Command::new(program)
        .arg("--version")
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// Resolves the configured engine from the environment and `PATH`.
pub fn resolve_engine() -> Option<Engine> {
    let explicit = std::env::var_os(ENGINE_ENV);
    let explicit = explicit.as_deref();
    // Only probe `PATH` when no explicit engine was configured.
    let tesseract = match explicit {
        Some(v) if !v.to_string_lossy().trim().is_empty() => false,
        _ => command_available("tesseract"),
    };
    select_engine(explicit, tesseract)
}

/// Runs the engine over `png` and returns the recognised text.
pub fn run_engine(engine: &Engine, png: &Path, lang: Option<&str>) -> Result<String, String> {
    let output = Command::new(&engine.program)
        .args(&engine.leading_args)
        .args(engine_args(png, lang))
        .output()
        .map_err(|e| {
            format!(
                "could not run OCR engine '{}': {e}",
                engine.program.to_string_lossy()
            )
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let detail = if detail.is_empty() {
            format!("exit status {}", output.status)
        } else {
            detail.to_string()
        };
        return Err(format!(
            "OCR engine '{}' failed: {detail}",
            engine.program.to_string_lossy()
        ));
    }

    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn temp_png_path() -> PathBuf {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    std::env::temp_dir().join(format!("panel-ocr-{}-{n}.png", std::process::id()))
}

/// Recognises text in `img` using the configured external engine.
pub fn recognize_image_text(img: &DynamicImage) -> Result<String, String> {
    let engine = resolve_engine().ok_or_else(|| {
        format!(
            "Offline OCR needs Tesseract on this platform: install it (e.g. \
             `apt install tesseract-ocr` or `brew install tesseract`), or set \
             {ENGINE_ENV} to a Tesseract-compatible binary."
        )
    })?;
    recognize_with(img, &engine)
}

/// Runs `engine` over `img` via a temporary PNG.
///
/// Split from [`recognize_image_text`] so the staging and cleanup behaviour can be
/// tested against a stub engine without depending on a real Tesseract install.
pub fn recognize_with(img: &DynamicImage, engine: &Engine) -> Result<String, String> {
    let work;
    let img = if img.width() > MAX_DIM || img.height() > MAX_DIM {
        work = img.thumbnail(MAX_DIM, MAX_DIM);
        &work
    } else {
        img
    };
    if img.width() == 0 || img.height() == 0 {
        return Ok(String::new());
    }

    let png = temp_png_path();
    // Tesseract infers the format from the extension and rejects unknown ones, so the
    // image is always handed over as PNG.
    img.save_with_format(&png, image::ImageFormat::Png)
        .map_err(|e| format!("could not write OCR input image: {e}"))?;

    let lang = std::env::var("PANEL_OCR_LANG").ok();
    let result = run_engine(engine, &png, lang.as_deref());
    // The staged PNG is a temp copy of a page; never leave it behind, even on failure.
    let _ = std::fs::remove_file(&png);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn args_put_image_and_stdout_first() {
        let args = engine_args(Path::new("/tmp/page.png"), None);
        assert_eq!(
            args,
            vec![OsString::from("/tmp/page.png"), OsString::from("stdout")]
        );
    }

    #[test]
    fn args_include_language_when_set() {
        let args = engine_args(Path::new("page.png"), Some("eng+deu"));
        assert_eq!(
            args,
            vec![
                OsString::from("page.png"),
                OsString::from("stdout"),
                OsString::from("-l"),
                OsString::from("eng+deu"),
            ]
        );
    }

    #[test]
    fn blank_language_is_ignored() {
        let args = engine_args(Path::new("page.png"), Some("   "));
        assert_eq!(args.len(), 2, "blank language must not add `-l`");
    }

    #[test]
    fn explicit_engine_wins_over_path() {
        let engine = select_engine(Some(OsStr::new("/opt/ocr/bin/tesseract")), true)
            .expect("explicit engine");
        assert_eq!(engine.program, OsString::from("/opt/ocr/bin/tesseract"));
    }

    #[test]
    fn falls_back_to_path_lookup() {
        let engine = select_engine(None, true).expect("tesseract on PATH");
        assert_eq!(engine.program, OsString::from("tesseract"));
    }

    #[test]
    fn reports_no_engine_when_nothing_configured() {
        assert!(select_engine(None, false).is_none());
        assert!(select_engine(Some(OsStr::new("   ")), false).is_none());
    }

    #[test]
    fn missing_binary_is_an_error_not_a_panic() {
        let engine = Engine::new("panel-no-such-ocr-binary");
        let err = run_engine(&engine, Path::new("whatever.png"), None)
            .expect_err("missing binary must fail");
        assert!(err.contains("could not run OCR engine"), "got: {err}");
    }

    /// The engine contract is "print text to stdout", so exercise a real subprocess
    /// rather than only asserting on the argument list.
    #[test]
    fn captures_stdout_from_a_real_subprocess() {
        #[cfg(windows)]
        let engine = Engine {
            program: OsString::from("cmd"),
            leading_args: vec![OsString::from("/C"), OsString::from("echo")],
        };
        #[cfg(not(windows))]
        let engine = Engine::new("echo");

        let text = run_engine(&engine, Path::new("page.png"), None).expect("echo must succeed");
        // The arguments are echoed back, which proves they were passed through.
        assert!(text.contains("page.png"), "got: {text}");
        assert!(!text.ends_with('\n'), "output must be trimmed: {text:?}");
    }

    /// A non-zero exit must be reported as an error rather than empty text.
    #[test]
    fn failing_engine_is_reported_as_error() {
        #[cfg(windows)]
        let engine = Engine {
            program: OsString::from("cmd"),
            leading_args: vec![OsString::from("/C"), OsString::from("exit 1")],
        };
        #[cfg(not(windows))]
        let engine = Engine {
            program: OsString::from("sh"),
            leading_args: vec![OsString::from("-c"), OsString::from("exit 1")],
        };

        let err = run_engine(&engine, Path::new("page.png"), None).expect_err("must fail");
        assert!(
            err.contains("failed") || err.contains("exit"),
            "error should identify the failure: {err}"
        );
    }

    /// The staged PNG must be handed to the engine and then removed, even though it
    /// lives in the shared temp directory.
    #[test]
    fn stages_a_png_and_cleans_it_up() {
        #[cfg(windows)]
        let engine = Engine {
            program: OsString::from("cmd"),
            leading_args: vec![OsString::from("/C"), OsString::from("echo")],
        };
        #[cfg(not(windows))]
        let engine = Engine::new("echo");

        let img =
            DynamicImage::ImageRgb8(image::RgbImage::from_pixel(8, 8, image::Rgb([1u8, 2, 3])));
        let text = recognize_with(&img, &engine).expect("stub engine must succeed");
        assert!(
            text.contains(".png"),
            "engine should receive a png path: {text}"
        );

        let prefix = format!("panel-ocr-{}-", std::process::id());
        let leftovers: Vec<String> = std::fs::read_dir(std::env::temp_dir())
            .expect("temp dir")
            .filter_map(Result::ok)
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.starts_with(&prefix) && n.ends_with(".png"))
            .collect();
        assert!(
            leftovers.is_empty(),
            "temp OCR images left behind: {leftovers:?}"
        );
    }
}
