import type { ComicRecord } from "../types/panel";

/**
 * Formats monospace print-comic metadata such as "#137 · 1980 · 22/34".
 */
export function formatComicSubmeta(comic: ComicRecord): string {
  const parts: string[] = [];
  if (comic.issueNumber) {
    parts.push(`#${comic.issueNumber}`);
  }
  if (comic.year) {
    parts.push(String(comic.year));
  }
  if (comic.pageCount > 0) {
    const shownPage = Math.min(comic.currentPage + 1, comic.pageCount);
    if (comic.format === "epub") {
      const unit = comic.pageCount === 1 ? "chapter" : "chapters";
      if (comic.readStatus === "unread" && comic.currentPage === 0) {
        parts.push(`${comic.pageCount} ${unit}`);
      } else {
        parts.push(`${shownPage}/${comic.pageCount} ${unit}`);
      }
    } else if (comic.readStatus === "unread" && comic.currentPage === 0) {
      parts.push(`${comic.pageCount}p`);
    } else {
      parts.push(`${shownPage}/${comic.pageCount}`);
    }
  }
  return parts.join(" · ") || comic.format.toUpperCase();
}

export function readingProgressPercent(comic: ComicRecord): number {
  if (comic.pageCount <= 0) return 0;
  if (comic.readStatus === "completed") return 100;
  if (comic.readStatus === "unread" && comic.currentPage === 0) return 0;
  return Math.min(100, Math.max(0, Math.round(((comic.currentPage + 1) / comic.pageCount) * 100)));
}
