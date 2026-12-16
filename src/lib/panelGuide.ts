import type { PanelRectInput, ReadingDirection } from "../types/panel";

export interface PanelTransform {
  scale: number;
  translateXPercent: number;
  translateYPercent: number;
}

/**
 * Generates an evenly spaced grid of panels in reading order (LTR or RTL manga).
 */
export function buildGridPanelPreset(
  cols: number,
  rows: number,
  direction: ReadingDirection,
): PanelRectInput[] {
  const pad = 0.015;
  const cellW = (1 - pad * (cols + 1)) / cols;
  const cellH = (1 - pad * (rows + 1)) / rows;
  const out: PanelRectInput[] = [];

  for (let r = 0; r < rows; r++) {
    for (let cStep = 0; cStep < cols; cStep++) {
      const c = direction === "rtl" ? cols - 1 - cStep : cStep;
      out.push({
        x: Number((pad + c * (cellW + pad)).toFixed(4)),
        y: Number((pad + r * (cellH + pad)).toFixed(4)),
        w: Number(cellW.toFixed(4)),
        h: Number(cellH.toFixed(4)),
        source: "preset",
      });
    }
  }
  return out;
}

/**
 * Computes CSS transform (scale + center-relative percentage translation) to frame
 * a normalized `[0..1]` panel rectangle cleanly in the reader viewport.
 */
export function computeGuidedPanelTransform(panel: PanelRectInput): PanelTransform {
  const safeW = Math.max(0.12, Math.min(1, panel.w));
  const safeH = Math.max(0.12, Math.min(1, panel.h));
  const scale = Number(Math.min(3.2, Math.max(1.05, 0.88 / Math.max(safeW, safeH))).toFixed(3));

  const centerX = panel.x + safeW / 2;
  const centerY = panel.y + safeH / 2;
  const translateXPercent = Number(((0.5 - centerX) * 100).toFixed(2));
  const translateYPercent = Number(((0.5 - centerY) * 100).toFixed(2));

  return { scale, translateXPercent, translateYPercent };
}
