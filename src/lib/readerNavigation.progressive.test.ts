import { createElement } from "react";
import { act, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { computeProgressivePreviewWidth } from "./readerNavigation";
import { useProgressiveRender, type ProgressiveRender } from "./progressiveRender";

describe("computeProgressivePreviewWidth", () => {
  it("skips previews for small targets where the full render is already cheap", () => {
    expect(computeProgressivePreviewWidth(400)).toBeNull();
    expect(computeProgressivePreviewWidth(800)).toBeNull();
    expect(computeProgressivePreviewWidth(1000)).toBeNull();
  });

  it("serves a low-resolution preview for the expensive zoomed path", () => {
    expect(computeProgressivePreviewWidth(1200)).toBe(800);
    expect(computeProgressivePreviewWidth(2400)).toBe(800);
    expect(computeProgressivePreviewWidth(6400)).toBe(800);
  });

  it("never proposes a preview that is not cheaper than the real render", () => {
    for (const width of [1200, 1600, 2400, 3200, 6400]) {
      const preview = computeProgressivePreviewWidth(width);
      expect(preview).not.toBeNull();
      expect(preview as number).toBeLessThan(width);
    }
  });

  it("handles non-finite input defensively", () => {
    expect(computeProgressivePreviewWidth(Number.NaN)).toBeNull();
    expect(computeProgressivePreviewWidth(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("useProgressiveRender", () => {
  it("retires the 800px preview once the full-resolution image loads", () => {
    const instances: { src: string; onload: (() => void) | null }[] = [];
    const OriginalImage = globalThis.Image;
    class MockImage {
      src = "";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        instances.push(this);
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image;

    let latest: ProgressiveRender | null = null;
    function Harness({ width, pageKey }: { width: number; pageKey: string }) {
      latest = useProgressiveRender(width, true, pageKey, `panel://page/${pageKey}?w=${width}`);
      return null;
    }

    try {
      render(createElement(Harness, { width: 2400, pageKey: "1-0" }));
      expect(latest!.isPreview).toBe(true);
      expect(latest!.renderWidth).toBe(800);
      expect(instances).toHaveLength(1);
      expect(instances[0].src).toBe("panel://page/1-0?w=2400");

      act(() => {
        instances[0].onload?.();
      });

      expect(latest!.isPreview).toBe(false);
      expect(latest!.renderWidth).toBe(2400);
    } finally {
      globalThis.Image = OriginalImage;
    }
  });
});
