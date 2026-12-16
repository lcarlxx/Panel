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

describe("LibraryView", () => {
  it("shows empty state CTA when no folders exist", () => {
    const onAddFolder = vi.fn();
    render(
      <LibraryView
        comics={[]}
        folders={[]}
        lang="en"
        isScanning={false}
        search=""
        filterStatus="all"
        sortBy="name"
        sortDir="asc"
        selectedFolderId={null}
        duplicateCount={0}
        thumbVersions={{}}
        onSearchChange={() => {}}
        onFilterChange={() => {}}
        onSortByChange={() => {}}
        onToggleSortDir={() => {}}
        onSelectFolder={() => {}}
        onAddFolder={onAddFolder}
        onRescan={() => {}}
        onOpenDuplicates={() => {}}
        onOpenSettings={() => {}}
        onOpenComic={() => {}}
      />,
    );
    expect(screen.getByText("Your longbox is empty")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: /\+ Add Folder/i })[0]);
    expect(onAddFolder).toHaveBeenCalledTimes(1);
  });

  it("renders comic cards and opens a comic on click", () => {
    const onOpenComic = vi.fn();
    render(
      <LibraryView
        comics={[sampleComic]}
        folders={[{ id: 1, path: "C:\\Comics", addedAt: 1, lastScannedAt: 2 }]}
        lang="en"
        isScanning={false}
        search=""
        filterStatus="all"
        sortBy="name"
        sortDir="asc"
        selectedFolderId={null}
        duplicateCount={0}
        thumbVersions={{}}
        onSearchChange={() => {}}
        onFilterChange={() => {}}
        onSortByChange={() => {}}
        onToggleSortDir={() => {}}
        onSelectFolder={() => {}}
        onAddFolder={() => {}}
        onRescan={() => {}}
        onOpenDuplicates={() => {}}
        onOpenSettings={() => {}}
        onOpenComic={onOpenComic}
      />,
    );
    const card = screen.getByRole("button", { name: "Open Saga #1" });
    expect(screen.getByText("#1 · 2012 · 11/44")).toBeTruthy();
    fireEvent.click(card);
    expect(onOpenComic).toHaveBeenCalledWith(sampleComic);
  });
});
