import type {
  AppSettings,
  ComicRecord,
  ImageAdjustments,
  PaperStockMode,
  ScanCleanupConfig,
} from "../types/panel";

/**
 * Computes the stable lowercase key used to persist scan cleanup presets per series.
 * Falls back to `comic:<id>` for standalone files without a series name.
 */
export function seriesCleanupKey(comic: Pick<ComicRecord, "id" | "series">): string {
  const trimmed = comic.series?.trim().toLowerCase();
  return trimmed && trimmed.length > 0 ? trimmed : `comic:${comic.id}`;
}

/**
 * Returns a GPU-friendly 4x5 SVG `<feColorMatrix>` value string for scan cleanup,
 * or `null` when cleanup is off / zero intensity (exact identity, zero overhead).
 *
 * - `yellowed`: trims warm red/green cast, boosts blue gain, and gently lifts paper white.
 * - `faded`: stretches shadow floor downward so washed-out grays return to crisp ink black.
 * - `balanced`: applies both de-yellowing and black-point restoration in a single matrix pass.
 */
export function buildScanCleanupMatrix(cleanup?: ScanCleanupConfig | null): string | null {
  if (!cleanup || cleanup.preset === "off") return null;
  const t = Math.max(0, Math.min(1, Number.isFinite(cleanup.intensity) ? cleanup.intensity : 0));
  if (t <= 0.001) return null;

  let rGain = 1;
  let gGain = 1;
  let bGain = 1;
  let rOff = 0;
  let gOff = 0;
  let bOff = 0;

  if (cleanup.preset === "yellowed") {
    rGain = 1 - 0.05 * t;
    gGain = 1 + 0.02 * t;
    bGain = 1 + 0.22 * t;
    rOff = 0.01 * t;
    gOff = 0.02 * t;
    bOff = 0.05 * t;
  } else if (cleanup.preset === "faded") {
    const slope = 1 + 0.32 * t;
    const offset = -0.14 * t;
    rGain = slope;
    gGain = slope;
    bGain = slope;
    rOff = offset;
    gOff = offset;
    bOff = offset;
  } else if (cleanup.preset === "balanced") {
    const slope = 1 + 0.22 * t;
    const offset = -0.09 * t;
    rGain = slope * (1 - 0.04 * t);
    gGain = slope * (1 + 0.01 * t);
    bGain = slope * (1 + 0.16 * t);
    rOff = offset + 0.005 * t;
    gOff = offset + 0.012 * t;
    bOff = offset + 0.035 * t;
  }

  return [
    rGain.toFixed(3), "0", "0", "0", rOff.toFixed(3),
    "0", gGain.toFixed(3), "0", "0", gOff.toFixed(3),
    "0", "0", bGain.toFixed(3), "0", bOff.toFixed(3),
    "0", "0", "0", "1", "0",
  ].join(" ");
}

/**
 * Combines optional SVG scan cleanup, the active paper-stock look (raw, newsprint, glossy),
 * and user image adjustments into a single hardware-composited CSS filter string.
 * Returns `"none"` when untouched so raw digital rendering has zero extra cost.
 */
export function buildImageFilterCss(
  paperStock: PaperStockMode,
  adjustments: ImageAdjustments,
  cleanupFilterId?: string | null,
): string {
  const filters: string[] = [];

  if (cleanupFilterId) {
    filters.push(`url(#${cleanupFilterId})`);
  }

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
