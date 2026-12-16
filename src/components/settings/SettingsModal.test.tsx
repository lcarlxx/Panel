import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsModal } from "./SettingsModal";
import { DEFAULT_SETTINGS } from "../../types/panel";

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
});
