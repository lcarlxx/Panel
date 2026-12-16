import { describe, expect, it } from "vitest";
import { buildGridPanelPreset, computeGuidedPanelTransform } from "./panelGuide";

describe("panelGuide", () => {
  it("builds LTR and RTL grid presets in proper reading order", () => {
    const ltr = buildGridPanelPreset(2, 2, "ltr");
    expect(ltr).toHaveLength(4);
    expect(ltr[0].x).toBeLessThan(ltr[1].x);

    const rtl = buildGridPanelPreset(2, 2, "rtl");
    expect(rtl).toHaveLength(4);
    // RTL starts top-right then moves top-left
    expect(rtl[0].x).toBeGreaterThan(rtl[1].x);
  });

  it("computes camera framing transform centered on the active panel", () => {
    const tf = computeGuidedPanelTransform({ x: 0.0, y: 0.0, w: 0.5, h: 0.5 });
    expect(tf.scale).toBeGreaterThan(1.5);
    expect(tf.translateXPercent).toBeCloseTo(25, 1);
    expect(tf.translateYPercent).toBeCloseTo(25, 1);
  });
});
