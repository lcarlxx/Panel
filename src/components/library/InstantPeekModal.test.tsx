import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { InstantPeekModal } from "./InstantPeekModal";
import type { ComicRecord } from "../../types/panel";

const sampleComic: ComicRecord = {
  id: 10,
  folderId: 1,
  path: "C:\\Comics\\Phoenix.cbz",
  fileName: "Phoenix.cbz",
  format: "cbz",
  fileSize: 5 * 1024 * 1024,
  modifiedTime: 1700000000,
  contentHash: "h10",
  title: "Uncanny X-Men #137",
  series: "Uncanny X-Men",
  issueNumber: "137",
  year: 1980,
  writer: "Chris Claremont",
  penciller: "John Byrne",
  summary: "The fate of the Phoenix is decided on the Blue Area of the Moon.",
  pageCount: 34,
  currentPage: 5,
  readStatus: "reading",
  readingDirection: "ltr",
  isMissing: false,
  errorMessage: null,
  coverAccent: "#f0c43b",
  addedAt: 1700000000,
  lastReadAt: 1700000100,
};

describe("InstantPeekModal", () => {
  it("displays credits, synopsis, interior strip, and adds tags", () => {
    const onOpenAtPage = vi.fn();
    render(
      <InstantPeekModal
        comic={sampleComic}
        allCollections={[
          { id: 1, name: "Favorites", description: null, comicCount: 0, createdAt: 1 },
        ]}
        lang="en"
        onOpenAtPage={onOpenAtPage}
        onLibraryMutated={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText("Chris Claremont")).toBeTruthy();
    expect(screen.getByText("John Byrne")).toBeTruthy();
    expect(screen.getByText(/Blue Area of the Moon/)).toBeTruthy();

    // Add tag via input
    const input = screen.getByLabelText("Add tag…");
    fireEvent.change(input, { target: { value: "Classic" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByText("#Classic")).toBeTruthy();

    // Jump to an interior page tile
    fireEvent.click(screen.getByRole("button", { name: "Jump to page 1" }));
    expect(onOpenAtPage).toHaveBeenCalledWith(sampleComic, 0);
  });

  it("keeps sampled tiles static while scrubbing and opens the exact scrubbed page", () => {
    const onOpenAtPage = vi.fn();
    render(
      <InstantPeekModal
        comic={{ ...sampleComic, pageCount: 171, currentPage: 0 }}
        allCollections={[]}
        lang="en"
        onOpenAtPage={onOpenAtPage}
        onLibraryMutated={() => {}}
        onClose={() => {}}
      />,
    );

    const beforeCount = screen.getAllByRole("button", { name: /^Jump to page / }).length;
    const slider = screen.getByLabelText("Scrub interior pages");
    fireEvent.change(slider, { target: { value: "19" } });

    // Tile count must stay fixed (no injected intermediate tile shifting the strip)
    expect(screen.getAllByRole("button", { name: /^Jump to page / }).length).toBe(beforeCount);
    expect(screen.getByText("Page 20 / 171")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Open page 20" }));
    expect(onOpenAtPage).toHaveBeenCalledWith(
      expect.objectContaining({ id: sampleComic.id }),
      19,
    );
  });

  it("renders Collections before Tags with a + Create modal trigger instead of an inline input", () => {
    const onCreateCollection = vi.fn().mockResolvedValue({
      id: 9,
      name: "Cosmic",
      description: null,
      comicCount: 0,
      createdAt: 1,
    });
    render(
      <InstantPeekModal
        comic={sampleComic}
        allCollections={[
          { id: 1, name: "Favorites", description: null, comicCount: 0, createdAt: 1 },
        ]}
        onCreateCollection={onCreateCollection}
        lang="en"
        onOpenAtPage={() => {}}
        onLibraryMutated={() => {}}
        onClose={() => {}}
      />,
    );

    const colsHeading = screen.getByRole("heading", { name: "Collections" });
    const tagsHeading = screen.getByRole("heading", { name: "Tags" });
    expect(
      Boolean(colsHeading.compareDocumentPosition(tagsHeading) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
    expect(screen.queryByPlaceholderText("New collection…")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /\+ Create/i }));
    fireEvent.change(screen.getByLabelText("Collection Name"), {
      target: { value: "Cosmic" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create & Add" }));
    expect(onCreateCollection).toHaveBeenCalledWith("Cosmic");
  });

  it("lets the user set any scrubbed page as the cover and reset back to default", () => {
    const onLibraryMutated = vi.fn();
    render(
      <InstantPeekModal
        comic={{ ...sampleComic, pageCount: 20, currentPage: 0, coverPageIndex: null }}
        allCollections={[]}
        lang="en"
        onOpenAtPage={() => {}}
        onLibraryMutated={onLibraryMutated}
        onClose={() => {}}
      />,
    );

    // Page 1 is already the default cover
    expect(screen.getByRole("button", { name: "Cover" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "Reset cover" })).toBeNull();

    // Scrub to page 12 (index 11) and set it as cover
    fireEvent.change(screen.getByLabelText("Scrub interior pages"), {
      target: { value: "11" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Set as cover (page 12)" }));

    expect(screen.getByText("Cover updated to page 12.")).toBeTruthy();
    expect(onLibraryMutated).toHaveBeenCalledTimes(1);
    const coverImg = document.querySelector("img.peek-cover") as HTMLImageElement;
    expect(coverImg.src).toContain("p=11");

    // Reset back to default cover
    fireEvent.click(screen.getByRole("button", { name: "Reset cover" }));
    expect(screen.getByText("Cover reset to default.")).toBeTruthy();
    expect(onLibraryMutated).toHaveBeenCalledTimes(2);
    expect(coverImg.src).not.toContain("p=11");

    // Right-click an interior page tile to open the in-app cover context menu
    const strip = document.querySelector(".peek-strip") as HTMLDivElement;
    Object.defineProperty(strip, "scrollWidth", { value: 1200, configurable: true });
    Object.defineProperty(strip, "clientWidth", { value: 400, configurable: true });
    strip.scrollLeft = 42;
    const tiles = screen.getAllByRole("button", { name: /^Jump to page / });
    const targetTile = tiles[tiles.length - 1];
    fireEvent.contextMenu(targetTile, { clientX: 200, clientY: 200 });
    expect(strip.scrollLeft).toBe(42);
    const setItem = screen.getByRole("menuitem", { name: /Set as cover \(p\. 20\)/i });
    fireEvent.click(setItem);
    expect(screen.getByText("Cover updated to page 20.")).toBeTruthy();
    expect(onLibraryMutated).toHaveBeenCalledTimes(3);
    expect(coverImg.src).toContain("p=19");
  });
});
