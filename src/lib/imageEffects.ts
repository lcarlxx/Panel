import type { AppSettings, ImageAdjustments, PaperStockMode } from "../types/panel";

/**
 * Combines the active paper-stock look (raw, newsprint, glossy) and user image
 * adjustments into a single hardware-composited CSS filter string.
 * Returns `"none"` when untouched so raw digital rendering has zero extra cost.
 */
export function buildImageFilterCss(
  paperStock: PaperStockMode,
  adjustments: ImageAdjustments,
): string {
  const filters: string[] = [];

  let brightnessFactor = adjustments.brightness / 100;
  let contrastFactor = adjustments.contrast / 100;

  if (paperStock === "newsprint") {
    brightnessFactor *= 0.97;
    contrastFactor *= 0.94;
    filters.push("sepia(0.18)");
    filters.push("saturate(0.84)");
  } else if (paperStock === "glossy") {
    brightnessFactor *= 1.02;
    contrastFactor *= 1.09;
    filters.push("saturate(1.1)");
  }

  if (Math.abs(brightnessFactor - 1) > 0.005) {
    filters.push(`brightness(${brightnessFactor.toFixed(2)})`);
  }
  if (Math.abs(contrastFactor - 1) > 0.005) {
    filters.push(`contrast(${contrastFactor.toFixed(2)})`);
  }
  if (adjustments.grayscale) {
    filters.push("grayscale(1)");
  }
  if (adjustments.invert) {
    filters.push("invert(1)");
  }

  return filters.length > 0 ? filters.join(" ") : "none";
}

/**
 * Resolves the effective dynamic spot accent color for a comic.
 * High-contrast accessibility mode always overrides dynamic cover spot colors.
 */
export function resolveEffectiveSpotColor(
  coverAccent: string | null,
  settings: Pick<AppSettings, "theme" | "spotColorSampling">,
): string | undefined {
  if (settings.theme === "high-contrast") return undefined;
  if (!settings.spotColorSampling) return undefined;
  return coverAccent || undefined;
}
