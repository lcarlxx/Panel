import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DisplayEffectsPopover } from "./DisplayEffectsPopover";
import { DEFAULT_IMAGE_ADJUSTMENTS } from "../../types/panel";

describe("DisplayEffectsPopover", () => {
  it("switches paper stock and image adjustment toggles cleanly", () => {
    const onPaper = vi.fn();
    const onAdj = vi.fn();
    render(
      <DisplayEffectsPopover
        lang="en"
        paperStock="raw"
        adjustments={DEFAULT_IMAGE_ADJUSTMENTS}
        onChangePaperStock={onPaper}
        onChangeAdjustments={onAdj}
        onClose={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Newsprint" }));
    expect(onPaper).toHaveBeenCalledWith("newsprint");

    fireEvent.click(screen.getByRole("button", { name: "Grayscale" }));
    expect(onAdj).toHaveBeenCalledWith(
      expect.objectContaining({ grayscale: true }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Invert Colors" }));
    expect(onAdj).toHaveBeenCalledWith(
      expect.objectContaining({ invert: true }),
    );
  });

  it("exposes scan cleanup presets, intensity, and before/after toggle", () => {
    const onCleanup = vi.fn();
    const onToggleOrig = vi.fn();
    render(
      <DisplayEffectsPopover
        lang="en"
        paperStock="raw"
        adjustments={DEFAULT_IMAGE_ADJUSTMENTS}
        scanCleanup={{ preset: "yellowed", intensity: 0.7 }}
        showCleanupOriginal={false}
        onChangePaperStock={() => {}}
        onChangeAdjustments={() => {}}
        onChangeScanCleanup={onCleanup}
        onToggleCleanupOriginal={onToggleOrig}
        onClose={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Deep Blacks" }));
    expect(onCleanup).toHaveBeenCalledWith({ preset: "faded", intensity: 0.7 });

    fireEvent.change(screen.getByLabelText(/Intensity/i), { target: { value: "85" } });
    expect(onCleanup).toHaveBeenCalledWith({ preset: "yellowed", intensity: 0.85 });

    fireEvent.click(screen.getByRole("button", { name: "Before" }));
    expect(onToggleOrig).toHaveBeenCalledTimes(1);
  });
});
