import { useCallback, useEffect, useState } from "react";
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
 * full-resolution one is still being rasterized in the background.
 *
 * A 2400 px PDF page costs ~37 ms of rasterization, so on a fresh page or a zoom the
 * user would otherwise stare at an empty slot. While `isPreview` is true, we kick off
 * a background `Image` load for `fullImageUrl` and retire the preview the moment the
 * full-resolution image finishes loading into cache.
 */
export function useProgressiveRender(
  targetRenderWidth: number,
  enabled: boolean,
  pageKey: string,
  fullImageUrl?: string,
): ProgressiveRender {
  const previewWidth = enabled ? computeProgressivePreviewWidth(targetRenderWidth) : null;

  // Keyed by page+width so a page turn or zoom starts a fresh preview.
  const fullKey = `${pageKey}@${targetRenderWidth}`;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);

  const markLoaded = useCallback(() => setLoadedKey(fullKey), [fullKey]);

  const showPreview = previewWidth !== null && loadedKey !== fullKey;

  useEffect(() => {
    if (!showPreview || !fullImageUrl || typeof Image === "undefined") return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled) {
        setLoadedKey(fullKey);
      }
    };
    img.onerror = () => {
      // Keep the preview visible if the full-res request fails.
    };
    img.src = fullImageUrl;
    return () => {
      cancelled = true;
      img.onload = null;
      img.onerror = null;
      img.src = "";
    };
  }, [showPreview, fullImageUrl, fullKey]);

  return {
    renderWidth: showPreview ? (previewWidth as number) : targetRenderWidth,
    isPreview: showPreview,
    markLoaded,
  };
}
