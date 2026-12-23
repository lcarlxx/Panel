# Panel — Manual Touchscreen & Input Test Checklist

Because automated CI cannot test physical capacitive touchscreens, run this checklist on a Windows touch device before cutting a release.

## How to mark a result
Tick a box only when the step passes its stated criterion. If it fails, leave the
box empty and note what you saw after the line (`FAIL: ...`). Every item below is
written so it can be judged pass or fail without interpretation.

## Environment
- Device / screen resolution / Windows display scaling (%):
- Panel version / commit:
- Test files used (CBZ, CBR, CB7, CBT, CBA, PDF, EPUB, TXT):

---

## 1. Library & Chrome Touch Ergonomics
- [ ] Every interactive button, toolbar control, and modal action is at least 44x44px on touch screens.
- [ ] Scrolling the cover grid with one finger is smooth with zero stutter while thumbnails populate progressively.
- [ ] Tapping a cover immediately opens the reader to the saved page.
- [ ] Drag-and-drop of files or folders onto the window works cleanly.

## 2. Page Turning & Navigation Gestures
- [ ] **Swipe left** turns to the next page (LTR) or previous page (RTL) with smooth inertial momentum.
- [ ] **Swipe right** turns to the previous page (LTR) or next page (RTL).
- [ ] **Tap right edge zone** turns forward (zone is wide enough for comfortable thumb reach).
- [ ] **Tap left edge zone** turns backward.
- [ ] **Tap center zone** toggles zero-chrome reader controls on and off with smooth GPU-composited motion (<200ms, no stutter).
- [ ] **Swipe in Webtoon mode** scrolls vertically continuously without hijacking horizontal swipes prematurely.

## 3. Zoom & Pan Gestures
- [ ] **Pinch to zoom** smoothly scales the page; line art stays crisp (re-rendered at zoom resolution rather than blurry bitmap scaling, especially on PDFs and high-res scans).
- [ ] **Double-tap** zooms in to the tapped region; double-tapping again returns to the active fit mode.
- [ ] **Single-finger drag while zoomed** pans smoothly within page bounds without accidentally triggering a page turn until hitting the edge.

## 4. Corner Thumb-Arc Menu (One-Handed Touch)
- [ ] Opening the corner thumb-arc button works comfortably with either thumb.
- [ ] Thumb-arc provides quick access to: layout mode, fit mode, bookmark toggle, fullscreen, and exit to library.
- [ ] All thumb-arc targets are >= 44px and dismiss cleanly on outside tap.

## 5. Layout & Reading Modes
- [ ] **Single Page**: fits properly across Fit Width, Fit Height, Original Size, and Custom Zoom.
- [ ] **Double-Page Spread**: displays paired pages; wide landscape pages (aspect ratio > 1.25) automatically display solo as a full spread.
- [ ] **Webtoon Vertical Scroll**: continuous vertical strip with progressive preloading and accurate current-page tracking.
- [ ] **Right-to-Left (Manga)**: swaps swipe/edge-tap/arrow directions and double-page pairing order.
- [ ] **EPUB / Plain Text**: chapters display cleanly with readable typography, page/chapter navigation, and scalable text size.

## 6. Filmstrip, Bookmarks & Utilities
- [ ] Dragging across the **filmstrip scrubber** previews and jumps to any page quickly.
- [ ] Toggling a **bookmark** shows a tick on the filmstrip and allows jumping directly to bookmarked pages.
- [ ] **Save current page** exports a valid PNG or JPEG via native save dialog.
- [ ] **Fullscreen toggle** enters and exits cleanly via touch button, `F` key, and `Esc`.

## 7. Mouse & Keyboard Parity (Non-Touch Verification)
- [ ] Mouse wheel turns pages (single/double) or scrolls smoothly (webtoon).
- [ ] `Ctrl + Wheel` zooms in and out cleanly.
- [ ] Drag-to-pan works with mouse when zoomed.
- [ ] Arrow keys, `PageUp`/`PageDown`, `+`/`-`, `F`, `B`, `?` (shortcuts help), and `Esc` all work without a mouse or touchscreen.
- [ ] Tab focus ring is clearly visible across every view and modal; fullscreen is reachable via keyboard alone.

## 8. Accessibility & Visual Polish
- [ ] Print-Comic (`#111111`), High-Contrast, and Light themes all have sharp borders, zero blurry shadows, and readable WCAG AA contrast.
- [ ] Large text setting scales UI cleanly without clipped labels.
- [ ] Windows **Reduced Motion** preference disables HUD transitions and animations.
- [ ] Closing and reopening Panel resumes the last comic at the exact saved page.
- [ ] **Screen reader (Narrator / NVDA):** Open Library, Instant Peek, Reader HUD, Search Drawer, and Settings; tab through all controls (PASS: every icon button announces a meaningful label, no nested button announcements on cover cards, and `Esc` returns cleanly from modals/popups).
- [ ] **Windows display scaling (100%, 125%, 150%, 200%) & text scale (100%, 120%, 135%):** Inspect Library toolbar, Reader HUD, EPUB drawers, and Settings in EN/ES/FR/JA (PASS: no clipped or overlapping labels).

## 8b. Hardware, Multi-Monitor & Long-Session Checks (`NEEDS HUMAN` — v0.6.0 QA)
- [ ] **Precision Trackpad (Windows):** Two-finger pinch zooms smoothly without triggering browser/WebView2 chrome zoom (`Ctrl++`/`Ctrl+-`/`Ctrl+0` affect reader only); two-finger horizontal swipe turns pages with momentum (PASS: smooth ~60 fps, chrome stays at 100%).
- [ ] **Multi-monitor & disconnected monitor restore:** Move Panel to a secondary monitor, close it, disconnect/disable that monitor, and relaunch (PASS: window appears visible on the primary monitor, not off-screen).
- [ ] **Removable drive & OneDrive online-only files:** Add a folder on a USB drive, unplug it, rescan (PASS: comics marked `Missing` cleanly without deleting progress); reconnect and rescan (PASS: comics recover with saved page and bookmarks intact). Open an OneDrive cloud-only stub (PASS: hydrates cleanly or reports a clear error without hanging).
- [ ] **Encrypted / multi-volume / 1 GB+ archives:** Open a real password-protected RAR5/CB7/CBA, a multi-volume RAR, a DRM EPUB, and a 1 GB+ archive (PASS: clear error message or smooth streaming; zero crash; other comics unaffected).
- [ ] **Sleep/resume & 2-hour soak (50 books):** Read across 50 books with rapid page turns, layout toggles, and one Windows sleep/resume cycle (PASS: working set stays under 800 MB with no steady growth, idle CPU near 0%, current page preserved).

---

## 9. Linux & macOS Smoke Test (real machine)

Linux and macOS builds are experimental: they compile and pass CI, but have not
been hand-tested. Run this short pass on a real machine and record the result.

## Environment
- OS / version / display server (X11, Wayland, macOS):
- WebKitGTK version (Linux):
- Panel version / commit:
- Tesseract installed? (`tesseract --version`) yes / no:

- [ ] **Launches:** the app window opens and the library renders (PASS: cover grid or empty state visible).
- [ ] **Adds a folder:** choosing a comics folder scans it and covers appear (PASS: at least one comic listed).
- [ ] **Opens a comic:** tapping a cover opens the reader on page 1 (PASS: first page image shown).
- [ ] **Turns a page:** arrow key or edge tap advances (PASS: page indicator increments).
- [ ] **Resumes:** closing and reopening the app returns to the last page (PASS: same page restored).
- [ ] **OCR (if Tesseract installed):** "Index / OCR Pages" completes or reports a clear install hint (PASS: either progress runs, or the error names Tesseract).
- [ ] **No crash:** reading 5 pages of a PDF produces no panic (PASS: app stays open).
- [ ] **Clean exit:** closing the window exits the process (PASS: no lingering process).

Record failures with the OS and the exact message.
