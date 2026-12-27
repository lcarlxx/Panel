import type { FitMode, ReaderLayout, ReadingDirection } from "../types/panel";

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
  spreadOffset = false,
): number[] {
  if (totalPages <= 0) return [];
  const clamped = Math.max(0, Math.min(totalPages - 1, currentPage));

  if (layout !== "double") {
    return [clamped];
  }

  // Standard pairing shows cover (index 0) solo unless `spreadOffset` shifts pairing to (0,1), (2,3)...
  if ((!spreadOffset && clamped === 0) || widePages.has(clamped)) {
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
  spreadOffset = false,
): number {
  if (totalPages <= 0) return 0;
  const clamped = Math.max(0, Math.min(totalPages - 1, currentPage));

  if (layout !== "double") {
    return Math.max(0, Math.min(totalPages - 1, clamped + delta));
  }

  if (delta === 1) {
    const visible = computeVisiblePages(clamped, totalPages, layout, "ltr", widePages, spreadOffset);
    const step = visible.length;
    // Already displaying the last page inside the current spread — don't re-show it solo
    if (clamped + step >= totalPages) {
      return clamped;
    }
    return clamped + step;
  } else {
    if (clamped <= 1) return 0;
    const cand = clamped - 2;
    if (widePages.has(clamped - 1) || (cand >= 0 && widePages.has(cand))) {
      return clamped - 1;
    }
    if (cand === 0 && !spreadOffset) {
      return 0;
    }
    return Math.max(0, cand);
  }
}

export type TapZone = "left" | "center" | "right";
export type TapZoneMode = "standard" | "left-handed" | "right-handed" | "wide";

/**
 * Classifies horizontal tap position according to the chosen ergonomic tap zone preset.
 */
export function classifyTapZone(
  clientX: number,
  containerWidth: number,
  mode: TapZoneMode = "standard",
): TapZone {
  if (containerWidth <= 0) return "center";
  const ratio = clientX / containerWidth;
  switch (mode) {
    case "left-handed":
      if (ratio < 0.4) return "left";
      if (ratio > 0.85) return "right";
      return "center";
    case "right-handed":
      if (ratio < 0.15) return "left";
      if (ratio > 0.6) return "right";
      return "center";
    case "wide":
      if (ratio < 0.36) return "left";
      if (ratio > 0.64) return "right";
      return "center";
    case "standard":
    default:
      if (ratio < 0.28) return "left";
      if (ratio > 0.72) return "right";
      return "center";
  }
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
  const quantized = Math.ceil(Math.max(400, Math.min(6400, raw)) / 200) * 200;
  return quantized;
}

/**
 * Widths below which progressive rendering kicks in.
 *
 * A full-resolution PDF page at 2400 px costs ~37 ms of rasterization, so when the
 * reader first lands on a page after a zoom or turn the user would stare at an empty
 * slot for several frames. Rendering a cheap preview first keeps the page visible,
 * then the full-resolution render replaces it.
 */
const PROGRESSIVE_FROM_WIDTH = 1200;
const PREVIEW_WIDTH = 800;

/**
 * Chooses the low-resolution preview width to show while the full-resolution PDF
 * render is still loading, or `null` when no preview is worthwhile.
 *
 * Previews only pay off when the full render is expensive and the preview really is
 * cheaper; for small targets the extra request would just delay the real image.
 */
export function computeProgressivePreviewWidth(targetRenderWidth: number): number | null {
  if (!Number.isFinite(targetRenderWidth) || targetRenderWidth < PROGRESSIVE_FROM_WIDTH) {
    return null;
  }
  const previewWidth = Math.min(PREVIEW_WIDTH, targetRenderWidth);
  // Never preview at (or above) the real width: that would double the work for nothing.
  return previewWidth < targetRenderWidth ? previewWidth : null;
}

export interface FittedBox {
  width: number;
  height: number;
}

/**
 * Computes the exact pixel width & height of a page image so that `fit-screen`
 * (and `custom` base box) ALWAYS displays the full page inside the viewport
 * with zero clipping, regardless of native scan resolution.
 */
export function computeFittedPageSize(
  naturalWidth: number,
  naturalHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  fitMode: FitMode,
  isDoublePage: boolean,
): FittedBox {
  const gap = isDoublePage ? 8 : 0;
  const availW = Math.max(120, isDoublePage ? (viewportWidth - gap) / 2 : viewportWidth);
  const availH = Math.max(120, viewportHeight);

  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return { width: Math.floor(availW), height: Math.floor(availH) };
  }

  switch (fitMode) {
    case "original":
      return { width: Math.round(naturalWidth), height: Math.round(naturalHeight) };
    case "fit-width": {
      const scale = availW / naturalWidth;
      return {
        width: Math.floor(availW),
        height: Math.max(1, Math.floor(naturalHeight * scale)),
      };
    }
    case "fit-height":
    case "fit-screen":
    case "custom":
    default: {
      // Scale to fit completely inside the viewport (contain) so the entire full page is visible.
      const scale = Math.min(availW / naturalWidth, availH / naturalHeight);
      return {
        width: Math.max(1, Math.floor(naturalWidth * scale)),
        height: Math.max(1, Math.floor(naturalHeight * scale)),
      };
    }
  }
}

export interface PanOffset {
  x: number;
  y: number;
}

/**
 * Clamps pan offset so zoomed artwork stays within the viewport edges without
 * drifting off into blank space.
 */
export function clampPanOffset(
  panX: number,
  panY: number,
  contentWidth: number,
  contentHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  zoom: number,
): PanOffset {
  const scaledW = contentWidth * zoom;
  const scaledH = contentHeight * zoom;
  const maxPanX = Math.max(0, (scaledW - viewportWidth) / 2);
  const maxPanY = Math.max(0, (scaledH - viewportHeight) / 2);

  return {
    x: Math.max(-maxPanX, Math.min(maxPanX, panX)),
    y: Math.max(-maxPanY, Math.min(maxPanY, panY)),
  };
}

export interface PinchTransformInput {
  startDist: number;
  currentDist: number;
  startMidX: number;
  startMidY: number;
  currentMidX: number;
  currentMidY: number;
  startZoom: number;
  startPanX: number;
  startPanY: number;
  viewportCenterX: number;
  viewportCenterY: number;
  contentWidth: number;
  contentHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  minZoom?: number;
  maxZoom?: number;
}

/**
 * Computes midpoint-anchored pinch-to-zoom + simultaneous two-finger pan.
 * Keeps the exact artwork pixel under the initial pinch midpoint glued under
 * the fingers as they spread/pinch and drag across the screen.
 */
export function computePinchTransform(input: PinchTransformInput): {
  zoom: number;
  pan: PanOffset;
} {
  const minZoom = input.minZoom ?? 1.0;
  const maxZoom = input.maxZoom ?? 5.0;
  const safeStartDist = Math.max(10, input.startDist);
  const rawZoom = input.startZoom * (input.currentDist / safeStartDist);
  const zoom = Math.max(minZoom, Math.min(maxZoom, rawZoom));

  if (zoom <= minZoom) {
    return { zoom: minZoom, pan: { x: 0, y: 0 } };
  }

  const ratio = zoom / input.startZoom;
  const ox0 = input.startMidX - input.viewportCenterX;
  const oy0 = input.startMidY - input.viewportCenterY;
  const ox = input.currentMidX - input.viewportCenterX;
  const oy = input.currentMidY - input.viewportCenterY;

  const rawPanX = ox - (ox0 - input.startPanX) * ratio;
  const rawPanY = oy - (oy0 - input.startPanY) * ratio;

  const pan = clampPanOffset(
    rawPanX,
    rawPanY,
    input.contentWidth,
    input.contentHeight,
    input.viewportWidth,
    input.viewportHeight,
    zoom,
  );

  return { zoom, pan };
}

/**
 * Computes a smooth zoom multiplier from a `WheelEvent` with `ctrlKey === true`.
 * Distinguishes continuous Windows Precision Touchpad pinch events (small pixel
 * deltas) from discrete notched mouse wheel ticks so both feel natural.
 */
export function computeWheelZoomFactor(deltaY: number, deltaMode = 0): number {
  if (deltaY === 0) return 1;
  const pxDelta = deltaMode === 1 ? deltaY * 32 : deltaMode === 2 ? deltaY * 400 : deltaY;
  if (Math.abs(pxDelta) < 40) {
    // Smooth continuous trackpad pinch-to-zoom (supports tiny 0.05..30px Windows Precision Touchpad ticks)
    const factor = Math.exp(-pxDelta * 0.016);
    return Math.max(0.65, Math.min(1.5, factor));
  }
  // Discrete mouse Ctrl+Wheel notch
  return pxDelta < 0 ? 1.15 : 1 / 1.15;
}

/**
 * Zooms to `targetZoom` anchored on a single focal point `(focusX, focusY)`
 * (used by double-tap zoom, trackpad pinch, and Ctrl+Wheel cursor zoom).
 */
export function computePointZoomTransform(
  focusX: number,
  focusY: number,
  currentZoom: number,
  targetZoom: number,
  currentPanX: number,
  currentPanY: number,
  viewportCenterX: number,
  viewportCenterY: number,
  contentWidth: number,
  contentHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { zoom: number; pan: PanOffset } {
  return computePinchTransform({
    startDist: 100,
    currentDist: 100 * (targetZoom / Math.max(0.1, currentZoom)),
    startMidX: focusX,
    startMidY: focusY,
    currentMidX: focusX,
    currentMidY: focusY,
    startZoom: currentZoom,
    startPanX: currentPanX,
    startPanY: currentPanY,
    viewportCenterX,
    viewportCenterY,
    contentWidth,
    contentHeight,
    viewportWidth,
    viewportHeight,
  });
}

/**
 * Computes the horizontal scrollLeft that keeps the pixel under `relX`
 * (relative to the scroller's left edge) anchored when a centered webtoon column
 * resizes from `oldWidth` to `newWidth` inside a container of width `clientWidth`.
 */
export function computeWebtoonZoomScrollLeft(input: {
  clientWidth: number;
  oldWidth: number;
  newWidth: number;
  oldScrollLeft: number;
  relX: number;
}): number {
  const { clientWidth, oldWidth, newWidth, oldScrollLeft, relX } = input;
  if (clientWidth <= 0 || oldWidth <= 0 || newWidth <= clientWidth) {
    return 0;
  }
  const oldSlotLeft = Math.max(0, (clientWidth - oldWidth) / 2);
  const contentX = oldScrollLeft + relX - oldSlotLeft;
  const fracX = Math.max(0, Math.min(1, contentX / oldWidth));
  const desired = fracX * newWidth - relX;
  const maxScrollLeft = Math.max(0, newWidth - clientWidth);
  return Math.max(0, Math.min(maxScrollLeft, desired));
}

export interface WebtoonSlotMetric {
  pageIndex: number;
  top: number;
  bottom: number;
}

/**
 * Determines the active page index during continuous webtoon scrolling.
 * - Returns 0 at the very top of the comic.
 * - Returns `totalPages - 1` at the very bottom (even when the final page is short).
 * - Otherwise selects the slot containing `readingY`, or the nearest slot in gaps.
 */
export function computeWebtoonActivePage(input: {
  slots: readonly WebtoonSlotMetric[];
  readingY: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  totalPages: number;
  fallbackPage: number;
}): number {
  const { slots, readingY, scrollTop, scrollHeight, clientHeight, totalPages, fallbackPage } = input;
  if (slots.length === 0) return fallbackPage;

  const first = slots[0].pageIndex;
  const last = slots[slots.length - 1].pageIndex;
  if (scrollTop <= 2 && first === 0) {
    return 0;
  }
  if (
    scrollHeight > clientHeight &&
    scrollTop + clientHeight >= scrollHeight - 2 &&
    last === totalPages - 1
  ) {
    return last;
  }

  let bestPage = fallbackPage;
  let bestDist = Infinity;
  for (const s of slots) {
    if (readingY >= s.top && readingY <= s.bottom) {
      return s.pageIndex;
    }
    const dist = readingY < s.top ? s.top - readingY : readingY - s.bottom;
    if (dist < bestDist) {
      bestDist = dist;
      bestPage = s.pageIndex;
    }
  }
  return bestPage;
}
