import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LibraryView } from "./LibraryView";
import type { ComicRecord } from "../../types/panel";

const sampleComic: ComicRecord = {
  id: 42,
  folderId: 1,
  path: "C:\\Comics\\Saga #1 (2012).cbz",
  fileName: "Saga #1 (2012).cbz",
  format: "cbz",
  fileSize: 2048,
  modifiedTime: 1700000000,
  contentHash: "hash1",
  title: "Saga #1",
  series: "Saga",
  issueNumber: "1",
  year: 2012,
  writer: "Brian K. Vaughan",
  penciller: "Fiona Staples",
  summary: "Two soldiers from opposite sides fall in love.",
  pageCount: 44,
  currentPage: 10,
  readStatus: "reading",
  readingDirection: "ltr",
  isMissing: false,
  errorMessage: null,
  coverAccent: null,
  addedAt: 1700000000,
  lastReadAt: 1700000100,
};

const baseProps = {
  tags: [{ id: 1, name: "SciFi", comicCount: 1 }],
  collections: [{ id: 1, name: "Favorites", description: null, comicCount: 1, createdAt: 1 }],
  lang: "en",
  isScanning: false,
  search: "",
  filterStatus: "all" as const,
  sortBy: "name" as const,
  sortDir: "asc" as const,
  viewMode: "grid" as const,
  selectedFolderId: null,
  selectedTagId: null,
  selectedCollectionId: null,
  duplicateCount: 0,
  thumbVersions: {},
  onSearchChange: () => {},
  onFilterChange: () => {},
  onSortByChange: () => {},
  onToggleSortDir: () => {},
  onViewModeChange: () => {},
  onSelectFolder: () => {},
  onSelectTag: () => {},
  onSelectCollection: () => {},
  onCreateCollection: () => {},
  onDeleteCollection: () => {},
  onAddFolder: () => {},
  onRescan: () => {},
  onOpenDuplicates: () => {},
  onOpenSettings: () => {},
  onOpenComic: () => {},
  onPeekComic: () => {},
};

describe("LibraryView", () => {
  it("shows empty state CTA when no folders exist", () => {
    const onAddFolder = vi.fn();
    render(
      <LibraryView
        {...baseProps}
        comics={[]}
        folders={[]}
        onAddFolder={onAddFolder}
      />,
    );
    expect(screen.getByText("Your longbox is empty")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /\+ Add Folder/i })[0]);
    expect(onAddFolder).toHaveBeenCalledTimes(1);
  });

  it("renders comic cards, opens on click, and triggers Instant Peek on right-click", () => {
    const onOpenComic = vi.fn();
    const onPeekComic = vi.fn();
    render(
      <LibraryView
        {...baseProps}
        comics={[sampleComic]}
        folders={[{ id: 1, path: "C:\\Comics", addedAt: 1, lastScannedAt: 2 }]}
        onOpenComic={onOpenComic}
        onPeekComic={onPeekComic}
      />,
    );
    const card = screen.getByRole("button", { name: "Open Saga #1" });
    expect(screen.getByText("#1 · 2012 · 11/44")).toBeTruthy();
    fireEvent.click(card);
    expect(onOpenComic).toHaveBeenCalledWith(sampleComic);

    fireEvent.contextMenu(card);
    expect(onPeekComic).toHaveBeenCalledWith(sampleComic);
  });

  it("hides format badge on EPUB/TXT fallback posters when showFormatBadge is false", () => {
    const epubComic: ComicRecord = {
      ...sampleComic,
      id: 43,
      format: "epub",
      fileName: "Book.epub",
      title: "Sample Book",
    };
    const txtComic: ComicRecord = {
      ...sampleComic,
      id: 44,
      format: "txt",
      fileName: "Notes.txt",
      title: "Sample Notes",
    };
    const { rerender } = render(
      <LibraryView
        {...baseProps}
        comics={[epubComic, txtComic]}
        folders={[{ id: 1, path: "C:\\Comics", addedAt: 1, lastScannedAt: 2 }]}
        showFormatBadge={false}
      />,
    );
    expect(screen.queryByText("EPUB")).toBeNull();
    expect(screen.queryByText("TXT")).toBeNull();

    // When image fails on EPUB (falls back to text poster), badge must stay hidden
    const epubImg = document.querySelector(".cover-img") as HTMLImageElement | null;
    if (epubImg) fireEvent.error(epubImg);
    expect(screen.queryByText("EPUB")).toBeNull();

    // When enabled, badge appears once per card (not duplicated on fallback poster)
    rerender(
      <LibraryView
        {...baseProps}
        comics={[epubComic, txtComic]}
        folders={[{ id: 1, path: "C:\\Comics", addedAt: 1, lastScannedAt: 2 }]}
        showFormatBadge={true}
      />,
    );
    expect(screen.getAllByText("EPUB")).toHaveLength(1);
    expect(screen.getAllByText("TXT")).toHaveLength(1);
  });

  it("shows or hides the GetComics button based on showGetComicsButton", () => {
    const { rerender } = render(
      <LibraryView
        {...baseProps}
        comics={[sampleComic]}
        folders={[{ id: 1, path: "C:\\Comics", addedAt: 1, lastScannedAt: 2 }]}
      />,
    );
    expect(screen.queryByRole("button", { name: /GetComics/i })).toBeNull();

    rerender(
      <LibraryView
        {...baseProps}
        comics={[sampleComic]}
        folders={[{ id: 1, path: "C:\\Comics", addedAt: 1, lastScannedAt: 2 }]}
        showGetComicsButton={true}
      />,
    );
    expect(screen.getByRole("button", { name: /GetComics/i })).toBeTruthy();
  });

  it("shows or hides the Collections bar based on showCollectionsBar while preserving Tags", () => {
    const { rerender } = render(
      <LibraryView
        {...baseProps}
        comics={[sampleComic]}
        folders={[{ id: 1, path: "C:\\Comics", addedAt: 1, lastScannedAt: 2 }]}
        tags={[{ id: 1, name: "SciFi", comicCount: 1 }]}
        showCollectionsBar={true}
      />,
    );
    expect(screen.getByText(/Collections:/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /#SciFi/i })).toBeTruthy();

    rerender(
      <LibraryView
        {...baseProps}
        comics={[sampleComic]}
        folders={[{ id: 1, path: "C:\\Comics", addedAt: 1, lastScannedAt: 2 }]}
        tags={[{ id: 1, name: "SciFi", comicCount: 1 }]}
        showCollectionsBar={false}
      />,
    );
    expect(screen.queryByText(/Collections:/i)).toBeNull();
    expect(screen.getByRole("button", { name: /#SciFi/i })).toBeTruthy();
  });

  it("confirms collection deletion in-app without window.confirm", () => {
    const onDeleteCollection = vi.fn();
    render(
      <LibraryView
        {...baseProps}
        comics={[sampleComic]}
        folders={[{ id: 1, path: "C:\\Comics", addedAt: 1, lastScannedAt: 2 }]}
        onDeleteCollection={onDeleteCollection}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete collection Favorites" }));
    expect(screen.getByRole("dialog", { name: "Delete collection Favorites" })).toBeTruthy();
    expect(onDeleteCollection).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDeleteCollection).toHaveBeenCalledWith(1);
    expect(screen.queryByRole("dialog", { name: "Delete collection Favorites" })).toBeNull();
  });

  it("opens New Collection modal from + Create, names it, and adds selected documents", () => {
    const onCreateCollection = vi.fn();
    render(
      <LibraryView
        {...baseProps}
        comics={[sampleComic]}
        folders={[{ id: 1, path: "C:\\Comics", addedAt: 1, lastScannedAt: 2 }]}
        onCreateCollection={onCreateCollection}
      />,
    );

    // Inline text box should no longer be in the toolbar
    expect(screen.queryByPlaceholderText("New collection…")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /\+ Create/i }));
    const dialog = screen.getByRole("dialog", { name: "New Collection" });
    expect(dialog).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText("Collection Name"), {
      target: { value: "Sci-Fi Classics" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Saga #1/i }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create Collection (1)" }));

    expect(onCreateCollection).toHaveBeenCalledWith("Sci-Fi Classics", [42]);
    expect(screen.queryByRole("dialog", { name: "New Collection" })).toBeNull();
  });
});
