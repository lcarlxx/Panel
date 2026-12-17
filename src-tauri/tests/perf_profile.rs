//! Manual performance profiling harness for the two roadmap targets:
//! "benchmark profiling on a 50 MB CBZ and a 300-page PDF".
//!
//! This test is `#[ignore]`d because it is a measurement tool, not an assertion:
//! it prints a report and always passes when fixtures are present (and skips
//! with a printed notice when they are not).
//!
//! Generate the fixtures first:
//!
//! ```text
//! node scripts/gen-perf-fixtures.mjs
//! ```
//!
//! Then run the harness (release mode is mandatory for meaningful numbers):
//!
//! ```text
//! cargo test --release --test perf_profile -- --ignored --nocapture
//! ```
//!
//! Set `PANEL_PERF_DIR` to profile fixtures from a different directory.

use panel_lib::formats::{self, FormatError, PageContent};
use std::env;
use std::path::{Path, PathBuf};
use std::time::Instant;

const CBZ_FIXTURE: &str = "perf_50mb.cbz";
const PDF_FIXTURE: &str = "perf_300page.pdf";
/// Number of scattered pages used for the CBZ random-access measurement.
const RANDOM_PAGE_SAMPLES: usize = 30;
/// Number of PDF pages used for the text-extraction measurement.
const PDF_TEXT_SAMPLES: usize = 30;
/// Target raster widths for PDF pages (ASCII-typical phone/tablet widths).
const PDF_RENDER_WIDTHS: [u32; 2] = [1200, 2400];

// ---------------------------------------------------------------------------
// Small helpers (no external crates: this is a zero-dependency harness)
// ---------------------------------------------------------------------------

/// Deterministic 32-bit xorshift PRNG, so runs are reproducible.
struct XorShift32(u32);

impl XorShift32 {
    fn new(seed: u32) -> Self {
        Self(if seed == 0 { 0x9E37_79B9 } else { seed })
    }

    fn next_u32(&mut self) -> u32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        x
    }

    fn next_below(&mut self, bound: usize) -> usize {
        if bound == 0 {
            0
        } else {
            (self.next_u32() as usize) % bound
        }
    }
}

/// Latency statistics for a set of millisecond samples.
#[derive(Debug, Clone)]
struct Stats {
    count: usize,
    min_ms: f64,
    p50_ms: f64,
    p95_ms: f64,
    max_ms: f64,
    mean_ms: f64,
    total_ms: f64,
}

impl Stats {
    fn from_samples(samples: &[f64]) -> Option<Self> {
        if samples.is_empty() {
            return None;
        }
        let mut sorted = samples.to_vec();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let count = sorted.len();
        let total_ms: f64 = sorted.iter().sum();
        let percentile = |p: f64| -> f64 {
            // Nearest-rank percentile.
            let rank = (p * count as f64).ceil().max(1.0) as usize;
            sorted[rank.min(count) - 1]
        };
        Some(Self {
            count,
            min_ms: sorted[0],
            p50_ms: percentile(0.50),
            p95_ms: percentile(0.95),
            max_ms: sorted[count - 1],
            mean_ms: total_ms / count as f64,
            total_ms,
        })
    }
}

/// Prints one aligned statistics line.
fn print_stats(label: &str, stats: Option<&Stats>) {
    match stats {
        Some(s) => println!(
            "  {label:<38} n={:<4} min {:>8.2}  p50 {:>8.2}  p95 {:>8.2}  max {:>8.2}  mean {:>8.2}  total {:>9.1} ms",
            s.count, s.min_ms, s.p50_ms, s.p95_ms, s.max_ms, s.mean_ms, s.total_ms
        ),
        None => println!("  {label:<38} (no samples)"),
    }
}

/// bytes/second -> decimal megabytes/second.
fn megabytes_per_second(bytes: u64, seconds: f64) -> f64 {
    if seconds <= 0.0 {
        0.0
    } else {
        bytes as f64 / seconds / 1_000_000.0
    }
}

/// Repository root: the parent of `src-tauri` (`CARGO_MANIFEST_DIR`).
fn repo_root() -> PathBuf {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    manifest_dir
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| manifest_dir.to_path_buf())
}

/// Fixture directory: `PANEL_PERF_DIR` when set, else `<repo>/.perf-fixtures`.
fn fixture_dir(root: &Path) -> PathBuf {
    match env::var("PANEL_PERF_DIR") {
        Ok(value) if !value.trim().is_empty() => PathBuf::from(value),
        _ => root.join(".perf-fixtures"),
    }
}

/// `PDFIUM_DLL_PATH` is read by the PDF decoder itself (see `formats::pdf::bind_pdfium`).
/// Point it at the local download so the harness works the same way on every machine.
fn pdfium_env_dir(root: &Path) -> Option<PathBuf> {
    match env::var("PDFIUM_DLL_PATH") {
        Ok(value) if !value.trim().is_empty() => Some(PathBuf::from(value)),
        _ => {
            let local = root.join("src-tauri").join("libs").join("x64");
            if local.join("pdfium.dll").is_file() || local.is_file() {
                Some(local)
            } else {
                let release_libs = root
                    .join("src-tauri")
                    .join("target")
                    .join("release")
                    .join("libs");
                let staged = release_libs.join("x64").join("pdfium.dll");
                staged.is_file().then_some(release_libs.join("x64"))
            }
        }
    }
}

/// Makes `pdfium.dll` loadable from the test runner.
///
/// `pdfium-render` binds with `LoadLibraryExW`, and on this machine that fails with
/// `ERROR_MOD_NOT_FOUND` (126) unless the DLL sits next to the running executable —
/// the documented equivalently safe option is `LOAD_WITH_ALTERED_SEARCH_PATH`, which
/// needs a full path to an existing file. Copying the 8 MB DLL once per harness run is
/// the portable equivalent, and mirrors how a shipped build places it beside `panel.exe`.
fn stage_pdfium_beside_test_exe(root: &Path) -> Option<PathBuf> {
    let source = pdfium_env_dir(root)?;
    let exe = env::current_exe().ok()?;
    let exe_dir = exe.parent()?.to_path_buf();
    if source.join("pdfium.dll").is_file() {
        let _ = std::fs::copy(source.join("pdfium.dll"), exe_dir.join("pdfium.dll"));
    } else if source.is_file() {
        let _ = std::fs::copy(&source, exe_dir.join("pdfium.dll"));
    }
    Some(source)
}

/// Directories where the dynamically loaded `pdfium.dll` may live.
fn pdfium_search_dirs(root: &Path) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(dir) = pdfium_env_dir(root) {
        dirs.push(dir);
    }
    if let Ok(exe) = env::current_exe() {
        if let Some(parent) = exe.parent() {
            dirs.push(parent.to_path_buf());
        }
    }
    let libs = root.join("src-tauri").join("libs");
    dirs.push(libs.join("x64"));
    dirs.push(libs);
    dirs
}

fn print_machine_info(root: &Path, dir: &Path) {
    let cpu = env::var("PROCESSOR_IDENTIFIER").unwrap_or_else(|_| "unknown".to_string());
    let cores = std::thread::available_parallelism().map_or(0, |n| n.get());
    let profile = if cfg!(debug_assertions) {
        "debug (NOT representative - rerun with --release)"
    } else {
        "release"
    };
    println!("========================================================================");
    println!(" Panel format-layer performance harness");
    println!("========================================================================");
    println!("  CPU            : {cpu}");
    println!("  logical cores  : {cores}");
    println!(
        "  OS / arch      : {} / {}",
        env::consts::OS,
        env::consts::ARCH
    );
    println!("  build profile  : {profile}");
    println!("  repo root      : {}", root.display());
    println!("  fixture dir    : {}", dir.display());
    println!(
        "  PDFium         : {}",
        if pdfium_present(root) {
            "found next to src-tauri/libs"
        } else {
            "NOT found (pdfium.dll missing - PDF section will be skipped)"
        }
    );
    println!();
}

/// Best-effort check whether a pdfium shared library is on disk.
fn pdfium_present(root: &Path) -> bool {
    let names = ["pdfium.dll", "libpdfium.so", "libpdfium.dylib"];
    pdfium_search_dirs(root)
        .iter()
        .any(|dir| names.iter().any(|name| dir.join(name).is_file()))
}

fn file_size_bytes(path: &Path) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

/// Prints the "fixtures missing" notice and tells the user how to fix it.
fn print_missing_fixture(path: &Path) {
    println!(
        "  SKIP: fixture not found: {}\n        run: node scripts/gen-perf-fixtures.mjs",
        path.display()
    );
}

/// Printable byte length of a page payload.
fn page_byte_len(page: &PageContent) -> u64 {
    match page {
        PageContent::Image { bytes, .. } => bytes.len() as u64,
        PageContent::TextChapter { paragraphs, .. } => {
            paragraphs.iter().map(|p| p.len() as u64).sum()
        }
    }
}

// ---------------------------------------------------------------------------
// Final summary table
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct SummaryRow {
    metric: String,
    units: String,
    value: f64,
}

impl SummaryRow {
    fn new(metric: impl Into<String>, units: impl Into<String>, value: f64) -> Self {
        Self {
            metric: metric.into(),
            units: units.into(),
            value,
        }
    }
}

fn print_summary(rows: &[SummaryRow]) {
    println!();
    println!("========================================================================");
    println!(" Summary");
    println!("========================================================================");
    for row in rows {
        println!("  {:<44} {:>12.2} {}", row.metric, row.value, row.units);
    }
}

// ---------------------------------------------------------------------------
// CBZ profiling
// ---------------------------------------------------------------------------

/// Times `inspect_document` (archive open + index build) a few times.
fn time_cbz_inspect(path: &Path, reps: usize) -> (Option<Stats>, usize) {
    let mut samples = Vec::with_capacity(reps);
    let mut page_count = 0;
    for _ in 0..reps {
        let start = Instant::now();
        match formats::inspect_document(path, &[]) {
            Ok(summary) => {
                samples.push(start.elapsed().as_secs_f64() * 1000.0);
                page_count = summary.page_count;
            }
            Err(err) => {
                println!("  ERROR: inspect_document failed: {err}");
                return (None, page_count);
            }
        }
    }
    (Stats::from_samples(&samples), page_count)
}

/// One sequential read of every page. Returns per-page latencies and bytes.
fn sequential_cbz_pass(path: &Path, page_count: usize) -> (Vec<f64>, u64, f64) {
    let mut samples = Vec::with_capacity(page_count);
    let mut bytes = 0u64;
    let wall_start = Instant::now();
    for page_index in 0..page_count {
        let start = Instant::now();
        match formats::read_document_page(path, page_index, None, &[]) {
            Ok(page) => {
                bytes += page_byte_len(&page);
                samples.push(start.elapsed().as_secs_f64() * 1000.0);
            }
            Err(err) => {
                println!("  ERROR: page {page_index} failed: {err}");
                break;
            }
        }
    }
    let wall_seconds = wall_start.elapsed().as_secs_f64();
    (samples, bytes, wall_seconds)
}

fn profile_cbz(dir: &Path, rows: &mut Vec<SummaryRow>) {
    let path = dir.join(CBZ_FIXTURE);
    println!();
    println!("------------------------------------------------------------------------");
    println!(
        " CBZ: {} ({:.2} MB)",
        path.display(),
        file_size_bytes(&path) as f64 / 1_000_000.0
    );
    println!("------------------------------------------------------------------------");
    if !path.is_file() {
        print_missing_fixture(&path);
        return;
    }

    let (inspect_stats, page_count) = time_cbz_inspect(&path, 5);
    println!("  inspect_document (open + index):");
    print_stats("inspect_document", inspect_stats.as_ref());
    println!("  page count reported by app     : {page_count}");
    if page_count == 0 {
        println!("  ERROR: fixture reports zero pages, aborting CBZ section");
        return;
    }
    if let Some(stats) = inspect_stats.as_ref() {
        rows.push(SummaryRow::new(
            "CBZ inspect_document (open+index)",
            "ms",
            stats.mean_ms,
        ));
    }

    // Pass 1 runs with a cold OS file cache (first touch of the file); pass 2 is
    // the warm steady-state number. Both use the public one-shot API, which
    // reopens and re-indexes the archive on every call.
    println!();
    let (cold_samples, cold_bytes, cold_seconds) = sequential_cbz_pass(&path, page_count);
    println!("  Sequential full read, pass 1 (cold file cache):");
    let cold_stats = Stats::from_samples(&cold_samples);
    print_stats("read_document_page per page", cold_stats.as_ref());
    println!(
        "  throughput: {:.1} MB/s over {cold_bytes} bytes in {:.2} s ({:.1} pages/s)",
        megabytes_per_second(cold_bytes, cold_seconds),
        cold_seconds,
        page_count as f64 / cold_seconds
    );

    let (warm_samples, warm_bytes, warm_seconds) = sequential_cbz_pass(&path, page_count);
    println!("  Sequential full read, pass 2 (warm OS cache):");
    let warm_stats = Stats::from_samples(&warm_samples);
    print_stats("read_document_page per page", warm_stats.as_ref());
    println!(
        "  throughput: {:.1} MB/s over {warm_bytes} bytes in {:.2} s ({:.1} pages/s)",
        megabytes_per_second(warm_bytes, warm_seconds),
        warm_seconds,
        page_count as f64 / warm_seconds
    );
    if let Some(stats) = cold_stats.as_ref() {
        rows.push(SummaryRow::new(
            "CBZ sequential page read (cold)",
            "ms/page",
            stats.mean_ms,
        ));
        rows.push(SummaryRow::new(
            "CBZ sequential decode throughput (cold)",
            "MB/s",
            megabytes_per_second(cold_bytes, cold_seconds),
        ));
    }
    if let Some(stats) = warm_stats.as_ref() {
        rows.push(SummaryRow::new(
            "CBZ sequential page read (warm)",
            "ms/page",
            stats.mean_ms,
        ));
        rows.push(SummaryRow::new(
            "CBZ sequential decode throughput (warm)",
            "MB/s",
            megabytes_per_second(warm_bytes, warm_seconds),
        ));
    }

    // Cold-open cost: every `read_document_page` call reopens + re-indexes the
    // archive. This is the per-call overhead the app pays on top of the decode.
    println!();
    println!("  Cold open per call (open + index, paid on every page read):");
    print_stats("reopen + index (== inspect)", inspect_stats.as_ref());
    if let (Some(inspect), Some(decoded)) = (inspect_stats.as_ref(), warm_stats.as_ref()) {
        let share = if decoded.mean_ms > 0.0 {
            inspect.mean_ms / decoded.mean_ms * 100.0
        } else {
            0.0
        };
        println!(
            "  open+index is {:.1}% of the mean page read ({:.2} ms of {:.2} ms)",
            share, inspect.mean_ms, decoded.mean_ms
        );
    }

    // Random access over ~30 scattered pages.
    println!();
    let mut rng = XorShift32::new(0xC0FF_EE11);
    let mut random_samples = Vec::with_capacity(RANDOM_PAGE_SAMPLES);
    let mut random_bytes = 0u64;
    let random_start = Instant::now();
    for _ in 0..RANDOM_PAGE_SAMPLES {
        let page_index = rng.next_below(page_count);
        let start = Instant::now();
        match formats::read_document_page(&path, page_index, None, &[]) {
            Ok(page) => {
                random_bytes += page_byte_len(&page);
                random_samples.push(start.elapsed().as_secs_f64() * 1000.0);
            }
            Err(err) => println!("  ERROR: random page {page_index} failed: {err}"),
        }
    }
    let random_seconds = random_start.elapsed().as_secs_f64();
    println!("  Random access ({RANDOM_PAGE_SAMPLES} scattered pages):");
    let random_stats = Stats::from_samples(&random_samples);
    print_stats("read_document_page (random)", random_stats.as_ref());
    println!(
        "  throughput: {:.1} MB/s in {:.2} s",
        megabytes_per_second(random_bytes, random_seconds),
        random_seconds
    );
    if let Some(stats) = random_stats.as_ref() {
        rows.push(SummaryRow::new(
            "CBZ random-access page read",
            "ms/page",
            stats.mean_ms,
        ));
    }

    // Cover thumbnail: page 1 decode + JPEG encode + accent sampling.
    println!();
    println!("  Cover thumbnail generate_cover_thumbnail(path, 360, 540):");
    let mut thumb_samples = Vec::with_capacity(5);
    let mut thumb_bytes = 0usize;
    for _ in 0..5 {
        let start = Instant::now();
        match formats::generate_cover_thumbnail(&path, 360, 540, &[]) {
            Ok((bytes, accent)) => {
                thumb_samples.push(start.elapsed().as_secs_f64() * 1000.0);
                thumb_bytes = bytes.len();
                let _ = accent;
            }
            Err(err) => {
                println!("  ERROR: generate_cover_thumbnail failed: {err}");
                break;
            }
        }
    }
    let thumb_stats = Stats::from_samples(&thumb_samples);
    print_stats("cover thumbnail (360x540)", thumb_stats.as_ref());
    println!("  thumbnail payload: {thumb_bytes} bytes");
    if let Some(stats) = thumb_stats.as_ref() {
        rows.push(SummaryRow::new(
            "CBZ cover thumbnail 360x540",
            "ms",
            stats.mean_ms,
        ));
    }
}

// ---------------------------------------------------------------------------
// PDF profiling
// ---------------------------------------------------------------------------

fn profile_pdf(dir: &Path, pdfium_dirs: &[PathBuf], rows: &mut Vec<SummaryRow>) {
    let path = dir.join(PDF_FIXTURE);
    println!();
    println!("------------------------------------------------------------------------");
    println!(
        " PDF: {} ({:.2} MB)",
        path.display(),
        file_size_bytes(&path) as f64 / 1_000_000.0
    );
    println!("------------------------------------------------------------------------");
    if !path.is_file() {
        print_missing_fixture(&path);
        return;
    }

    let mut samples = Vec::with_capacity(3);
    let mut page_count = 0usize;
    for _ in 0..3 {
        let start = Instant::now();
        match formats::inspect_document(&path, pdfium_dirs) {
            Ok(summary) => {
                samples.push(start.elapsed().as_secs_f64() * 1000.0);
                page_count = summary.page_count;
            }
            Err(FormatError::PdfiumUnavailable(msg)) => {
                println!("  SKIP PDF section: pdfium.dll could not be loaded.");
                println!("  reason: {msg}");
                println!("  install it into src-tauri/libs/x64 (see PERFORMANCE.md / CI script).");
                return;
            }
            Err(err) => {
                println!("  ERROR: PDF inspect_document failed: {err}");
                return;
            }
        }
    }
    let inspect_stats = Stats::from_samples(&samples);
    println!("  inspect_document (pdfium load + parse):");
    print_stats("inspect_document", inspect_stats.as_ref());
    println!("  page count reported by app     : {page_count}");
    if page_count == 0 {
        println!("  ERROR: fixture reports zero pages, aborting PDF section");
        return;
    }
    if let Some(stats) = inspect_stats.as_ref() {
        rows.push(SummaryRow::new(
            "PDF inspect_document (pdfium load+parse)",
            "ms",
            stats.mean_ms,
        ));
    }

    for width in PDF_RENDER_WIDTHS {
        for (pass_index, pass_label) in ["cold", "warm"].iter().enumerate() {
            println!();
            println!("  Rasterize all pages at target width {width}px, pass {pass_label}:");
            let mut page_samples = Vec::with_capacity(page_count);
            let mut bytes = 0u64;
            let mut failures = 0usize;
            let wall_start = Instant::now();
            for page_index in 0..page_count {
                let start = Instant::now();
                match formats::read_document_page(&path, page_index, Some(width), pdfium_dirs) {
                    Ok(page) => {
                        bytes += page_byte_len(&page);
                        page_samples.push(start.elapsed().as_secs_f64() * 1000.0);
                    }
                    Err(err) => {
                        failures += 1;
                        if failures == 1 {
                            println!("  ERROR: page {page_index} failed: {err}");
                        }
                    }
                }
            }
            let wall_seconds = wall_start.elapsed().as_secs_f64();
            let stats = Stats::from_samples(&page_samples);
            print_stats("read_document_page per page", stats.as_ref());
            println!(
                "  throughput: {:.1} MB/s PNG out over {:.2} s ({:.1} pages/s), failures: {failures}",
                megabytes_per_second(bytes, wall_seconds),
                wall_seconds,
                page_samples.len() as f64 / wall_seconds
            );
            if let Some(stats) = stats.as_ref() {
                if pass_index == 1 {
                    rows.push(SummaryRow::new(
                        format!("PDF raster {width}px page read (warm)"),
                        "ms/page",
                        stats.mean_ms,
                    ));
                    rows.push(SummaryRow::new(
                        format!("PDF raster {width}px throughput"),
                        "MB/s",
                        megabytes_per_second(bytes, wall_seconds),
                    ));
                }
            }
        }
    }

    // Text extraction (cheap to wire up for vector/text PDFs).
    println!();
    println!("  Text extraction on {PDF_TEXT_SAMPLES} sampled pages:");
    let mut rng = XorShift32::new(0x5EED_1234);
    let mut text_samples = Vec::with_capacity(PDF_TEXT_SAMPLES);
    let mut chars = 0usize;
    for _ in 0..PDF_TEXT_SAMPLES {
        let page_index = rng.next_below(page_count);
        let start = Instant::now();
        match formats::pdf::extract_page_text(&path, page_index, pdfium_dirs) {
            Ok(text) => {
                chars += text.chars().count();
                text_samples.push(start.elapsed().as_secs_f64() * 1000.0);
            }
            Err(err) => println!("  ERROR: extract_page_text({page_index}) failed: {err}"),
        }
    }
    let text_stats = Stats::from_samples(&text_samples);
    print_stats("extract_page_text", text_stats.as_ref());
    println!(
        "  extracted {chars} characters from {} pages",
        text_samples.len()
    );
    if let Some(stats) = text_stats.as_ref() {
        rows.push(SummaryRow::new(
            "PDF extract_page_text",
            "ms/page",
            stats.mean_ms,
        ));
    }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

#[test]
#[ignore = "manual performance profiling; run with --ignored --nocapture in release mode"]
fn profiles_cbz_and_pdf_fixtures() {
    let root = repo_root();
    let dir = fixture_dir(&root);
    let pdfium_dirs = pdfium_search_dirs(&root);
    let started = Instant::now();

    print_machine_info(&root, &dir);

    if !dir.is_dir() {
        println!(
            "SKIP: fixture directory {} does not exist.\n      run: node scripts/gen-perf-fixtures.mjs",
            dir.display()
        );
        return;
    }

    let mut rows: Vec<SummaryRow> = Vec::new();
    let pdfium_source = stage_pdfium_beside_test_exe(&root);
    println!(
        "  pdfium source  : {}",
        match pdfium_source.as_ref() {
            Some(path) => path.display().to_string(),
            None => "not found (PDF section will be skipped)".to_string(),
        }
    );
    profile_cbz(&dir, &mut rows);
    profile_pdf(&dir, &pdfium_dirs, &mut rows);
    print_summary(&rows);

    println!();
    println!(
        "  total harness wall time: {:.1} s",
        started.elapsed().as_secs_f64()
    );
    if cfg!(debug_assertions) {
        println!("  WARNING: this was a debug build; numbers are not representative.");
        println!("           rerun with: cargo test --release --test perf_profile -- --ignored --nocapture");
    }
}
