import { describe, expect, it } from "vitest";
import {
  DEFAULT_EPUB_TYPOGRAPHY,
  estimateMinutesLeft,
  exportHighlights,
  fontFamilyCss,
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
});
