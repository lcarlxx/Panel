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
});
