# Panel — Performance Profile

Profiling for the two roadmap targets: **a ~50 MB CBZ** and **a 300-page PDF**.

This measures Panel's **format layer** (`src-tauri/src/formats`) — archive indexing, page
extraction, image decode, PDF rasterization, and PDF text extraction. It does not include
WebView2 paint time or the reader's GPU compositing, which are not reachable from a Rust test.

---

## 1. Generate the fixtures

```powershell
npm run perf:fixtures          # node scripts/gen-perf-fixtures.mjs
```

Writes to `.perf-fixtures/` (gitignored):

| Fixture | Size | Contents |
| --- | --- | --- |
| `perf_50mb.cbz` | **51.11 MB** | 57 pages at 1600×2400, high-entropy PNG (incompressible, so the file really weighs ~50 MB) + `ComicInfo.xml`, stored in a hand-built ZIP |
| `perf_300page.pdf` | **1.03 MB** | 300 US-Letter pages of vector art (panels, rules, speech bubbles) and text, with an `xref` table and trailer, written by hand |

Everything is generated from Node built-ins only (CRC-32, PNG chunk writer, ZIP central
directory, PDF object/xref writer) with seeded PRNGs and fixed ZIP timestamps, so re-running
produces **byte-identical** files. No copyrighted material and no npm dependencies.

## 2. Run the harness

```powershell
npm run perf:run
# equivalent to: cargo test --manifest-path src-tauri/Cargo.toml --release --test perf_profile -- --ignored --nocapture
```

Requirements:
- **Release build** (`--release`); debug numbers are meaningless. The harness prints a warning if you forget.
- `pdfium.dll` in `src-tauri/libs/x64/` for the PDF section (CI downloads it; see the release workflow). Without it the PDF section prints a `SKIP` and the CBZ numbers still run.
- `PANEL_PERF_DIR` overrides the fixture directory; `PDFIUM_DLL_PATH` overrides the DLL location.

The test is `#[ignore]`d on purpose: it reports numbers and never asserts on them, so it can
never make `cargo test` flaky. It skips cleanly (with instructions) when fixtures are missing.

## 3. What it measures

- **CBZ:** `inspect_document` (open + index, repeated 5×), a full sequential read of all pages twice (cold then warm OS cache), 30 scattered random-access reads, the cold-open share of each page read, and `generate_cover_thumbnail(360×540)` (decode + JPEG encode + spot-accent sampling).
- **PDF:** `inspect_document` (pdfium load + parse, 3×), full rasterization of all 300 pages at **1200 px** and **2400 px** target widths (cold and warm), and `extract_page_text` on 30 sampled pages.

---

## 4. Results

Measured on this development machine:

| | |
| --- | --- |
| CPU | AMD Ryzen 5 7530U (6 cores / 12 threads, 2.0 GHz base) |
| OS | Windows 11 Home (x86_64) |
| Toolchain | rustc 1.95.0, Node 24.15.0, PDFium 161.0.8206.0 |
| Profile | `cargo test --release` |

### 50 MB CBZ (57 pages, 1600×2400 PNG)

| Metric | Result |
| --- | --- |
| Open + index (`inspect_document`) | **0.70 ms** (p50) |
| Full sequential read, cold cache | **1.96 ms/page** · 448.8 MB/s · 500 pages/s |
| Full sequential read, warm cache | **1.14 ms/page** · 763.7 MB/s · 852 pages/s |
| Random access (30 scattered pages) | **1.15 ms/page** · 756.6 MB/s |
| Per-page p95 / max | 1.25 ms / 1.40 ms (warm) |
| Cold open share of a page read | ~0.7 ms of 1.1–2.0 ms — the archive is reopened and re-indexed on every `read_document_page` call |
| Cover thumbnail 360×540 | **28.9 ms** (67 KB payload) |

**Reading: the whole 50 MB archive streams in ~65 ms (warm).** A page turn is ~1 ms of
backend work, which is far below a frame at 60 Hz — the reader's perceived latency is
dominated by UI/WebView2, not by decoding.

### 300-page PDF (vector + text, US Letter)

| Metric | Result |
| --- | --- |
| Open + parse (`inspect_document`) | **0.46 ms** (p50) |
| Rasterize at 1200 px, cold | **11.73 ms/page** · 12.3 MB/s PNG · 85 pages/s |
| Rasterize at 1200 px, warm | **11.72 ms/page** · 12.3 MB/s PNG · 85 pages/s |
| Rasterize at 2400 px, cold | **36.36 ms/page** · 9.9 MB/s PNG · 27 pages/s |
| Rasterize at 2400 px, warm | **37.50 ms/page** · 9.6 MB/s PNG · 27 pages/s |
| Page-text extraction | **2.68 ms/page** (0 failures on 300/300 renders) |

**Reading: PDF pages rasterize in ~12 ms at 1200 px and ~37 ms at 2400 px**, i.e. roughly 85 or
27 pages per second respectively. With the reader's 3-page `rayon` lookahead preloading, page
turns should stay ahead of the user at typical screen widths; the 2400 px full-resolution path
is the slow one and is where a future "progressive/vsync preview" would pay off.

> **Caveat on the PDF fixture:** it is vector-only (1 MB). A real 300-page scanned PDF is
> hundreds of MB of embedded JPEG/CCITT images and will rasterize slower and be disk-bound.
> These numbers isolate Panel's rasterization + PNG encoding cost, not scan decoding.

---

## 5. Bugs this profiling found (fixed)

The harness earned its keep immediately — it exposed two real PDF defects that unit tests
with "corrupt file" fixtures could never see:

1. **`bind_pdfium` passed a directory to `LoadLibraryExW`** instead of the DLL path, which
   fails with `ERROR_MOD_NOT_FOUND` (126) on Windows. Now the platform library name is
   appended when the candidate is a directory (`formats::pdf::try_bind`).
2. **PDFium was re-bound (and dropped) on every call.** PDFium is process-global
   (`FPDF_InitLibrary` / `FPDF_DestroyLibrary`); once a `Pdfium` was dropped, the next bind
   failed, so the *second* PDF page, thumbnail, or OCR pass in a session reported
   "pdfium.dll not found". PDFium is now bound once into a `OnceLock` and shared
   (`formats::pdf::shared_pdfium`), covered by the regression test
   `formats::pdf::tests::shared_pdfium_is_not_dropped_between_calls`.

---

## 6. Reproducing / extending

```powershell
# 1. fixtures
npm run perf:fixtures

# 2. pdfium (once per checkout; gitignored)
New-Item -ItemType Directory -Force -Path src-tauri/libs/x64 | Out-Null
Invoke-WebRequest -Uri "https://github.com/bblanchon/pdfium-binaries/releases/latest/download/pdfium-win-x64.tgz" -OutFile pdfium.tgz
tar -xzf pdfium.tgz -C src-tauri/libs/x64 bin/pdfium.dll --strip-components=1
Remove-Item pdfium.tgz

# 3. profile
npm run perf:run
```

Wall time: fixture generation is a few seconds; the full harness takes ~30 s (the two
300-page PDF passes at 2400 px dominate it).
