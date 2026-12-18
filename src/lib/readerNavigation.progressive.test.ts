import { describe, expect, it } from "vitest";
import { computeProgressivePreviewWidth } from "./readerNavigation";

describe("computeProgressivePreviewWidth", () => {
  it("skips previews for small targets where the full render is already cheap", () => {
    expect(computeProgressivePreviewWidth(400)).toBeNull();
    expect(computeProgressivePreviewWidth(800)).toBeNull();
    expect(computeProgressivePreviewWidth(1000)).toBeNull();
  });

  it("serves a low-resolution preview for the expensive zoomed path", () => {
    expect(computeProgressivePreviewWidth(1200)).toBe(800);
    expect(computeProgressivePreviewWidth(2400)).toBe(800);
    expect(computeProgressivePreviewWidth(6400)).toBe(800);
  });

  it("never proposes a preview that is not cheaper than the real render", () => {
    for (const width of [1200, 1600, 2400, 3200, 6400]) {
      const preview = computeProgressivePreviewWidth(width);
      expect(preview).not.toBeNull();
      expect(preview as number).toBeLessThan(width);
    }
  });

  it("handles non-finite input defensively", () => {
    expect(computeProgressivePreviewWidth(Number.NaN)).toBeNull();
    expect(computeProgressivePreviewWidth(Number.POSITIVE_INFINITY)).toBeNull();
  });
});
