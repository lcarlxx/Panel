import { describe, expect, it } from "vitest";
import { buildImageFilterCss, resolveEffectiveSpotColor } from "./imageEffects";
import { DEFAULT_IMAGE_ADJUSTMENTS } from "../types/panel";

describe("imageEffects", () => {
  it("returns none for untouched raw digital view", () => {
    expect(buildImageFilterCss("raw", DEFAULT_IMAGE_ADJUSTMENTS)).toBe("none");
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
