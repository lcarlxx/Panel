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

  it("refreshes library synopses using the ComicVine API key", async () => {
    const sampleComic = {
      id: 1,
      title: "X-Factor #02",
      isMissing: false,
    } as ComicRecord;

    const isTauriSpy = vi.spyOn(tauri, "isTauriRuntime").mockReturnValue(true);
    const statsSpy = vi.spyOn(tauri, "getReadingStats").mockRejectedValue(new Error("unused"));
    const saveSpy = vi.spyOn(tauri, "saveSettings").mockResolvedValue();
    const listSpy = vi.spyOn(tauri, "listComics").mockResolvedValue([sampleComic]);
    const fetchSpy = vi.spyOn(tauri, "fetchOnlineMetadata").mockResolvedValue(sampleComic);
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

      const refreshBtn = screen.getByRole("button", { name: "Refresh All" }) as HTMLButtonElement;
      expect(refreshBtn.disabled).toBe(false);
      fireEvent.click(refreshBtn);

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledWith(1);
      });
      await waitFor(() => {
        expect(screen.getByText("Refreshed 1 of 1 item(s).")).toBeTruthy();
      });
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
