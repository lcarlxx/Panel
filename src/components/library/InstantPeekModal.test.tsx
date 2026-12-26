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
});
