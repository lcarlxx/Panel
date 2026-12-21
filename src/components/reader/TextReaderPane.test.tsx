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

    // Step backward inside the same chapter using imperative navRef
    let handled = false;
    act(() => {
      handled = Boolean(navRef.current?.stepPage(-1));
    });
    expect(handled).toBe(true);
    expect(scrollToSpy).toHaveBeenLastCalledWith({ left: 0, behavior: "smooth" });
    expect(screen.getByTestId("epub-page-indicator").textContent).toContain("Pages 1–2 / 4");
  });
});
