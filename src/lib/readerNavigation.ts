import type { ReaderLayout, ReadingDirection } from "../types/panel";

/**
 * Returns the ordered page indices to display for the current position.
 * In `double` mode, wide pages (`widePages.has(idx)`) and the cover (page 0)
 * display solo so double-page spreads are never split awkwardly.
 */
export function computeVisiblePages(
  currentPage: number,
  totalPages: number,
  layout: ReaderLayout,
  direction: ReadingDirection,
  widePages: ReadonlySet<number>,
): number[] {
  if (totalPages <= 0) return [];
  const clamped = Math.max(0, Math.min(totalPages - 1, currentPage));

  if (layout !== "double") {
    return [clamped];
  }

  // Show cover (index 0) solo, or any detected wide landscape spread solo
  if (clamped === 0 || widePages.has(clamped)) {
    return [clamped];
  }

  const nextIdx = clamped + 1;
  if (nextIdx >= totalPages || widePages.has(nextIdx)) {
    return [clamped];
  }

  // In RTL manga mode, the next reading page sits on the LEFT visually
  return direction === "rtl" ? [nextIdx, clamped] : [clamped, nextIdx];
}

export function stepPageIndex(
  currentPage: number,
  totalPages: number,
  delta: 1 | -1,
  layout: ReaderLayout,
  widePages: ReadonlySet<number>,
): number {
  if (totalPages <= 0) return 0;
  const clamped = Math.max(0, Math.min(totalPages - 1, currentPage));

  if (layout !== "double") {
    return Math.max(0, Math.min(totalPages - 1, clamped + delta));
  }

  if (delta === 1) {
    const visible = computeVisiblePages(clamped, totalPages, layout, "ltr", widePages);
    const step = visible.length;
    return Math.min(totalPages - 1, clamped + step);
  } else {
    if (clamped <= 1) return 0;
    // Step back 2 if the previous pair wouldn't include a wide page or cover
    const cand = clamped - 2;
    if (cand <= 0) return 0;
    if (widePages.has(clamped - 1) || widePages.has(cand)) {
      return clamped - 1;
    }
    return cand;
  }
}

export type TapZone = "left" | "center" | "right";

/**
 * Classifies horizontal tap position with generous 28% left/right thumb edge zones.
 */
export function classifyTapZone(clientX: number, containerWidth: number): TapZone {
  if (containerWidth <= 0) return "center";
  const ratio = clientX / containerWidth;
  if (ratio < 0.28) return "left";
  if (ratio > 0.72) return "right";
  return "center";
}

/**
 * Translates a physical horizontal direction ("left" or "right") into logical
 * reading step (+1 forward, -1 backward), accounting for LTR vs RTL manga.
 */
export function horizontalActionToStep(
  side: "left" | "right",
  direction: ReadingDirection,
): 1 | -1 {
  if (direction === "rtl") {
    return side === "left" ? 1 : -1;
  }
  return side === "right" ? 1 : -1;
}

/**
 * Evaluates a horizontal touch/pointer swipe using both distance and inertial velocity.
 * Returns -1 (swiped right -> prev in LTR) or +1 (swiped left -> next in LTR) or 0 (cancel).
 */
export function evaluateSwipeGesture(
  deltaX: number,
  elapsedMs: number,
  sensitivity: number,
  direction: ReadingDirection,
): -1 | 0 | 1 {
  const safeSens = Math.max(0.5, Math.min(2.0, sensitivity || 1.0));
  const distThreshold = 58 / safeSens;
  const velThreshold = 0.35 / safeSens; // px/ms
  const velocity = elapsedMs > 0 ? Math.abs(deltaX) / elapsedMs : 0;

  if (Math.abs(deltaX) < distThreshold && velocity < velThreshold) {
    return 0;
  }
  if (Math.abs(deltaX) < 22) {
    return 0;
  }
  // Swiping finger left (deltaX < 0) advances forward in LTR (like turning a right-hand page)
  const side: "left" | "right" = deltaX < 0 ? "right" : "left";
  return horizontalActionToStep(side, direction);
}

/**
 * Computes crisp target render pixel width for PDFs & high-DPI zoom re-rendering.
 */
export function computeTargetRenderWidth(
  viewportWidth: number,
  zoom: number,
  devicePixelRatio: number,
  layout: ReaderLayout,
): number {
  const dpr = Math.max(1, Math.min(3, devicePixelRatio || 1));
  const perPageViewport = layout === "double" ? viewportWidth * 0.52 : viewportWidth;
  const raw = Math.round(perPageViewport * dpr * Math.max(1, zoom));
  // Quantize to 200px steps so minor resizes hit backend cache cleanly
  const quantized = Math.ceil(Math.max(400, Math.min(4096, raw)) / 200) * 200;
  return quantized;
}
