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
});
