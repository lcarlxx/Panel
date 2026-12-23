import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { computeSpineThicknessPx, LongboxView } from "./LongboxView";
import { ArcStrip } from "./ArcStrip";
import type { ComicRecord, ReadingArcRecord } from "../../types/panel";

function makeComic(id: number, title: string, pageCount: number, readStatus: "unread" | "completed" = "unread"): ComicRecord {
  return {
    id,
    folderId: 1,
    path: `C:\\Comics\\${title}.cbz`,
    fileName: `${title}.cbz`,
    format: "cbz",
    fileSize: 2 * 1024 * 1024,
    modifiedTime: 1700000000,
    contentHash: `h${id}`,
    title,
    series: title,
    issueNumber: String(id),
    year: 1986,
    writer: null,
    penciller: null,
    summary: null,
    pageCount,
    currentPage: 0,
    readStatus,
    readingDirection: "ltr",
    isMissing: false,
    errorMessage: null,
    coverAccent: "#f0c43b",
    addedAt: 1700000000,
    lastReadAt: null,
  };
}

describe("LongboxView & ArcStrip", () => {
  it("gives omnibuses a visibly thicker spine than single issues", () => {
    const single = makeComic(1, "Floppy #1", 24);
    const omnibus = makeComic(2, "Omnibus Vol 1", 480);
    expect(computeSpineThicknessPx(omnibus)).toBeGreaterThan(computeSpineThicknessPx(single) * 3);
  });

  it("flicks through stacked covers in LongboxView", () => {
    const c1 = makeComic(1, "Issue #1", 24);
    const c2 = makeComic(2, "Trade Vol 1", 160);
    const onOpen = vi.fn();
    render(
      <LongboxView
        comics={[c1, c2]}
        lang="en"
        thumbVersions={{}}
        onOpenComic={onOpen}
        onPeekComic={() => {}}
      />,
    );
    expect(screen.getByRole("heading", { name: "Issue #1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Flip Back/i }));
    expect(screen.getByRole("heading", { name: "Trade Vol 1" })).toBeTruthy();

    // Global keyboard arrows work without manually focusing the stage
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByRole("heading", { name: "Issue #1" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByRole("heading", { name: "Trade Vol 1" })).toBeTruthy();
  });

  it("renders EPUB cover images in Cover Flow and falls back to text poster only on load error", () => {
    const epubBook: ComicRecord = {
      ...makeComic(10, "Dune", 12),
      format: "epub",
      fileName: "Dune.epub",
    };
    const { container } = render(
      <LongboxView
        comics={[epubBook]}
        lang="en"
        thumbVersions={{}}
        onOpenComic={() => {}}
        onPeekComic={() => {}}
      />,
    );
    const img = container.querySelector(".coverflow-card img") as HTMLImageElement | null;
    expect(img).not.toBeNull();
    if (img) fireEvent.error(img);
    expect(container.querySelector(".coverflow-card .cover-text-poster")).not.toBeNull();
  });

  it("displays ArcStrip progress and jumps to next unread issue", () => {
    const c1 = makeComic(1, "Prelude #1", 24, "completed");
    const c2 = makeComic(2, "Climax #2", 32, "unread");
    const arc: ReadingArcRecord = {
      id: 1,
      name: "Cosmic Event",
      description: null,
      createdAt: 1,
      comics: [c1, c2],
      completedCount: 1,
      totalCount: 2,
    };
    const onOpen = vi.fn();
    render(
      <ArcStrip
        arcs={[arc]}
        allComics={[c1, c2]}
        lang="en"
        onCreateArc={() => {}}
        onDeleteArc={() => {}}
        onUpdateArcComics={() => {}}
        onOpenComic={onOpen}
      />,
    );
    expect(screen.getByText(/1\/2 read/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue Arc/i }));
    expect(onOpen).toHaveBeenCalledWith(c2);
  });
});
