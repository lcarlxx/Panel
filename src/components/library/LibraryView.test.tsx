import { fireEvent, render, screen } from "@testing-library/react";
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
});
