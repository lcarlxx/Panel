import { describe, expect, it } from "vitest";
import { formatComicSubmeta, readingProgressPercent } from "./formatMeta";
import { translate } from "../i18n";
import type { ComicRecord } from "../types/panel";

function makeComic(overrides: Partial<ComicRecord> = {}): ComicRecord {
  return {
    id: 1,
    folderId: 1,
    path: "C:\\Comics\\xmen.cbz",
    fileName: "xmen.cbz",
    format: "cbz",
    fileSize: 1024,
    modifiedTime: 1700000000,
    contentHash: "abc",
    title: "Uncanny X-Men #137",
    series: "Uncanny X-Men",
    issueNumber: "137",
    year: 1980,
    writer: null,
    penciller: null,
    summary: null,
    pageCount: 34,
    currentPage: 21,
    readStatus: "reading",
    readingDirection: "ltr",
    isMissing: false,
    errorMessage: null,
    coverAccent: "#f0c43b",
    addedAt: 1700000000,
    lastReadAt: 1700000100,
    ...overrides,
  };
}

describe("formatComicSubmeta & readingProgressPercent", () => {
  it("formats print-comic monospace metadata string", () => {
    expect(formatComicSubmeta(makeComic())).toBe("#137 · 1980 · 22/34");
  });

  it("shows page count for unread comics", () => {
    expect(
      formatComicSubmeta(makeComic({ readStatus: "unread", currentPage: 0 })),
    ).toBe("#137 · 1980 · 34p");
  });

  it("shows chapters instead of pages for EPUBs", () => {
    expect(
      formatComicSubmeta(
        makeComic({
          format: "epub",
          issueNumber: null,
          year: null,
          pageCount: 37,
          readStatus: "unread",
          currentPage: 0,
        }),
      ),
    ).toBe("37 chapters");
    expect(
      formatComicSubmeta(
        makeComic({
          format: "epub",
          issueNumber: null,
          year: null,
          pageCount: 1,
          readStatus: "unread",
          currentPage: 0,
        }),
      ),
    ).toBe("1 chapter");
    expect(
      formatComicSubmeta(
        makeComic({
          format: "epub",
          issueNumber: null,
          year: null,
          pageCount: 37,
          readStatus: "reading",
          currentPage: 4,
        }),
      ),
    ).toBe("5/37 chapters");
  });

  it("computes reading progress percentage accurately", () => {
    expect(readingProgressPercent(makeComic())).toBe(65);
    expect(readingProgressPercent(makeComic({ readStatus: "completed" }))).toBe(100);
    expect(
      readingProgressPercent(makeComic({ readStatus: "unread", currentPage: 0 })),
    ).toBe(0);
  });

  it("interpolates i18n strings cleanly", () => {
    expect(translate("en", "pageIndicator", { current: 5, total: 24 })).toBe("Page 5 / 24");
  });
});
