import { describe, expect, it } from "vitest";
import {
  buildImageFilterCss,
  buildScanCleanupMatrix,
  resolveEffectiveSpotColor,
  seriesCleanupKey,
} from "./imageEffects";
import { DEFAULT_IMAGE_ADJUSTMENTS } from "../types/panel";

describe("imageEffects", () => {
  it("returns none for untouched raw digital view", () => {
    expect(buildImageFilterCss("raw", DEFAULT_IMAGE_ADJUSTMENTS)).toBe("none");
  });

  it("builds scan cleanup color matrices and returns null at off/zero", () => {
    expect(buildScanCleanupMatrix({ preset: "off", intensity: 0.8 })).toBeNull();
    expect(buildScanCleanupMatrix({ preset: "yellowed", intensity: 0 })).toBeNull();

    const yellowed = buildScanCleanupMatrix({ preset: "yellowed", intensity: 1 });
    expect(yellowed).toBeTruthy();
    const yVals = yellowed!.split(" ").map(Number);
    expect(yVals).toHaveLength(20);
    // Blue channel gain boosted relative to red to counteract yellowed paper
    expect(yVals[12]).toBeGreaterThan(yVals[0]);

    const faded = buildScanCleanupMatrix({ preset: "faded", intensity: 1 });
    expect(faded).toBeTruthy();
    const fVals = faded!.split(" ").map(Number);
    // Slope > 1 and negative black offset deepen faded blacks
    expect(fVals[0]).toBeGreaterThan(1.2);
    expect(fVals[4]).toBeLessThan(0);

    const balanced = buildScanCleanupMatrix({ preset: "balanced", intensity: 0.6 });
    expect(balanced).toBeTruthy();

    const composed = buildImageFilterCss("newsprint", DEFAULT_IMAGE_ADJUSTMENTS, "panel-cleanup");
    expect(composed).toContain("url(#panel-cleanup)");
    expect(composed).toContain("sepia");

    expect(seriesCleanupKey({ id: 7, series: "  Saga  " })).toBe("saga");
    expect(seriesCleanupKey({ id: 7, series: null })).toBe("comic:7");
  });

  it("builds warm matte newsprint and crisp glossy paper-stock filters", () => {
    const newsprint = buildImageFilterCss("newsprint", DEFAULT_IMAGE_ADJUSTMENTS);
    expect(newsprint).toContain("sepia");
    expect(newsprint).toContain("saturate");

    const glossy = buildImageFilterCss("glossy", DEFAULT_IMAGE_ADJUSTMENTS);
    expect(glossy).toContain("contrast(1.09)");
    expect(glossy).toContain("saturate(1.1)");
  });

  it("combines brightness, contrast, grayscale, and invert adjustments", () => {
    const css = buildImageFilterCss("raw", {
      brightness: 120,
      contrast: 90,
      grayscale: true,
      invert: true,
    });
    expect(css).toContain("brightness(1.20)");
    expect(css).toContain("contrast(0.90)");
    expect(css).toContain("grayscale(1)");
    expect(css).toContain("invert(1)");
  });

  it("overrides cover spot color in high-contrast theme or when disabled", () => {
    expect(
      resolveEffectiveSpotColor("#e85d4a", { theme: "comic", spotColorSampling: true }),
    ).toBe("#e85d4a");
    expect(
      resolveEffectiveSpotColor("#e85d4a", { theme: "high-contrast", spotColorSampling: true }),
    ).toBeUndefined();
    expect(
      resolveEffectiveSpotColor("#e85d4a", { theme: "comic", spotColorSampling: false }),
    ).toBeUndefined();
  });
});
