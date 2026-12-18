import { useCallback, useState } from "react";
import { computeProgressivePreviewWidth } from "./readerNavigation";

export interface ProgressiveRender {
  /** Width to request now: the preview while loading, otherwise the full width. */
  renderWidth: number;
  /** True while `renderWidth` is the low-resolution preview. */
  isPreview: boolean;
  /** Call from the image's `onLoad` to retire the preview for this page+width. */
  markLoaded: () => void;
}

/**
 * Progressive PDF rendering: show a cheap low-resolution render while the
 * full-resolution one is still being rasterized.
 *
 * A 2400 px PDF page costs ~37 ms of rasterization, so on a fresh page or a zoom the
 * user would otherwise stare at an empty slot. Only PDF pages above the preview
 * threshold are affected; comics and small targets go straight to full resolution,
 * and a fast full render never flashes a blurry copy because the preview stops being
 * requested the moment the real image fires `onLoad`.
 */
export function useProgressiveRender(
  targetRenderWidth: number,
  enabled: boolean,
  pageKey: string,
): ProgressiveRender {
  const previewWidth = enabled ? computeProgressivePreviewWidth(targetRenderWidth) : null;

  // Keyed by page+width so a page turn or zoom starts a fresh preview.
  const fullKey = `${pageKey}@${targetRenderWidth}`;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);

  const markLoaded = useCallback(() => setLoadedKey(fullKey), [fullKey]);

  const showPreview = previewWidth !== null && loadedKey !== fullKey;
  return {
    renderWidth: showPreview ? (previewWidth as number) : targetRenderWidth,
    isPreview: showPreview,
    markLoaded,
  };
}
