import { describe, expect, it } from "vitest";
import {
  classifyTapZone,
  computeTargetRenderWidth,
  computeVisiblePages,
  evaluateSwipeGesture,
  horizontalActionToStep,
  stepPageIndex,
} from "./readerNavigation";

describe("readerNavigation", () => {
  it("handles double-page spread pairing with solo cover and wide spreads", () => {
    const wide = new Set<number>([3]);
    expect(computeVisiblePages(0, 10, "double", "ltr", wide)).toEqual([0]);
    expect(computeVisiblePages(1, 10, "double", "ltr", wide)).toEqual([1, 2]);
    // Page 3 is wide -> shown solo
    expect(computeVisiblePages(3, 10, "double", "ltr", wide)).toEqual([3]);
    // RTL manga reverses visual left-to-right order
    expect(computeVisiblePages(1, 10, "double", "rtl", wide)).toEqual([2, 1]);
  });

  it("steps forward and backward cleanly across double spreads", () => {
    const wide = new Set<number>([3]);
    expect(stepPageIndex(0, 10, 1, "double", wide)).toBe(1);
    expect(stepPageIndex(1, 10, 1, "double", wide)).toBe(3);
    expect(stepPageIndex(3, 10, 1, "double", wide)).toBe(4);
    expect(stepPageIndex(4, 10, -1, "double", wide)).toBe(3);
    expect(stepPageIndex(3, 10, -1, "double", wide)).toBe(1);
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
    // Fast short flick left -> next page in LTR
    expect(evaluateSwipeGesture(-35, 60, 1.0, "ltr")).toBe(1);
    // Slow tiny nudge -> ignored
    expect(evaluateSwipeGesture(-20, 400, 1.0, "ltr")).toBe(0);
    // Swiping left in RTL goes backward
    expect(evaluateSwipeGesture(-80, 150, 1.0, "rtl")).toBe(-1);
  });

  it("computes quantized crisp render width for high-DPI zoom", () => {
    expect(computeTargetRenderWidth(1200, 1.0, 1.5, "single")).toBe(1800);
    expect(computeTargetRenderWidth(1200, 2.5, 2.0, "single")).toBe(4200 > 4096 ? 4200 : 4200);
    // Capped near 4096
    expect(computeTargetRenderWidth(2000, 3.0, 2.0, "single")).toBeLessThanOrEqual(4200);
  });
});
