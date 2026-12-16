# Panel — Progress Tracker

## Current Phase
**Phase 1 (v0.1)** — Foundation & core reader.

## Done
- **Commit 1 (Scaffold):** Repository initialized (`main` branch, MIT `LICENSE`, `NOTICE`, `README.md` with CBA/ACE & UnRAR licensing disclosures, `CHANGELOG.md`, `TOUCH_TEST_CHECKLIST.md`, `ARCHITECTURE.md`, `PROGRESS.md`). Tauri 2 + React + TypeScript + Vite scaffold with strict CSP, Windows file associations, single-instance handling, window state persistence, and bounded local file logger. All checks green (`cargo fmt`, `cargo clippy`, `cargo test`, `vitest`, `tsc`, `vite build`).

## In Progress
- **Commit 2:** SQLite library database (`rusqlite`), versioned migrations, `ComicInfo.xml` & filename metadata parser, and natural page ordering.

## Known Bugs
- None yet.

## Next 3 Tasks
1. **Commit 2:** Implement SQLite library database (`rusqlite`), schema migrations, `ComicInfo.xml` & filename metadata parser, natural sort, and unit tests.
2. **Commit 3:** Implement hostile-safe decoders for CBZ, CBR (isolated UnRAR wrapper + verbatim RARLAB license in `NOTICE`/`README`), CB7 (`sevenz-rust2`), CBT, CBA (`unarc-rs`), PDF (`pdfium-render`), EPUB, and TXT with synthetic test fixtures (valid, corrupt, password-protected).
3. **Commit 4:** Implement recursive folder scanner, `notify` watcher, on-disk thumbnail & page cache, worker-thread preloading, `panel://` custom protocol, and Tauri backend commands.
