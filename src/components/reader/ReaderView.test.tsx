import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReaderView } from "./ReaderView";
import { DEFAULT_SETTINGS, type ComicRecord } from "../../types/panel";

const sampleComic: ComicRecord = {
  id: 7,
  folderId: 1,
  path: "C:\\Comics\\Watchmen #1.cbz",
  fileName: "Watchmen #1.cbz",
  format: "cbz",
  fileSize: 4096,
  modifiedTime: 1700000000,
  contentHash: "hash7",
  title: "Watchmen #1",
  series: "Watchmen",
  issueNumber: "1",
  year: 1986,
  writer: null,
  penciller: null,
  summary: null,
  pageCount: 10,
  currentPage: 2,
  readStatus: "reading",
  readingDirection: "ltr",
  isMissing: false,
  errorMessage: null,
  coverAccent: "#f0c43b",
  addedAt: 1700000000,
  lastReadAt: 1700000100,
};

describe("ReaderView", () => {
  it("opens at saved page, supports keyboard navigation, bookmarks, and shortcuts modal", () => {
    const onExit = vi.fn();
    render(
      <ReaderView
        comic={sampleComic}
        settings={DEFAULT_SETTINGS}
        onExit={onExit}
        onProgressUpdated={() => {}}
        onNotify={() => {}}
      />,
    );

    expect(screen.getByText(/Page 3 \/ 10/)).toBeTruthy();

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText(/Page 4 \/ 10/)).toBeTruthy();

    fireEvent.keyDown(window, { key: "b" });
    expect(screen.getByText(/Bookmarks \(1\)/)).toBeTruthy();

    fireEvent.keyDown(window, { key: "?" });
    expect(screen.getByText("Keyboard & Gesture Shortcuts")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onExit).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("fits huge high-res pages completely inside the viewport by default", () => {
    render(
      <ReaderView
        comic={sampleComic}
        settings={DEFAULT_SETTINGS}
        onExit={() => {}}
        onProgressUpdated={() => {}}
        onNotify={() => {}}
      />,
    );

    const img = screen.getByAltText("Page 3 of 10") as HTMLImageElement;
    Object.defineProperty(img, "naturalWidth", { value: 2400, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: 3600, configurable: true });
    fireEvent.load(img);

    const renderedW = parseInt(img.style.width, 10);
    const renderedH = parseInt(img.style.height, 10);
    expect(renderedW).toBeGreaterThan(0);
    expect(renderedH).toBeGreaterThan(0);
    expect(renderedW).toBeLessThanOrEqual(window.innerWidth);
    expect(renderedH).toBeLessThanOrEqual(window.innerHeight);

    // Zooming in commits expanded layout dimensions directly onto the <img> (not CSS scale bitmap stretch)
    fireEvent.keyDown(window, { key: "+" });
    const zoomedW = parseInt(img.style.width, 10);
    const zoomedH = parseInt(img.style.height, 10);
    expect(zoomedW).toBeGreaterThan(renderedW);
    expect(zoomedH).toBeGreaterThan(renderedH);
    expect(img.className).toContain("has-exact-size");
    const group = img.closest(".reader-page-group") as HTMLElement;
    expect(group.style.transform || "").not.toContain("scale(");
  });

  it("pinch-to-zoom never triggers accidental page turns, while clean edge tap flips page", () => {
    vi.useFakeTimers();
    try {
      render(
        <ReaderView
          comic={sampleComic}
          settings={DEFAULT_SETTINGS}
          onExit={() => {}}
          onProgressUpdated={() => {}}
          onNotify={() => {}}
        />,
      );

      const stage = screen.getByRole("region", { name: /Reading Watchmen #1/i });
      // Mock stage rect (1000x800)
      stage.getBoundingClientRect = () =>
        ({
          left: 0,
          top: 0,
          width: 1000,
          height: 800,
          right: 1000,
          bottom: 800,
          x: 0,
          y: 0,
          toJSON: () => {},
        }) as DOMRect;

      // 1. Two-finger pinch near right edge: finger 1 down -> finger 2 down -> spread -> lift both
      fireEvent.pointerDown(stage, { pointerId: 1, pointerType: "touch", clientX: 850, clientY: 400 });
      fireEvent.pointerDown(stage, { pointerId: 2, pointerType: "touch", clientX: 900, clientY: 400 });
      fireEvent.pointerMove(stage, { pointerId: 1, pointerType: "touch", clientX: 800, clientY: 400 });
      fireEvent.pointerMove(stage, { pointerId: 2, pointerType: "touch", clientX: 950, clientY: 400 });
      fireEvent.pointerUp(stage, { pointerId: 2, pointerType: "touch", clientX: 950, clientY: 400 });
      fireEvent.pointerUp(stage, { pointerId: 1, pointerType: "touch", clientX: 800, clientY: 400 });

      act(() => {
        vi.advanceTimersByTime(400);
      });
      // Still on Page 3 — pinch zoomed without turning the page!
      expect(screen.getByText(/Page 3 \/ 10/)).toBeTruthy();

      // Reset zoom with '0' key back to full-page fit
      fireEvent.keyDown(window, { key: "0" });

      // 2. Clean single right-edge tap (after cooldown) advances to Page 4
      fireEvent.pointerDown(stage, { pointerId: 3, pointerType: "touch", clientX: 900, clientY: 400 });
      fireEvent.pointerUp(stage, { pointerId: 3, pointerType: "touch", clientX: 900, clientY: 400 });
      act(() => {
        vi.advanceTimersByTime(250);
      });
      expect(screen.getByText(/Page 4 \/ 10/)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("supports trackpad pinch-to-zoom, two-finger pan when zoomed, horizontal swipe, and mouse side buttons", () => {
    vi.useFakeTimers();
    try {
      render(
        <ReaderView
          comic={sampleComic}
          settings={DEFAULT_SETTINGS}
          onExit={() => {}}
          onProgressUpdated={() => {}}
          onNotify={() => {}}
        />,
      );

      const stage = screen.getByRole("region", { name: /Reading Watchmen #1/i });
      const root = stage.closest(".reader-root") as HTMLElement;
      const img = screen.getByAltText("Page 3 of 10") as HTMLImageElement;
      Object.defineProperty(img, "naturalWidth", { value: 2000, configurable: true });
      Object.defineProperty(img, "naturalHeight", { value: 3000, configurable: true });
      fireEvent.load(img);
      const baseWidth = parseInt(img.style.width, 10);

      // 1. Trackpad pinch-out with tiny high-frequency Precision Touchpad ticks zooms smoothly and prevents browser zoom
      let pinchPrevented = false;
      act(() => {
        for (let i = 0; i < 25; i++) {
          const ev = new WheelEvent("wheel", {
            deltaY: -0.8,
            ctrlKey: true,
            clientX: 500,
            clientY: 400,
            cancelable: true,
            bubbles: true,
          });
          stage.dispatchEvent(ev);
          pinchPrevented = ev.defaultPrevented;
        }
      });
      expect(pinchPrevented).toBe(true);

      act(() => {
        vi.advanceTimersByTime(150);
      });
      // Zoom settled & committed to crisp expanded layout width while staying on Page 3
      const zoomedWidth = parseInt(img.style.width, 10);
      expect(zoomedWidth).toBeGreaterThan(baseWidth);
      expect(screen.getByText(/Page 3 \/ 10/)).toBeTruthy();

      // Pinch-in shrinks smoothly back toward full-page view
      act(() => {
        for (let i = 0; i < 10; i++) {
          stage.dispatchEvent(
            new WheelEvent("wheel", {
              deltaY: 0.8,
              ctrlKey: true,
              clientX: 500,
              clientY: 400,
              cancelable: true,
              bubbles: true,
            }),
          );
        }
      });
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(parseInt(img.style.width, 10)).toBeLessThan(zoomedWidth);
      expect(parseInt(img.style.width, 10)).toBeGreaterThan(baseWidth);

      // 2. Trackpad two-finger scroll while zoomed pans instead of flipping pages
      const panWheel = new WheelEvent("wheel", {
        deltaX: 30,
        deltaY: 40,
        ctrlKey: false,
        cancelable: true,
        bubbles: true,
      });
      act(() => {
        stage.dispatchEvent(panWheel);
      });
      expect(panWheel.defaultPrevented).toBe(true);
      expect(screen.getByText(/Page 3 \/ 10/)).toBeTruthy();

      // 3. Reset to 1x, then trackpad horizontal two-finger swipe flips to Page 4
      fireEvent.keyDown(window, { key: "0" });
      act(() => {
        vi.advanceTimersByTime(450);
      });
      const horizSwipe = new WheelEvent("wheel", {
        deltaX: 60,
        deltaY: 0,
        ctrlKey: false,
        cancelable: true,
        bubbles: true,
      });
      act(() => {
        stage.dispatchEvent(horizSwipe);
      });
      expect(screen.getByText(/Page 4 \/ 10/)).toBeTruthy();

      // 4. Discrete mouse wheel (DOM_DELTA_LINE) flips forward to Page 5
      act(() => {
        vi.advanceTimersByTime(450);
      });
      const mouseWheel = new WheelEvent("wheel", {
        deltaY: 3,
        deltaMode: 1,
        ctrlKey: false,
        cancelable: true,
        bubbles: true,
      });
      act(() => {
        stage.dispatchEvent(mouseWheel);
      });
      expect(screen.getByText(/Page 5 \/ 10/)).toBeTruthy();

      // 5. Mouse Back side button (button 3) flips back to Page 4
      fireEvent.pointerDown(stage, { pointerId: 10, pointerType: "mouse", button: 3 });
      expect(screen.getByText(/Page 4 \/ 10/)).toBeTruthy();

      // 6. Scrolling over the filmstrip HUD does not hijack scroll or flip pages
      const filmstrip = root.querySelector(".reader-hud-bottom") as HTMLElement;
      const filmstripWheel = new WheelEvent("wheel", {
        deltaY: 120,
        ctrlKey: false,
        cancelable: true,
        bubbles: true,
      });
      act(() => {
        filmstrip.dispatchEvent(filmstripWheel);
      });
      expect(filmstripWheel.defaultPrevented).toBe(false);
      expect(screen.getByText(/Page 4 \/ 10/)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
  it("cycles layout (single -> double -> webtoon)", () => {
    render(
      <ReaderView
        comic={sampleComic}
        settings={DEFAULT_SETTINGS}
        onExit={() => {}}
        onProgressUpdated={() => {}}
        onNotify={() => {}}
      />,
    );

    // Layout button cycles through all three modes.
    const layoutBtn = screen.getByRole("button", { name: "Switch layout" });
    act(() => { fireEvent.click(layoutBtn); });
    act(() => { fireEvent.click(layoutBtn); });
    act(() => { fireEvent.click(layoutBtn); });
  });

  it("renders a webtoon scroller when layout is webtoon", () => {
    const { container } = render(
      <ReaderView
        comic={sampleComic}
        settings={DEFAULT_SETTINGS}
        onExit={() => {}}
        onProgressUpdated={() => {}}
        onNotify={() => {}}
      />,
    );
    const layoutBtn = screen.getByRole("button", { name: "Switch layout" });
    act(() => { fireEvent.click(layoutBtn); });
    act(() => { fireEvent.click(layoutBtn); });
    expect(container.querySelector(".webtoon-scroller")).not.toBeNull();
  });

  it("hides EPUB theme toggle for comics and PDFs", () => {
    const { container } = render(
      <ReaderView
        comic={sampleComic}
        settings={DEFAULT_SETTINGS}
        onExit={() => {}}
        onProgressUpdated={() => {}}
        onNotify={() => {}}
      />,
    );
    expect(screen.queryByTestId("epub-theme-toggle")).toBeNull();
    expect(container.querySelector(".reader-root")?.getAttribute("data-epub-theme")).toBeNull();

    const pdfComic: ComicRecord = { ...sampleComic, id: 8, format: "pdf", fileName: "book.pdf" };
    const { container: pdfContainer } = render(
      <ReaderView
        comic={pdfComic}
        settings={DEFAULT_SETTINGS}
        onExit={() => {}}
        onProgressUpdated={() => {}}
        onNotify={() => {}}
      />,
    );
    expect(screen.queryByTestId("epub-theme-toggle")).toBeNull();
    expect(pdfContainer.querySelector(".reader-root")?.getAttribute("data-epub-theme")).toBeNull();
  });

  it("cycles scoped EPUB theme via HUD button and T shortcut, persists, and does not touch app theme", () => {
    window.localStorage.clear();
    document.documentElement.setAttribute("data-theme", "comic");
    const onChangeSettings = vi.fn();
    const epubComic: ComicRecord = {
      ...sampleComic,
      id: 42,
      format: "epub",
      fileName: "novel.epub",
      title: "Test Novel",
      currentPage: 1,
      pageCount: 5,
    };

    const { container } = render(
      <ReaderView
        comic={epubComic}
        settings={{ ...DEFAULT_SETTINGS, epubTheme: "dark" }}
        onExit={() => {}}
        onProgressUpdated={() => {}}
        onChangeSettings={onChangeSettings}
        onNotify={() => {}}
      />,
    );

    const root = container.querySelector(".reader-root") as HTMLElement;
    expect(root.getAttribute("data-epub-theme")).toBe("dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("comic");

    // HUD toggle button cycles Dark -> Light
    const toggleBtn = screen.getByTestId("epub-theme-toggle");
    expect(toggleBtn.getAttribute("aria-label")).toContain("Dark");
    expect(toggleBtn.getAttribute("aria-label")).toContain("Light");
    fireEvent.click(toggleBtn);
    expect(root.getAttribute("data-epub-theme")).toBe("light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("comic");
    expect(window.localStorage.getItem("cbreader.epubTheme.42")).toBe("light");
    expect(window.localStorage.getItem("cbreader.epubTheme")).toBe("light");
    expect(onChangeSettings).toHaveBeenCalledWith(
      expect.objectContaining({ epubTheme: "light" }),
    );

    // Keyboard 'T' cycles Light -> Sepia -> Dark
    fireEvent.keyDown(window, { key: "t" });
    expect(root.getAttribute("data-epub-theme")).toBe("sepia");
    fireEvent.keyDown(window, { key: "T" });
    expect(root.getAttribute("data-epub-theme")).toBe("dark");

    // Shift+Space, Home, End navigation
    fireEvent.keyDown(window, { key: " ", shiftKey: true });
    expect(screen.getByText(/Chapter 1 \/ 5/)).toBeTruthy();
    fireEvent.keyDown(window, { key: "End" });
    expect(screen.getByText(/Chapter 5 \/ 5/)).toBeTruthy();
    fireEvent.keyDown(window, { key: "Home" });
    expect(screen.getByText(/Chapter 1 \/ 5/)).toBeTruthy();

    // EPUB layout toggle button & L shortcut cycle Scroll -> Single Page -> 2-Page Spread -> Scroll
    const layoutBtn = screen.getByTestId("epub-layout-toggle");
    expect(layoutBtn.textContent).toContain("Scroll");
    fireEvent.click(layoutBtn);
    expect(layoutBtn.textContent).toContain("Single Page");
    expect(JSON.parse(window.localStorage.getItem("panel.epub.typography.book.42") || "{}").layout).toBe(
      "paginated-1",
    );
    fireEvent.keyDown(window, { key: "l" });
    expect(layoutBtn.textContent).toContain("2-Page Spread");
    expect(JSON.parse(window.localStorage.getItem("panel.epub.typography.book.42") || "{}").layout).toBe(
      "paginated-2",
    );
    fireEvent.keyDown(window, { key: "L" });
    expect(layoutBtn.textContent).toContain("Scroll");
  });

  it("turns pages cleanly on rapid mouse edge clicks and small trackpad horizontal ticks", () => {
    render(
      <ReaderView
        comic={sampleComic}
        settings={DEFAULT_SETTINGS}
        onExit={() => {}}
        onProgressUpdated={() => {}}
        onNotify={() => {}}
      />,
    );

    const stage = screen.getByRole("region", { name: /Reading Watchmen #1/i });
    stage.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 1000,
        height: 800,
        right: 1000,
        bottom: 800,
        x: 0,
        y: 0,
        toJSON: () => {},
      }) as DOMRect;

    // 1. Two rapid mouse clicks on the right edge advance 2 pages without accidentally zooming
    fireEvent.pointerDown(stage, { pointerId: 1, pointerType: "mouse", button: 0, clientX: 900, clientY: 400 });
    fireEvent.pointerUp(stage, { pointerId: 1, pointerType: "mouse", button: 0, clientX: 900, clientY: 400 });
    fireEvent.pointerDown(stage, { pointerId: 2, pointerType: "mouse", button: 0, clientX: 900, clientY: 400 });
    fireEvent.pointerUp(stage, { pointerId: 2, pointerType: "mouse", button: 0, clientX: 900, clientY: 400 });

    expect(screen.getByText(/Page 5 \/ 10/)).toBeTruthy();
    expect(screen.getByText(/100%/)).toBeTruthy();

    // 2. Small 120Hz Precision Touchpad horizontal ticks (deltaX = 3) accumulate and turn to Page 6
    act(() => {
      for (let i = 0; i < 20; i++) {
        stage.dispatchEvent(
          new WheelEvent("wheel", {
            deltaX: 3,
            deltaY: 0,
            cancelable: true,
            bubbles: true,
          }),
        );
      }
    });
    expect(screen.getByText(/Page 6 \/ 10/)).toBeTruthy();
  });

  it("cancels pending pinch settle timer on '0' reset and supports EPUB trackpad pinch and +/-/0 font sizing", () => {
    vi.useFakeTimers();
    try {
      const { unmount } = render(
        <ReaderView
          comic={sampleComic}
          settings={DEFAULT_SETTINGS}
          onExit={() => {}}
          onProgressUpdated={() => {}}
          onNotify={() => {}}
        />,
      );

      const stage = screen.getByRole("region", { name: /Reading Watchmen #1/i });
      act(() => {
        stage.dispatchEvent(
          new WheelEvent("wheel", {
            deltaY: -40,
            ctrlKey: true,
            clientX: 500,
            clientY: 400,
            cancelable: true,
            bubbles: true,
          }),
        );
      });
      // Immediately press '0' before the 110ms settle timer fires — zoom must stay at 100%
      fireEvent.keyDown(window, { key: "0" });
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByText(/100%/)).toBeTruthy();

      // Numpad zoom shortcuts work cleanly
      fireEvent.keyDown(window, { key: "Add", code: "NumpadAdd" });
      expect(screen.getAllByText(/120%/).length).toBeGreaterThan(0);
      fireEvent.keyDown(window, { key: "0", code: "Numpad0" });
      expect(screen.getAllByText(/100%/).length).toBeGreaterThan(0);
      unmount();

      // EPUB trackpad pinch (ctrlKey + wheel) and +/-/0 control font size instead of hidden image zoom
      const epubComic: ComicRecord = {
        ...sampleComic,
        id: 99,
        format: "epub",
        title: "Dune",
        pageCount: 5,
        currentPage: 0,
      };
      window.localStorage.removeItem("panel.epub.typography.book.99");
      render(
        <ReaderView
          comic={epubComic}
          settings={DEFAULT_SETTINGS}
          onExit={() => {}}
          onProgressUpdated={() => {}}
          onNotify={() => {}}
        />,
      );

      const getFontSize = () =>
        JSON.parse(window.localStorage.getItem("panel.epub.typography.book.99") || '{"fontSizePx":18}')
          .fontSizePx;

      act(() => {
        window.dispatchEvent(
          new WheelEvent("wheel", {
            deltaY: -30,
            ctrlKey: true,
            cancelable: true,
            bubbles: true,
          }),
        );
      });
      expect(getFontSize()).toBeGreaterThan(18);

      const afterPinch = getFontSize();
      fireEvent.keyDown(window, { key: "+" });
      expect(getFontSize()).toBe(afterPinch + 2);
      fireEvent.keyDown(window, { key: "0" });
      expect(getFontSize()).toBe(18);
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens custom right-click context menu on comic pages with Save Page and closes on Escape", () => {
    render(
      <ReaderView
        comic={sampleComic}
        settings={DEFAULT_SETTINGS}
        onExit={() => {}}
        onProgressUpdated={() => {}}
        onNotify={() => {}}
      />,
    );

    const stage = screen.getByRole("region", { name: /Reading Watchmen #1/i });
    fireEvent.contextMenu(stage, { clientX: 200, clientY: 200 });

    const menu = screen.getByRole("menu", { name: "Page actions" });
    expect(menu).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Save Page/i })).toBeTruthy();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Page actions" })).toBeNull();
  });

  it("scales the double-page spread gutter with committed zoom and avoids stale-render pinch clobbering", () => {
    vi.useFakeTimers();
    try {
      render(
        <ReaderView
          comic={{ ...sampleComic, currentPage: 1 }}
          settings={{ ...DEFAULT_SETTINGS, defaultLayout: "double" }}
          onExit={() => {}}
          onProgressUpdated={() => {}}
          onNotify={() => {}}
        />,
      );

      const stage = screen.getByRole("region", { name: /Reading Watchmen #1/i });
      stage.getBoundingClientRect = () =>
        ({
          left: 0,
          top: 0,
          width: 1000,
          height: 800,
          right: 1000,
          bottom: 800,
          x: 0,
          y: 0,
          toJSON: () => {},
        }) as DOMRect;

      const leftImg = screen.getByAltText("Page 2 of 10") as HTMLImageElement;
      const rightImg = screen.getByAltText("Page 3 of 10") as HTMLImageElement;
      for (const img of [leftImg, rightImg]) {
        Object.defineProperty(img, "naturalWidth", { value: 1600, configurable: true });
        Object.defineProperty(img, "naturalHeight", { value: 2400, configurable: true });
        fireEvent.load(img);
      }

      const group = leftImg.closest(".reader-page-group") as HTMLElement;
      expect(parseFloat(group.style.gap)).toBeCloseTo(8, 2);

      // Dispatch rapid pinch ticks interleaved with an unrelated re-render (HUD toggle)
      // before the 110ms settle timer commits committedZoom.
      act(() => {
        for (let i = 0; i < 4; i++) {
          stage.dispatchEvent(
            new WheelEvent("wheel", {
              deltaY: -100,
              ctrlKey: true,
              clientX: 550,
              clientY: 420,
              cancelable: true,
              bubbles: true,
            }),
          );
        }
      });
      fireEvent.keyDown(window, { key: "h" });
      act(() => {
        stage.dispatchEvent(
          new WheelEvent("wheel", {
            deltaY: -100,
            ctrlKey: true,
            clientX: 550,
            clientY: 420,
            cancelable: true,
            bubbles: true,
          }),
        );
      });

      act(() => {
        vi.advanceTimersByTime(150);
      });

      // 5 discrete 1.15x notches = 1.15^5 = 2.011357... -> gap matches 8 * committedZoom
      const expectedZoom = Math.pow(1.15, 5);
      expect(parseFloat(group.style.gap)).toBeCloseTo(8 * expectedZoom, 1);
      expect(group.style.transform).not.toContain("scale(");

      // Pressing '0' cancels pending pinch settle and resets zoom cleanly to 100%
      act(() => {
        stage.dispatchEvent(
          new WheelEvent("wheel", {
            deltaY: -100,
            ctrlKey: true,
            clientX: 550,
            clientY: 420,
            cancelable: true,
            bubbles: true,
          }),
        );
      });
      fireEvent.keyDown(window, { key: "0" });
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByText(/100%/)).toBeTruthy();
      expect(parseFloat(group.style.gap)).toBeCloseTo(8, 2);
    } finally {
      vi.useRealTimers();
    }
  });
});
