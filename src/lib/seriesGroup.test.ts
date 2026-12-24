import { describe, expect, it } from "vitest";
import { findNextIssue, groupComicsBySeries } from "./seriesGroup";
import { classifyTapZone, computeVisiblePages, stepPageIndex } from "./readerNavigation";
import type { ComicRecord, ReadingArcRecord } from "../types/panel";

function mkComic(id: number, overrides: Partial<ComicRecord> = {}): ComicRecord {
  return {
    id,
    folderId: 1,
    path: `C:\\Comics\\c${id}.cbz`,
    fileName: `c${id}.cbz`,
    format: "cbz",
    fileSize: 1000,
    modifiedTime: 1000,
    contentHash: `h${id}`,
    title: `Comic ${id}`,
    series: "Saga",
    issueNumber: String(id),
    year: 2024,
    writer: null,
    penciller: null,
    summary: null,
    pageCount: 20,
    currentPage: 0,
    readStatus: "unread",
    readingDirection: "ltr",
    isMissing: false,
    errorMessage: null,
    coverAccent: null,
    addedAt: 1000,
    lastReadAt: null,
    ...overrides,
  };
}

describe("seriesGroup & next issue", () => {
  it("groups comics by normalized series name and picks next unread issue", () => {
    const comics = [
      mkComic(1, { series: "Saga", issueNumber: "1", readStatus: "completed" }),
      mkComic(2, { series: "saga (2012)", issueNumber: "2", readStatus: "reading", currentPage: 5 }),
      mkComic(3, { series: "SAGA", issueNumber: "3", readStatus: "unread" }),
      mkComic(4, { series: "Akira", issueNumber: "1", readStatus: "unread" }),
    ];
    const groups = groupComicsBySeries(comics);
    expect(groups).toHaveLength(2);
    expect(groups[0].name).toBe("Akira");
    expect(groups[1].totalCount).toBe(3);
    expect(groups[1].unreadCount).toBe(1);
    expect(groups[1].nextUnread?.id).toBe(2);
  });

  it("prioritizes Reading Arc order over Series and Folder order for Next Issue", () => {
    const c1 = mkComic(1, { series: "Saga", issueNumber: "1", folderId: 1 });
    const c2 = mkComic(2, { series: "Saga", issueNumber: "2", folderId: 1 });
    const c3 = mkComic(3, { series: "Crossover", issueNumber: "1", folderId: 2 });
    const arcs: ReadingArcRecord[] = [
      {
        id: 1,
        name: "Event",
        description: null,
        createdAt: 1,
        comics: [c1, c3],
        completedCount: 0,
        totalCount: 2,
      },
    ];
    const fromArc = findNextIssue(c1, [c1, c2, c3], arcs);
    expect(fromArc?.source).toBe("arc");
    expect(fromArc?.comic.id).toBe(3);

    const fromSeries = findNextIssue(c1, [c1, c2, c3], []);
    expect(fromSeries?.source).toBe("series");
    expect(fromSeries?.comic.id).toBe(2);
  });
});

describe("spreadOffset & tapZoneMode", () => {
  it("shifts double-page pairing when spreadOffset is enabled", () => {
    const empty = new Set<number>();
    expect(computeVisiblePages(0, 6, "double", "ltr", empty, false)).toEqual([0]);
    expect(computeVisiblePages(0, 6, "double", "ltr", empty, true)).toEqual([0, 1]);
    expect(stepPageIndex(0, 6, 1, "double", empty, true)).toBe(2);
  });

  it("respects ergonomic tap zone modes", () => {
    expect(classifyTapZone(350, 1000, "standard")).toBe("center");
    expect(classifyTapZone(350, 1000, "left-handed")).toBe("left");
    expect(classifyTapZone(650, 1000, "right-handed")).toBe("right");
    expect(classifyTapZone(340, 1000, "wide")).toBe("left");
  });
});
