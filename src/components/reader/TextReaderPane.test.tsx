import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createRef } from "react";
import { TextReaderPane, type TextReaderNavHandle } from "./TextReaderPane";
import { DEFAULT_EPUB_TYPOGRAPHY } from "../../lib/epubStore";
import type { TextChapterDto } from "../../types/panel";

const sampleChapter: TextChapterDto = {
  title: "Chapter 1: The Loomings",
  chapterIndex: 1,
  totalChapters: 4,
  paragraphs: [
    "Call me Ishmael. Some years ago—never mind how long precisely.",
    "Whenever I find myself growing grim about the mouth, I account it high time to get to sea.",
  ],
};

function stubPaginatedLayout(
  container: HTMLElement,
  viewportW: number,
  viewportH: number,
  columnsScrollW: number,
) {
  const vp = container.querySelector(".epub-page-viewport") as HTMLDivElement;
  const cols = container.querySelector(".epub-columns") as HTMLDivElement;
  Object.defineProperty(vp, "clientWidth", { value: viewportW, configurable: true });
  Object.defineProperty(vp, "clientHeight", { value: viewportH, configurable: true });
  Object.defineProperty(cols, "scrollWidth", { value: columnsScrollW, configurable: true });
  const scrollToSpy = vi.fn(({ left }: { left?: number }) => {
    if (typeof left === "number") {
      Object.defineProperty(vp, "scrollLeft", { value: left, configurable: true });
    }
  });
  Object.defineProperty(vp, "scrollTo", { value: scrollToSpy, configurable: true });
  return { vp, cols, scrollToSpy };
}

describe("TextReaderPane horizontal pagination", () => {
  it("supports single-page horizontal navigation with buttons, wheel, and navRef before changing chapter", () => {
    window.localStorage.clear();
    const onNext = vi.fn();
    const onPrev = vi.fn();
    const onPrevToEnd = vi.fn();
    const navRef = createRef<TextReaderNavHandle | null>();

    const { container, rerender } = render(
      <TextReaderPane
        comicId={99}
        chapter={sampleChapter}
        loading={false}
        error={null}
        lang="en"
        typography={{ ...DEFAULT_EPUB_TYPOGRAPHY, layout: "paginated-1" }}
        hudVisible={false}
        navRef={navRef}
        onPrev={onPrev}
        onPrevToEnd={onPrevToEnd}
        onNext={onNext}
        onRetry={() => {}}
        onToggleHud={() => {}}
      />,
    );

    expect(container.querySelector(".epub-spine-rule")).toBeNull();
    const { vp, scrollToSpy } = stubPaginatedLayout(container, 800, 600, 2400);

    // Re-trigger resize + effect so mocked dimensions (3 pages of 800px) are measured
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    rerender(
      <TextReaderPane
        comicId={99}
        chapter={{ ...sampleChapter }}
        loading={false}
        error={null}
        lang="en"
        typography={{ ...DEFAULT_EPUB_TYPOGRAPHY, layout: "paginated-1" }}
        hudVisible={false}
        navRef={navRef}
        onPrev={onPrev}
        onPrevToEnd={onPrevToEnd}
        onNext={onNext}
        onRetry={() => {}}
        onToggleHud={() => {}}
      />,
    );

    expect(screen.getByTestId("epub-page-indicator").textContent).toContain("Page 1 / 3");

    // Clicking Prev at page 1 of chapter 2 calls onPrevToEnd (lands on end of chapter 1)
    fireEvent.click(screen.getByTestId("epub-prev-page"));
    expect(onPrevToEnd).toHaveBeenCalledTimes(1);
    expect(onPrev).not.toHaveBeenCalled();

    // Clicking Next scrolls horizontally to page 2 (left = 800) without switching chapters
    fireEvent.click(screen.getByTestId("epub-next-page"));
    expect(onNext).not.toHaveBeenCalled();
    expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 800, behavior: "smooth" });
    expect(screen.getByTestId("epub-page-indicator").textContent).toContain("Page 2 / 3");

    // Vertical wheel translates to horizontal page turn to page 3 (left = 1600)
    const wheelEv = new WheelEvent("wheel", { deltaY: 120, cancelable: true, bubbles: true });
    act(() => {
      vp.dispatchEvent(wheelEv);
    });
    expect(wheelEv.defaultPrevented).toBe(true);
    expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 1600, behavior: "smooth" });
    expect(screen.getByTestId("epub-page-indicator").textContent).toContain("Page 3 / 3");

    // navRef returns false at end boundary; clicking Next ch. advances chapter
    expect(navRef.current?.stepPage(1)).toBe(false);
    expect(screen.getByTestId("epub-next-page").textContent).toContain("Next ch.");
    fireEvent.click(screen.getByTestId("epub-next-page"));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("supports two-page spread mode with spine rule, horizontal spread stepping, and startAtEnd", () => {
    window.localStorage.clear();
    const onStartAtEndConsumed = vi.fn();
    const onNext = vi.fn();
    const navRef = createRef<TextReaderNavHandle | null>();

    const { container, rerender } = render(
      <TextReaderPane
        comicId={101}
        chapter={sampleChapter}
        loading={false}
        error={null}
        lang="en"
        typography={{ ...DEFAULT_EPUB_TYPOGRAPHY, layout: "paginated-2" }}
        hudVisible={false}
        startAtEnd={true}
        navRef={navRef}
        onStartAtEndConsumed={onStartAtEndConsumed}
        onPrev={() => {}}
        onNext={onNext}
        onRetry={() => {}}
        onToggleHud={() => {}}
      />,
    );

    expect(container.querySelector(".epub-spine-rule")).not.toBeNull();
    expect(container.querySelector(".epub-columns.is-spread")).not.toBeNull();

    // 1000px spread width, 2000px total => 2 spreads (4 columns)
    const { scrollToSpy } = stubPaginatedLayout(container, 1000, 650, 2000);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    rerender(
      <TextReaderPane
        comicId={101}
        chapter={{ ...sampleChapter }}
        loading={false}
        error={null}
        lang="en"
        typography={{ ...DEFAULT_EPUB_TYPOGRAPHY, layout: "paginated-2" }}
        hudVisible={false}
        startAtEnd={true}
        navRef={navRef}
        onStartAtEndConsumed={onStartAtEndConsumed}
        onPrev={() => {}}
        onNext={onNext}
        onRetry={() => {}}
        onToggleHud={() => {}}
      />,
    );

    expect(onStartAtEndConsumed).toHaveBeenCalled();
    expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 1000, behavior: "auto" });
    expect(screen.getByTestId("epub-page-indicator").textContent).toContain("Pages 3–4 / 4");

    // Spine rules live inside the scrolling track, centered within each spread (not fixed at 50%)
    const spineRules = Array.from(
      container.querySelectorAll<HTMLElement>(".epub-columns-track .epub-spine-rule"),
    );
    expect(spineRules).toHaveLength(2);
    expect(spineRules[0].style.left).toBe("500px");
    expect(spineRules[1].style.left).toBe("1500px");

    // Step backward inside the same chapter using imperative navRef
    let handled = false;
    act(() => {
      handled = Boolean(navRef.current?.stepPage(-1));
    });
    expect(handled).toBe(true);
    expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 0, behavior: "smooth" });
    expect(screen.getByTestId("epub-page-indicator").textContent).toContain("Pages 1–2 / 4");
  });

  it("places the selection toolbar above highlighted text, supports dragging, and resets on new selection", () => {
    const origGetSelection = window.getSelection;
    const origInnerW = window.innerWidth;
    const origInnerH = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { value: 1200, configurable: true });
    Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });

    let currentText = "";
    let currentRect = { left: 200, right: 500, top: 400, bottom: 440, width: 300, height: 40 };
    const mockSel = {
      rangeCount: 1,
      toString: () => currentText,
      getRangeAt: () => ({ getBoundingClientRect: () => currentRect }),
      removeAllRanges: () => {
        currentText = "";
      },
    };
    Object.defineProperty(window, "getSelection", {
      value: () => mockSel,
      configurable: true,
    });

    try {
      const { container } = render(
        <TextReaderPane
          comicId={102}
          chapter={sampleChapter}
          loading={false}
          error={null}
          lang="en"
          typography={{ ...DEFAULT_EPUB_TYPOGRAPHY, layout: "paginated-2" }}
          hudVisible={false}
          onPrev={() => {}}
          onNext={() => {}}
          onRetry={() => {}}
          onToggleHud={() => {}}
        />,
      );

      // First selection at top=400, centerX=350
      currentText = "Call me Ishmael.";
      currentRect = { left: 200, right: 500, top: 400, bottom: 440, width: 300, height: 40 };
      act(() => {
        document.dispatchEvent(new Event("selectionchange"));
      });

      const bar = container.querySelector(".epub-selection-bar") as HTMLDivElement;
      expect(bar).not.toBeNull();
      // Fallback barW=320, barH=44 in jsdom => left = 350 - 160 = 190, top = 400 - 44 - 10 = 346
      expect(bar.style.left).toBe("190px");
      expect(bar.style.top).toBe("346px");

      // Drag the toolbar via the drag handle by (+120, -80)
      const handle = bar.querySelector(".epub-selection-drag-handle") as HTMLSpanElement;
      fireEvent.pointerDown(handle, { pointerId: 1, clientX: 200, clientY: 360 });
      fireEvent.pointerMove(bar, { pointerId: 1, clientX: 320, clientY: 280 });
      fireEvent.pointerUp(bar, { pointerId: 1, clientX: 320, clientY: 280 });
      expect(bar.style.left).toBe("310px");
      expect(bar.style.top).toBe("266px");

      // New selection at top=550, centerX=700 must reset toolbar back above the new highlight
      currentText = "Whenever I find myself";
      currentRect = { left: 600, right: 800, top: 550, bottom: 590, width: 200, height: 40 };
      act(() => {
        document.dispatchEvent(new Event("selectionchange"));
      });
      // left = 700 - 160 = 540, top = 550 - 44 - 10 = 496
      expect(bar.style.left).toBe("540px");
      expect(bar.style.top).toBe("496px");
    } finally {
      Object.defineProperty(window, "getSelection", { value: origGetSelection, configurable: true });
      Object.defineProperty(window, "innerWidth", { value: origInnerW, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: origInnerH, configurable: true });
    }
  });

  it("applies custom screenWidthPct in both vertical scroll and horizontal paginated modes", () => {
    const { container, rerender } = render(
      <TextReaderPane
        comicId={103}
        chapter={sampleChapter}
        loading={false}
        error={null}
        lang="en"
        typography={{ ...DEFAULT_EPUB_TYPOGRAPHY, layout: "scroll", screenWidthPct: 92 }}
        hudVisible={false}
        onPrev={() => {}}
        onNext={() => {}}
        onRetry={() => {}}
        onToggleHud={() => {}}
      />,
    );

    const scrollRoot = container.querySelector(".text-reader-scroll") as HTMLDivElement;
    expect(scrollRoot.classList.contains("epub-custom-width")).toBe(true);
    expect(scrollRoot.style.getPropertyValue("--epub-screen-width")).toBe("92%");

    rerender(
      <TextReaderPane
        comicId={103}
        chapter={sampleChapter}
        loading={false}
        error={null}
        lang="en"
        typography={{ ...DEFAULT_EPUB_TYPOGRAPHY, layout: "paginated-2", screenWidthPct: 100 }}
        hudVisible={false}
        onPrev={() => {}}
        onNext={() => {}}
        onRetry={() => {}}
        onToggleHud={() => {}}
      />,
    );
    expect(scrollRoot.classList.contains("epub-custom-width")).toBe(true);
    expect(scrollRoot.style.getPropertyValue("--epub-screen-width")).toBe("100%");

    rerender(
      <TextReaderPane
        comicId={103}
        chapter={sampleChapter}
        loading={false}
        error={null}
        lang="en"
        typography={{ ...DEFAULT_EPUB_TYPOGRAPHY, layout: "scroll", screenWidthPct: null }}
        hudVisible={false}
        onPrev={() => {}}
        onNext={() => {}}
        onRetry={() => {}}
        onToggleHud={() => {}}
      />,
    );
    expect(scrollRoot.classList.contains("epub-custom-width")).toBe(false);
  });

  it("renders real inline highlights on page text, including across inline tags like <em>", () => {
    const htmlChapter: TextChapterDto = {
      title: "Sapiens",
      chapterIndex: 12,
      totalChapters: 38,
      paragraphs: [],
      html: "<p>But that turned out to be wrong. Myths, it transpired, <em>are</em> stronger than anyone could have imagined.</p>",
    };
    const { container } = render(
      <TextReaderPane
        comicId={104}
        chapter={htmlChapter}
        loading={false}
        error={null}
        lang="en"
        typography={{ ...DEFAULT_EPUB_TYPOGRAPHY, layout: "paginated-2" }}
        hudVisible={false}
        highlights={[
          {
            id: "hl-1",
            comicId: 104,
            chapterIndex: 12,
            chapterTitle: "Sapiens",
            text: "But that turned out to be wrong. Myths, it transpired, are stronger than anyone could have imagined.",
            color: "yellow",
            note: "Key takeaway",
            createdAt: 1,
          },
        ]}
        onPrev={() => {}}
        onNext={() => {}}
        onRetry={() => {}}
        onToggleHud={() => {}}
      />,
    );

    const marks = Array.from(container.querySelectorAll<HTMLElement>("mark.epub-user-hl-yellow"));
    expect(marks.length).toBeGreaterThanOrEqual(3);
    expect(marks.map((m) => m.textContent).join("")).toBe(
      "But that turned out to be wrong. Myths, it transpired, are stronger than anyone could have imagined.",
    );
    expect(marks[0].getAttribute("title")).toBe("Key takeaway");
  });

  it("preserves reading position when entering and exiting fullscreen (viewport resize)", () => {
    window.localStorage.clear();
    const { container, rerender } = render(
      <TextReaderPane
        comicId={105}
        chapter={sampleChapter}
        loading={false}
        error={null}
        lang="en"
        typography={{ ...DEFAULT_EPUB_TYPOGRAPHY, layout: "paginated-1" }}
        hudVisible={false}
        onPrev={() => {}}
        onNext={() => {}}
        onRetry={() => {}}
        onToggleHud={() => {}}
      />,
    );

    // Start in normal window: 800px wide, 5 pages (4000px total)
    const { vp, cols, scrollToSpy } = stubPaginatedLayout(container, 800, 600, 4000);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    rerender(
      <TextReaderPane
        comicId={105}
        chapter={{ ...sampleChapter }}
        loading={false}
        error={null}
        lang="en"
        typography={{ ...DEFAULT_EPUB_TYPOGRAPHY, layout: "paginated-1" }}
        hudVisible={false}
        onPrev={() => {}}
        onNext={() => {}}
        onRetry={() => {}}
        onToggleHud={() => {}}
      />,
    );

    // Go to Page 3 / 5 (ratio = 0.5, scrollLeft = 1600)
    fireEvent.click(screen.getByTestId("epub-next-page"));
    fireEvent.click(screen.getByTestId("epub-next-page"));
    expect(screen.getByTestId("epub-page-indicator").textContent).toContain("Page 3 / 5");

    // Enter fullscreen: 1200px wide, 3 pages (3600px total) — ratio 0.5 maps to Page 2 / 3 (left = 1200)
    Object.defineProperty(vp, "clientWidth", { value: 1200, configurable: true });
    Object.defineProperty(vp, "clientHeight", { value: 800, configurable: true });
    Object.defineProperty(cols, "scrollWidth", { value: 3600, configurable: true });
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 1200, behavior: "auto" });
    expect(screen.getByTestId("epub-page-indicator").textContent).toContain("Page 2 / 3");

    // Exit fullscreen back to 800px wide, 5 pages (4000px total) — ratio 0.5 returns to Page 3 / 5 (left = 1600)
    Object.defineProperty(vp, "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(vp, "clientHeight", { value: 600, configurable: true });
    Object.defineProperty(cols, "scrollWidth", { value: 4000, configurable: true });
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 1600, behavior: "auto" });
    expect(screen.getByTestId("epub-page-indicator").textContent).toContain("Page 3 / 5");
  });
});
