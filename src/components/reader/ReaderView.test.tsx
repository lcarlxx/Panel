import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReaderView } from "./ReaderView";
import { DEFAULT_SETTINGS, type ComicRecord } from "../../types/panel";

const sampleComic: ComicRecord = {
  id: 7,
  folderId: 1,
  path: "C:\\Comics\\Watchmen #1.cbz",
  fileName: "Watchmen #1.cbz",
  format: "cbz",
  fileSize: 4096,
  modifiedTime: 1700000000,
  contentHash: "hash7",
  title: "Watchmen #1",
  series: "Watchmen",
  issueNumber: "1",
  year: 1986,
  writer: null,
  penciller: null,
  summary: null,
  pageCount: 10,
  currentPage: 2,
  readStatus: "reading",
  readingDirection: "ltr",
  isMissing: false,
  errorMessage: null,
  coverAccent: "#f0c43b",
  addedAt: 1700000000,
  lastReadAt: 1700000100,
};

describe("ReaderView", () => {
  it("opens at saved page, supports keyboard navigation, bookmarks, and shortcuts modal", () => {
    const onExit = vi.fn();
    render(
      <ReaderView
        comic={sampleComic}
        settings={DEFAULT_SETTINGS}
        onExit={onExit}
        onProgressUpdated={() => {}}
        onNotify={() => {}}
      />,
    );

    expect(screen.getByText(/Page 3 \/ 10/)).toBeTruthy();

    // ArrowRight advances page
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText(/Page 4 \/ 10/)).toBeTruthy();

    // B toggles bookmark
    fireEvent.keyDown(window, { key: "b" });
    expect(screen.getByText(/Bookmarks \(1\)/)).toBeTruthy();

    // ? opens keyboard shortcuts overlay, Esc closes it first without exiting reader
    fireEvent.keyDown(window, { key: "?" });
    expect(screen.getByText("Keyboard & Gesture Shortcuts")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onExit).not.toHaveBeenCalled();

    // Second Esc exits reader
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});
