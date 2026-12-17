# Synthetic Test Fixtures

No copyrighted comics are stored in this repository.

## Automated Synthetic Tests (`cargo test`)
`src-tauri/src/formats/mod.rs` dynamically generates small, zero-copyright synthetic files in the OS temporary directory during `cargo test`:
- **CBZ**: ZIP archive with synthetic PNG pages (`page10.png`, `page2.png` to test natural sorting), `ComicInfo.xml`, OS junk entries (`__MACOSX/`, `Thumbs.db`), plus a corrupt CBZ.
- **CBT**: GNU TAR archive with synthetic PNG pages + corrupt CBT.
- **CB7**: 7-Zip archive via `sevenz-rust2` + AES-256 password-protected CB7.
- **CBA**: Minimal valid ACE 1.0 Stored archive (valid ACE CRC16 main & file headers + PNG payload) + corrupt CBA.
- **CBR**: Corrupt CBR safety check (tests isolated `unrar` wrapper panic/error handling).
- **PDF**: Corrupt PDF header validation (and live rendering when `pdfium.dll` is present).
- **EPUB**: Valid OPF + XHTML chapter with `<script>` stripping test + DRM (`META-INF/encryption.xml`) test.
- **TXT**: Multi-page UTF-8 pagination test.

## Large Performance Fixtures (not committed)
`src-tauri/tests/perf_profile.rs` profiles a ~50 MB CBZ and a 300-page PDF. Generate them locally with
`npm run perf:fixtures`; they land in `.perf-fixtures/` (gitignored) and are fully deterministic. See
[`PERFORMANCE.md`](../PERFORMANCE.md).

## Creating a Local Synthetic CBR (RAR4 / RAR5) Fixture
Because the RARLAB UnRAR license prohibits implementing a RAR archiver in code, create a local synthetic `.cbr` manually for end-to-end manual testing using the official `rar` CLI (from WinRAR):
```powershell
# Generate two small synthetic PNGs and pack them into RAR5 and RAR4 archives:
rar a -ma5 sample_rar5.cbr page01.png page02.png ComicInfo.xml
rar a -ma4 sample_rar4.cbr page01.png page02.png ComicInfo.xml
rar a -psecret -hp sample_encrypted.cbr page01.png
```
Place those local test files in a folder outside the repository and add that folder in Panel.
