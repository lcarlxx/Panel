import { describe, expect, it } from "vitest";
import {
  clampPanOffset,
  classifyTapZone,
  computeFittedPageSize,
  computePinchTransform,
  computePointZoomTransform,
  computeTargetRenderWidth,
  computeVisiblePages,
  computeWebtoonActivePage,
  computeWebtoonZoomScrollLeft,
  computeWheelZoomFactor,
  evaluateSwipeGesture,
  horizontalActionToStep,
  stepPageIndex,
} from "./readerNavigation";

describe("readerNavigation", () => {
  it("handles double-page spread pairing with solo cover and wide spreads", () => {
    const wide = new Set<number>([3]);
    expect(computeVisiblePages(0, 10, "double", "ltr", wide)).toEqual([0]);
    expect(computeVisiblePages(1, 10, "double", "ltr", wide)).toEqual([1, 2]);
    expect(computeVisiblePages(3, 10, "double", "ltr", wide)).toEqual([3]);
    expect(computeVisiblePages(1, 10, "double", "rtl", wide)).toEqual([2, 1]);
  });

  it("steps forward and backward cleanly across double spreads", () => {
    const wide = new Set<number>([3]);
    expect(stepPageIndex(0, 10, 1, "double", wide)).toBe(1);
    expect(stepPageIndex(1, 10, 1, "double", wide)).toBe(3);
    expect(stepPageIndex(3, 10, 1, "double", wide)).toBe(4);
    expect(stepPageIndex(4, 10, -1, "double", wide)).toBe(3);
    expect(stepPageIndex(3, 10, -1, "double", wide)).toBe(1);
    // When the final spread [8, 9] already includes the last page, stepping forward stays put
    expect(stepPageIndex(8, 10, 1, "double", wide)).toBe(8);
  });

  it("classifies thumb edge tap zones and LTR/RTL direction", () => {
    expect(classifyTapZone(100, 1000)).toBe("left");
    expect(classifyTapZone(500, 1000)).toBe("center");
    expect(classifyTapZone(850, 1000)).toBe("right");

    expect(horizontalActionToStep("right", "ltr")).toBe(1);
    expect(horizontalActionToStep("left", "ltr")).toBe(-1);
    expect(horizontalActionToStep("left", "rtl")).toBe(1);
    expect(horizontalActionToStep("right", "rtl")).toBe(-1);
  });

  it("evaluates swipe gesture with inertial velocity and sensitivity", () => {
    expect(evaluateSwipeGesture(-35, 60, 1.0, "ltr")).toBe(1);
    expect(evaluateSwipeGesture(-20, 400, 1.0, "ltr")).toBe(0);
    expect(evaluateSwipeGesture(-80, 150, 1.0, "rtl")).toBe(-1);
  });

  it("computes quantized crisp render width for high-DPI zoom", () => {
    expect(computeTargetRenderWidth(1200, 1.0, 1.5, "single")).toBe(1800);
    expect(computeTargetRenderWidth(2000, 3.0, 2.0, "single")).toBeLessThanOrEqual(6400);
  });

  it("scales huge high-res scans down to fit completely inside the viewport by default", () => {
    // Huge 2000x3000 comic page on a 1280x800 laptop viewport
    const box = computeFittedPageSize(2000, 3000, 1280, 800, "fit-screen", false);
    expect(box.height).toBeLessThanOrEqual(800);
    expect(box.width).toBeLessThanOrEqual(1280);
    expect(box.height).toBe(800);
    expect(box.width).toBe(533);

    // Wide 3200x2000 double-page splash on a 1280x800 viewport fits width with zero cutoff
    const splash = computeFittedPageSize(3200, 2000, 1280, 800, "fit-screen", false);
    expect(splash.width).toBe(1280);
    expect(splash.height).toBe(800);

    // Portrait tablet 768x1024 viewing a 2000x3000 page fits width completely
    const tablet = computeFittedPageSize(2000, 3000, 768, 1024, "fit-screen", false);
    expect(tablet.width).toBeLessThanOrEqual(768);
    expect(tablet.height).toBeLessThanOrEqual(1024);
  });

  it("anchors pinch-to-zoom on the pinch midpoint and clamps pan cleanly", () => {
    // Pinching 2x centered at top-left quadrant (300, 200) on a 1000x800 stage
    const res = computePinchTransform({
      startDist: 100,
      currentDist: 200,
      startMidX: 300,
      startMidY: 200,
      currentMidX: 300,
      currentMidY: 200,
      startZoom: 1,
      startPanX: 0,
      startPanY: 0,
      viewportCenterX: 500,
      viewportCenterY: 400,
      contentWidth: 1000,
      contentHeight: 800,
      viewportWidth: 1000,
      viewportHeight: 800,
    });
    expect(res.zoom).toBe(2);
    // Point at (-200, -200) from center stays glued -> pan shifts (+200, +200)
    expect(res.pan.x).toBe(200);
    expect(res.pan.y).toBe(200);

    // Clamping prevents panning past scaled edges
    const clamped = clampPanOffset(9999, -9999, 600, 800, 1000, 800, 2);
    expect(clamped.x).toBe(100);
    expect(clamped.y).toBe(-400);

    // Double-tap zoom focuses on tapped point
    const dt = computePointZoomTransform(700, 500, 1, 2, 0, 0, 500, 400, 1000, 800, 1000, 800);
    expect(dt.zoom).toBe(2);
    expect(dt.pan.x).toBe(-200);
    expect(dt.pan.y).toBe(-100);
  });

  it("distinguishes smooth trackpad pinch from discrete mouse Ctrl+Wheel notches", () => {
    // Small continuous trackpad pinch-out (deltaY < 0) zooms smoothly by a small factor
    const gentlePinch = computeWheelZoomFactor(-4, 0);
    expect(gentlePinch).toBeGreaterThan(1.02);
    expect(gentlePinch).toBeLessThan(1.1);

    // Small pinch-in (deltaY > 0) zooms out smoothly
    const pinchIn = computeWheelZoomFactor(6, 0);
    expect(pinchIn).toBeLessThan(0.98);
    expect(pinchIn).toBeGreaterThan(0.9);

    // Standard notched mouse wheel (deltaY = -100) steps cleanly by 1.15x
    expect(computeWheelZoomFactor(-100, 0)).toBeCloseTo(1.15, 3);
    expect(computeWheelZoomFactor(100, 0)).toBeCloseTo(1 / 1.15, 3);

    // Tiny 120Hz Windows Precision Touchpad pinch ticks (-0.08px) accumulate cleanly from 1.0 without snapping back
    let z = 1.0;
    for (let i = 0; i < 40; i++) {
      const f = computeWheelZoomFactor(-0.08, 0);
      const next = computePointZoomTransform(500, 400, z, z * f, 0, 0, 500, 400, 600, 800, 1000, 800);
      z = next.zoom;
    }
    expect(z).toBeGreaterThan(1.04);
  });

  it("keeps the horizontal anchor centered when zooming webtoon columns", () => {
    // Centered 920px strip inside 1280px viewport, zoomed 2x around viewport center (relX=640)
    const centered = computeWebtoonZoomScrollLeft({
      clientWidth: 1280,
      oldWidth: 920,
      newWidth: 1840,
      oldScrollLeft: 0,
      relX: 640,
    });
    expect(centered).toBeCloseTo(280, 1);

    // Zooming back to <= viewport width resets scrollLeft to 0
    expect(
      computeWebtoonZoomScrollLeft({
        clientWidth: 1280,
        oldWidth: 1840,
        newWidth: 920,
        oldScrollLeft: 280,
        relX: 640,
      }),
    ).toBe(0);

    // Right-edge anchor clamps to maxScrollLeft (1840 - 1280 = 560)
    expect(
      computeWebtoonZoomScrollLeft({
        clientWidth: 1280,
        oldWidth: 920,
        newWidth: 1840,
        oldScrollLeft: 0,
        relX: 1200,
      }),
    ).toBe(560);
  });

  it("tracks webtoon active page accurately across top, tall pages, gaps, and short bottom page", () => {
    const slots = [
      { pageIndex: 0, top: 0, bottom: 1400 },
      { pageIndex: 1, top: 1404, bottom: 2804 },
      { pageIndex: 2, top: 2808, bottom: 3008 }, // short final page
    ];

    // Very top always reports page 0
    expect(
      computeWebtoonActivePage({
        slots,
        readingY: 280,
        scrollTop: 0,
        scrollHeight: 3008,
        clientHeight: 800,
        totalPages: 3,
        fallbackPage: 1,
      }),
    ).toBe(0);

    // Deep inside tall page 0 (85% down) still reports page 0 instead of jumping early
    expect(
      computeWebtoonActivePage({
        slots,
        readingY: 1200,
        scrollTop: 920,
        scrollHeight: 3008,
        clientHeight: 800,
        totalPages: 3,
        fallbackPage: 0,
      }),
    ).toBe(0);

    // Inside the 4px gap picks closest page
    expect(
      computeWebtoonActivePage({
        slots,
        readingY: 1403,
        scrollTop: 1123,
        scrollHeight: 3008,
        clientHeight: 800,
        totalPages: 3,
        fallbackPage: 0,
      }),
    ).toBe(1);

    // Scrolled to bottom always reaches short final page (index 2)
    expect(
      computeWebtoonActivePage({
        slots,
        readingY: 2488,
        scrollTop: 2208,
        scrollHeight: 3008,
        clientHeight: 800,
        totalPages: 3,
        fallbackPage: 1,
      }),
    ).toBe(2);
  });
});
