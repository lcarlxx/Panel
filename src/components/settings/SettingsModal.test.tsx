import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsModal } from "./SettingsModal";
import { DEFAULT_SETTINGS, type ComicRecord } from "../../types/panel";
import * as tauri from "../../lib/tauri";

describe("SettingsModal", () => {
  it("switches theme and text scale cleanly", () => {
    const onChangeSettings = vi.fn();
    render(
      <SettingsModal
        settings={DEFAULT_SETTINGS}
        folders={[{ id: 1, path: "C:\\Comics", addedAt: 1, lastScannedAt: null }]}
        onChangeSettings={onChangeSettings}
        onAddFolder={() => {}}
        onRemoveFolder={() => {}}
        onNotify={() => {}}
        onClose={() => {}}
      />,
    );

    const themeSelect = screen.getByLabelText("Theme");
    fireEvent.change(themeSelect, { target: { value: "high-contrast" } });
    expect(onChangeSettings).toHaveBeenCalledWith(
      expect.objectContaining({ theme: "high-contrast" }),
    );

    const textScaleSelect = screen.getByLabelText("UI Text Size");
    fireEvent.change(textScaleSelect, { target: { value: "1.2" } });
    expect(onChangeSettings).toHaveBeenCalledWith(
      expect.objectContaining({ textScale: 1.2 }),
    );
  });

  it("toggles the GetComics button setting on and off", () => {
    const onChangeSettings = vi.fn();
    const { rerender } = render(
      <SettingsModal
        settings={DEFAULT_SETTINGS}
        folders={[]}
        onChangeSettings={onChangeSettings}
        onAddFolder={() => {}}
        onRemoveFolder={() => {}}
        onNotify={() => {}}
        onClose={() => {}}
      />,
    );

    const toggle = screen.getByLabelText("Show GetComics button in library header") as HTMLInputElement;
    expect(toggle.checked).toBe(false);

    fireEvent.click(toggle);
    expect(onChangeSettings).toHaveBeenCalledWith(
      expect.objectContaining({ showGetComicsButton: true }),
    );

    rerender(
      <SettingsModal
        settings={{ ...DEFAULT_SETTINGS, showGetComicsButton: true }}
        folders={[]}
        onChangeSettings={onChangeSettings}
        onAddFolder={() => {}}
        onRemoveFolder={() => {}}
        onNotify={() => {}}
        onClose={() => {}}
      />,
    );

    const toggleOn = screen.getByLabelText("Show GetComics button in library header") as HTMLInputElement;
    expect(toggleOn.checked).toBe(true);

    fireEvent.click(toggleOn);
    expect(onChangeSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ showGetComicsButton: false }),
    );
  });

  it("toggles Reading Arcs visibility in the library on and off (default off)", () => {
    const onChangeSettings = vi.fn();
    const { rerender } = render(
      <SettingsModal
        settings={DEFAULT_SETTINGS}
        folders={[]}
        onChangeSettings={onChangeSettings}
        onAddFolder={() => {}}
        onRemoveFolder={() => {}}
        onNotify={() => {}}
        onClose={() => {}}
      />,
    );

    const toggle = screen.getByLabelText("Show Reading Arcs in library") as HTMLInputElement;
    expect(toggle.checked).toBe(false);

    fireEvent.click(toggle);
    expect(onChangeSettings).toHaveBeenCalledWith(
      expect.objectContaining({ showReadingArcs: true }),
    );

    rerender(
      <SettingsModal
        settings={{ ...DEFAULT_SETTINGS, showReadingArcs: true }}
        folders={[]}
        onChangeSettings={onChangeSettings}
        onAddFolder={() => {}}
        onRemoveFolder={() => {}}
        onNotify={() => {}}
        onClose={() => {}}
      />,
    );

    const toggleOn = screen.getByLabelText("Show Reading Arcs in library") as HTMLInputElement;
    expect(toggleOn.checked).toBe(true);

    fireEvent.click(toggleOn);
    expect(onChangeSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ showReadingArcs: false }),
    );
  });

  it("toggles Collections bar visibility in the library on and off (default on)", () => {
    const onChangeSettings = vi.fn();
    const { rerender } = render(
      <SettingsModal
        settings={DEFAULT_SETTINGS}
        folders={[]}
        onChangeSettings={onChangeSettings}
        onAddFolder={() => {}}
        onRemoveFolder={() => {}}
        onNotify={() => {}}
        onClose={() => {}}
      />,
    );

    const toggle = screen.getByLabelText("Show Collections bar in library") as HTMLInputElement;
    expect(toggle.checked).toBe(true);

    fireEvent.click(toggle);
    expect(onChangeSettings).toHaveBeenCalledWith(
      expect.objectContaining({ showCollectionsBar: false }),
    );

    rerender(
      <SettingsModal
        settings={{ ...DEFAULT_SETTINGS, showCollectionsBar: false }}
        folders={[]}
        onChangeSettings={onChangeSettings}
        onAddFolder={() => {}}
        onRemoveFolder={() => {}}
        onNotify={() => {}}
        onClose={() => {}}
      />,
    );

    const toggleOff = screen.getByLabelText("Show Collections bar in library") as HTMLInputElement;
    expect(toggleOff.checked).toBe(false);

    fireEvent.click(toggleOff);
    expect(onChangeSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ showCollectionsBar: true }),
    );
  });

  it("refreshes library synopses using the ComicVine API key (Missing Only catches missing writers & stubs)", async () => {
    const missingSummaryComic = {
      id: 1,
      title: "X-Factor #02",
      format: "cbr",
      summary: null,
      writer: null,
      isMissing: false,
    } as ComicRecord;
    const poisonedStubComic = {
      id: 3,
      title: "Invincible #077",
      format: "cbr",
      summary: "French translation of Invincible .",
      writer: null,
      isMissing: false,
    } as ComicRecord;
    const completeComic = {
      id: 2,
      title: "Saga #1",
      format: "cbz",
      summary: "A complete synopsis describing the opening issue of Saga.",
      writer: "Brian K. Vaughan",
      isMissing: false,
    } as ComicRecord;

    const isTauriSpy = vi.spyOn(tauri, "isTauriRuntime").mockReturnValue(true);
    const statsSpy = vi.spyOn(tauri, "getReadingStats").mockRejectedValue(new Error("unused"));
    const saveSpy = vi.spyOn(tauri, "saveSettings").mockResolvedValue();
    const listSpy = vi
      .spyOn(tauri, "listComics")
      .mockResolvedValue([missingSummaryComic, poisonedStubComic, completeComic]);
    const fetchSpy = vi
      .spyOn(tauri, "fetchOnlineMetadata")
      .mockResolvedValueOnce({
        ...missingSummaryComic,
        summary: "A real full synopsis returned by ComicVine.",
        writer: "Peter David",
      })
      .mockResolvedValueOnce({
        ...poisonedStubComic,
        summary: "Short stub only",
        writer: null,
      });
    const onLibraryMutated = vi.fn();

    try {
      const { rerender } = render(
        <SettingsModal
          settings={{ ...DEFAULT_SETTINGS, comicvineApiKey: "" }}
          folders={[]}
          onChangeSettings={() => {}}
          onAddFolder={() => {}}
          onRemoveFolder={() => {}}
          onLibraryMutated={onLibraryMutated}
          onNotify={() => {}}
          onClose={() => {}}
        />,
      );

      const refreshBtnDisabled = screen.getByRole("button", { name: "Refresh All" }) as HTMLButtonElement;
      expect(refreshBtnDisabled.disabled).toBe(true);

      rerender(
        <SettingsModal
          settings={{ ...DEFAULT_SETTINGS, comicvineApiKey: "test-key" }}
          folders={[]}
          onChangeSettings={() => {}}
          onAddFolder={() => {}}
          onRemoveFolder={() => {}}
          onLibraryMutated={onLibraryMutated}
          onNotify={() => {}}
          onClose={() => {}}
        />,
      );

      const missingOnlyBtn = screen.getByRole("button", { name: "Missing Only" }) as HTMLButtonElement;
      expect(missingOnlyBtn.disabled).toBe(false);
      fireEvent.click(missingOnlyBtn);

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledWith(1);
      });
      await waitFor(
        () => {
          expect(
            screen.getByText(
              "Refreshed 2 of 2 item(s) · 1 still missing synopsis/writer · 1 already complete.",
            ),
          ).toBeTruthy();
        },
        { timeout: 3000 },
      );
      expect(fetchSpy).toHaveBeenCalledWith(3);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(saveSpy).toHaveBeenCalledWith(
        expect.objectContaining({ comicvineApiKey: "test-key" }),
      );
      expect(listSpy).toHaveBeenCalledWith({ filterStatus: "all", sortDir: "asc" });
      expect(onLibraryMutated).toHaveBeenCalledTimes(1);
    } finally {
      isTauriSpy.mockRestore();
      statsSpy.mockRestore();
      saveSpy.mockRestore();
      listSpy.mockRestore();
      fetchSpy.mockRestore();
    }
  });
});
