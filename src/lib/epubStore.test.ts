import { describe, expect, it } from "vitest";
import {
  DEFAULT_EPUB_TYPOGRAPHY,
  computeEpubPaginationMetrics,
  computeEpubSpreadCount,
  estimateMinutesLeft,
  exportHighlights,
  fontFamilyCss,
  formatEpubSpreadLabel,
  loadEpubAnchor,
  loadEpubTypography,
  saveEpubAnchor,
  saveEpubTypography,
} from "./epubStore";

describe("epubStore", () => {
  it("defaults to Atkinson Hyperlegible and persists typography per book", () => {
    window.localStorage.clear();
    const initial = loadEpubTypography(10);
    expect(initial.fontFamily).toBe("atkinson");
    expect(fontFamilyCss("atkinson")).toContain("Atkinson Hyperlegible");
    expect(fontFamilyCss("opendyslexic")).toContain("OpenDyslexic");

    saveEpubTypography(10, { ...DEFAULT_EPUB_TYPOGRAPHY, fontFamily: "opendyslexic", fontSizePx: 22 });
    const reloaded = loadEpubTypography(10);
    expect(reloaded.fontFamily).toBe("opendyslexic");
    expect(reloaded.fontSizePx).toBe(22);
  });

  it("round-trips intra-chapter reading position anchors", () => {
    window.localStorage.clear();
    saveEpubAnchor(5, { chapterIndex: 2, scrollRatio: 0.42, anchorText: "Call me Ishmael", updatedAt: 123 });
    const loaded = loadEpubAnchor(5);
    expect(loaded).toEqual({
      chapterIndex: 2,
      scrollRatio: 0.42,
      anchorText: "Call me Ishmael",
      updatedAt: 123,
    });
  });

  it("exports highlights to Markdown, plain text, and JSON with chapter headings and deep links", () => {
    const items = [
      {
        id: "h1",
        comicId: 7,
        chapterIndex: 1,
        chapterTitle: "Chapter 2: The Sea",
        text: "The water was glass.",
        color: "yellow" as const,
        note: "Key motif",
        createdAt: 100,
      },
    ];
    const md = exportHighlights("Moby-Dick", 7, items, "md");
    expect(md).toContain("## Chapter 2: The Sea");
    expect(md).toContain("> The water was glass.");
    expect(md).toContain("panel://book/7/chapter/2");

    const txt = exportHighlights("Moby-Dick", 7, items, "txt");
    expect(txt).toContain("[Chapter 2: The Sea]");
    expect(txt).toContain("Key motif");

    const json = JSON.parse(exportHighlights("Moby-Dick", 7, items, "json"));
    expect(json.highlights[0].deepLink).toBe("panel://book/7/chapter/2");
  });

  it("estimates remaining reading minutes from WPM pace", () => {
    expect(estimateMinutesLeft(1000, 0.5, 250)).toBe(2);
    expect(estimateMinutesLeft(100, 0.99, 250)).toBe(1);
  });

  it("computes exact drift-free pagination metrics for single-page and 2-page spread modes", () => {
    const single = computeEpubPaginationMetrics(800, 600, "paginated-1");
    expect(single.columnsPerSpread).toBe(1);
    expect(single.columnStride).toBe(single.viewportW);
    expect(single.pageStride).toBe(single.viewportW);
    expect(single.columnWidth + single.columnGap).toBe(single.viewportW);

    const spread = computeEpubPaginationMetrics(1201, 700, "paginated-2");
    expect(spread.columnsPerSpread).toBe(2);
    expect(spread.viewportW % 2).toBe(0);
    expect(spread.columnStride * 2).toBe(spread.pageStride);
    expect(spread.columnWidth * 2 + spread.columnGap + spread.padX * 2).toBe(spread.viewportW);

    // Narrow viewports fall back gracefully to 1 column
    const narrow = computeEpubPaginationMetrics(520, 700, "paginated-2");
    expect(narrow.columnsPerSpread).toBe(1);
  });

  it("computes spread counts with subpixel rounding guard and formats spread labels", () => {
    expect(computeEpubSpreadCount(1001, 1000)).toBe(1);
    expect(computeEpubSpreadCount(2000, 1000)).toBe(2);
    expect(computeEpubSpreadCount(2400, 1000)).toBe(3);

    expect(formatEpubSpreadLabel(0, 4, 1)).toBe("Page 1 / 4");
    expect(formatEpubSpreadLabel(0, 3, 2, 5)).toBe("Pages 1–2 / 5");
    expect(formatEpubSpreadLabel(2, 3, 2, 5)).toBe("Page 5 / 5");
    expect(formatEpubSpreadLabel(1, 2, 2, 4)).toBe("Pages 3–4 / 4");
  });
});
