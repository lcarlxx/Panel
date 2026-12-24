import type { ComicRecord, ReadingArcRecord } from "../types/panel";

export interface SeriesGroup {
  key: string;
  name: string;
  comics: ComicRecord[];
  coverComic: ComicRecord;
  totalCount: number;
  unreadCount: number;
  completedCount: number;
  progressPercent: number;
  nextUnread: ComicRecord | null;
}

function normalizeSeriesKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s*\(\d{4}\)\s*$/g, "")
    .replace(/\s+/g, " ");
}

function parseIssueNum(raw: string | null): number {
  if (!raw) return Number.POSITIVE_INFINITY;
  const m = raw.match(/\d+(?:\.\d+)?/);
  return m ? Number.parseFloat(m[0]) : Number.POSITIVE_INFINITY;
}

/**
 * Groups comics into Series buckets using normalized series names (falling back
 * to the individual title when no series is parsed).
 */
export function groupComicsBySeries(comics: ComicRecord[]): SeriesGroup[] {
  const buckets = new Map<string, { displayName: string; comics: ComicRecord[] }>();

  for (const comic of comics) {
    const rawName = comic.series?.trim() || comic.title.trim();
    const key = normalizeSeriesKey(rawName) || String(comic.id);
    const existing = buckets.get(key);
    if (existing) {
      existing.comics.push(comic);
    } else {
      buckets.set(key, { displayName: rawName, comics: [comic] });
    }
  }

  const groups: SeriesGroup[] = [];
  for (const [key, entry] of buckets) {
    const sorted = [...entry.comics].sort((a, b) => {
      const ia = parseIssueNum(a.issueNumber);
      const ib = parseIssueNum(b.issueNumber);
      if (ia !== ib) return ia - ib;
      return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
    });
    const unreadCount = sorted.filter((c) => c.readStatus === "unread").length;
    const completedCount = sorted.filter((c) => c.readStatus === "completed").length;
    const inProgress = sorted.find((c) => c.readStatus === "reading") ?? null;
    const firstUnread = sorted.find((c) => c.readStatus === "unread") ?? null;
    const progressSum = sorted.reduce((acc, c) => {
      if (c.readStatus === "completed") return acc + 100;
      if (c.pageCount <= 1) return acc;
      return acc + Math.min(100, Math.round(((c.currentPage + 1) / c.pageCount) * 100));
    }, 0);

    groups.push({
      key,
      name: entry.displayName,
      comics: sorted,
      coverComic: sorted[0],
      totalCount: sorted.length,
      unreadCount,
      completedCount,
      progressPercent: sorted.length > 0 ? Math.round(progressSum / sorted.length) : 0,
      nextUnread: inProgress ?? firstUnread ?? sorted[0] ?? null,
    });
  }

  groups.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
  );
  return groups;
}

/**
 * Finds the seamless "Next Issue" after finishing `currentComic`:
 * Priority: 1) Reading Arc order, 2) Same Series order, 3) Same Folder natural order.
 */
export function findNextIssue(
  currentComic: ComicRecord,
  allComics: ComicRecord[],
  arcs: ReadingArcRecord[],
): { comic: ComicRecord; source: "arc" | "series" | "folder"; label: string } | null {
  // 1. Reading Arc order
  for (const arc of arcs) {
    const idx = arc.comics.findIndex((c) => c.id === currentComic.id);
    if (idx >= 0 && idx + 1 < arc.comics.length) {
      const next = arc.comics[idx + 1];
      if (!next.isMissing && !next.errorMessage) {
        return { comic: next, source: "arc", label: arc.name };
      }
    }
  }

  // 2. Same series order
  if (currentComic.series?.trim()) {
    const seriesKey = normalizeSeriesKey(currentComic.series);
    const matches = allComics
      .filter(
        (c) =>
          !c.isMissing &&
          !c.errorMessage &&
          c.series &&
          normalizeSeriesKey(c.series) === seriesKey,
      )
      .sort((a, b) => {
        const ia = parseIssueNum(a.issueNumber);
        const ib = parseIssueNum(b.issueNumber);
        if (ia !== ib) return ia - ib;
        return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });
      });
    const idx = matches.findIndex((c) => c.id === currentComic.id);
    if (idx >= 0 && idx + 1 < matches.length) {
      return { comic: matches[idx + 1], source: "series", label: currentComic.series };
    }
  }

  // 3. Same folder natural order
  if (currentComic.folderId !== null) {
    const matches = allComics
      .filter((c) => !c.isMissing && !c.errorMessage && c.folderId === currentComic.folderId)
      .sort((a, b) =>
        a.fileName.localeCompare(b.fileName, undefined, { numeric: true, sensitivity: "base" }),
      );
    const idx = matches.findIndex((c) => c.id === currentComic.id);
    if (idx >= 0 && idx + 1 < matches.length) {
      return { comic: matches[idx + 1], source: "folder", label: "Next in folder" };
    }
  }

  return null;
}
