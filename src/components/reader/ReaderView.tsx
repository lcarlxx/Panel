import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  DEFAULT_IMAGE_ADJUSTMENTS,
  type AppSettings,
  type BookmarkRecord,
  type ComicRecord,
  type FitMode,
  type ImageAdjustments,
  type PageTickRecord,
  type PanelRectInput,
  type PaperStockMode,
  type ReaderLayout,
  type ReadingDirection,
  type TextChapterDto,
} from "../../types/panel";
import {
  addBookmark,
  getPagePanels,
  getTextChapter,
  getWindowFullscreen,
  isTauriRuntime,
  listBookmarks,
  listPageTicks,
  pageImageUrl,
  pickSaveImagePath,
  preloadPages,
  removeBookmark,
  savePageAsImage,
  savePagePanels,
  setWindowFullscreen,
  updateReadingProgress,
  upsertPageTick,
} from "../../lib/tauri";
import {
  buildGridPanelPreset,
  computeGuidedPanelTransform,
} from "../../lib/panelGuide";
import {
  buildImageFilterCss,
  resolveEffectiveSpotColor,
} from "../../lib/imageEffects";
import { DisplayEffectsPopover } from "./DisplayEffectsPopover";
import { GuidedPanelOverlay } from "./GuidedPanelOverlay";
import { SearchDrawer } from "./SearchDrawer";
import {
  classifyTapZone,
  computeTargetRenderWidth,
  computeVisiblePages,
  evaluateSwipeGesture,
  horizontalActionToStep,
  stepPageIndex,
} from "../../lib/readerNavigation";
import { translate } from "../../i18n";
import { Filmstrip } from "./Filmstrip";
import { ShortcutsModal } from "./ShortcutsModal";
import { TextReaderPane } from "./TextReaderPane";
import { ThumbArcMenu } from "./ThumbArcMenu";

interface ReaderViewProps {
  comic: ComicRecord;
  settings: AppSettings;
  onExit: () => void;
  onProgressUpdated: (updated: ComicRecord) => void;
  onNotify: (message: string) => void;
}

interface ActivePointer {
  x: number;
  y: number;
}

export function ReaderView({
  comic,
  settings,
  onExit,
  onProgressUpdated,
  onNotify,
}: ReaderViewProps) {
  const isTextDoc = comic.format === "epub" || comic.format === "txt";
  const lang = settings.language;

  const [currentPage, setCurrentPage] = useState<number>(
    Math.max(0, Math.min(Math.max(0, comic.pageCount - 1), comic.currentPage)),
  );
  const [layout, setLayout] = useState<ReaderLayout>(settings.defaultLayout);
  const [fitMode, setFitMode] = useState<FitMode>(settings.defaultFitMode);
  const [direction, setDirection] = useState<ReadingDirection>(
    comic.readingDirection === "rtl" ? "rtl" : settings.defaultReadingDirection,
  );
  const [zoom, setZoom] = useState<number>(1);
  const [renderZoom, setRenderZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [swipeOffset, setSwipeOffset] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);

  const [hudVisible, setHudVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showBookmarks, setShowBookmarks] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showEffects, setShowEffects] = useState(false);
  const [paperStock, setPaperStock] = useState<PaperStockMode>(
    settings.defaultPaperStock,
  );
  const [adjustments, setAdjustments] = useState<ImageAdjustments>({
    ...DEFAULT_IMAGE_ADJUSTMENTS,
  });
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [pageTicks, setPageTicks] = useState<PageTickRecord[]>([]);
  const [widePages, setWidePages] = useState<Set<number>>(() => new Set());
  const [pageError, setPageError] = useState<string | null>(null);
  const [retryCounter, setRetryCounter] = useState(0);

  // Phase 2: Guided panel-by-panel view state
  const [guidedMode, setGuidedMode] = useState(false);
  const [guidedEditMode, setGuidedEditMode] = useState(false);
  const [pagePanels, setPagePanels] = useState<PanelRectInput[]>([]);
  const [activePanelIndex, setActivePanelIndex] = useState(0);

  // EPUB/TXT chapter state
  const [textChapter, setTextChapter] = useState<TextChapterDto | null>(null);
  const [textLoading, setTextLoading] = useState(false);

  // Viewport size for crisp high-DPI zoom re-rendering (especially PDFs)
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280,
  );

  // Pointer Events state for unified touch + mouse gestures
  const pointersRef = useRef<Map<number, ActivePointer>>(new Map());
  const dragStartRef = useRef<{
    x: number;
    y: number;
    panX: number;
    panY: number;
    time: number;
    moved: boolean;
  } | null>(null);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const wheelCooldownRef = useRef<number>(0);
  const stageRef = useRef<HTMLDivElement>(null);
  const webtoonRef = useRef<HTMLDivElement>(null);

  const totalPages = Math.max(1, comic.pageCount);

  // Auto-hide HUD after 2.4s of inactivity for zero-chrome reading
  const scheduleHudHide = useCallback(() => {
    if (hudTimerRef.current !== null) {
      window.clearTimeout(hudTimerRef.current);
    }
    hudTimerRef.current = window.setTimeout(() => {
      if (!showBookmarks && !showShortcuts && !showSearch && !showEffects) {
        setHudVisible(false);
      }
    }, 2400);
  }, [showBookmarks, showEffects, showSearch, showShortcuts]);

  const revealHud = useCallback(() => {
    setHudVisible(true);
    scheduleHudHide();
  }, [scheduleHudHide]);

  useEffect(() => {
    scheduleHudHide();
    return () => {
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current);
    };
  }, [scheduleHudHide]);

  // Debounce committed zoom level for crisp PDF/bitmap re-rendering
  useEffect(() => {
    const id = window.setTimeout(() => {
      setRenderZoom(zoom);
    }, 180);
    return () => window.clearTimeout(id);
  }, [zoom]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Load bookmarks, page chapter/splash ticks & initial fullscreen state
  useEffect(() => {
    if (!isTauriRuntime()) return;
    listBookmarks(comic.id)
      .then(setBookmarks)
      .catch(() => {});
    listPageTicks(comic.id)
      .then(setPageTicks)
      .catch(() => {});
    getWindowFullscreen()
      .then(setIsFullscreen)
      .catch(() => {});
  }, [comic.id]);

  // Load saved panel guide definitions for the current page when Guided View is active
  useEffect(() => {
    if (!guidedMode || isTextDoc) return;
    let cancelled = false;
    setActivePanelIndex(0);
    if (!isTauriRuntime()) {
      setPagePanels((prev) =>
        prev.length > 0 ? prev : buildGridPanelPreset(2, 2, direction),
      );
      return;
    }
    getPagePanels(comic.id, currentPage)
      .then((rows) => {
        if (cancelled) return;
        if (rows.length > 0) {
          setPagePanels(
            rows.map((r) => ({
              x: r.x,
              y: r.y,
              w: r.w,
              h: r.h,
              source: r.source,
            })),
          );
        } else {
          setPagePanels(buildGridPanelPreset(2, 2, direction));
        }
      })
      .catch(() => {
        if (!cancelled) setPagePanels(buildGridPanelPreset(2, 2, direction));
      });
    return () => {
      cancelled = true;
    };
  }, [comic.id, currentPage, direction, guidedMode, isTextDoc]);

  // Persist reading progress & warm next 3 pages off UI thread
  const targetRenderWidth = useMemo(() => {
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    return computeTargetRenderWidth(viewportWidth, renderZoom, dpr, layout);
  }, [viewportWidth, renderZoom, layout]);

  useEffect(() => {
    setPageError(null);
    if (!isTauriRuntime()) return;

    updateReadingProgress(comic.id, currentPage, comic.pageCount)
      .then(onProgressUpdated)
      .catch(() => {});

    if (!isTextDoc) {
      preloadPages(comic.id, currentPage, targetRenderWidth).catch(() => {});
    }
  }, [comic.id, comic.pageCount, currentPage, isTextDoc, onProgressUpdated, targetRenderWidth]);

  // Load EPUB/TXT chapter on page change
  useEffect(() => {
    if (!isTextDoc || !isTauriRuntime()) return;
    let cancelled = false;
    setTextLoading(true);
    setPageError(null);
    getTextChapter(comic.id, currentPage)
      .then((ch) => {
        if (!cancelled) {
          setTextChapter(ch);
          setTextLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPageError(String(err));
          setTextLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [comic.id, currentPage, isTextDoc, retryCounter]);

  const visiblePages = useMemo(
    () => computeVisiblePages(currentPage, totalPages, layout, direction, widePages),
    [currentPage, totalPages, layout, direction, widePages],
  );

  const resetTransform = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSwipeOffset(0);
  }, []);

  const goToPage = useCallback(
    (idx: number) => {
      const clamped = Math.max(0, Math.min(totalPages - 1, idx));
      setCurrentPage(clamped);
      resetTransform();
      if (layout === "webtoon" && webtoonRef.current) {
        const slot = webtoonRef.current.querySelector<HTMLElement>(
          `[data-webtoon-page="${clamped}"]`,
        );
        slot?.scrollIntoView({ behavior: "auto", block: "start" });
      }
    },
    [layout, resetTransform, totalPages],
  );

  const stepPage = useCallback(
    (delta: 1 | -1) => {
      // In Guided Panel View (outside edit mode), step panel-to-panel first
      if (guidedMode && !guidedEditMode && !isTextDoc && pagePanels.length > 0) {
        const nextPanel = activePanelIndex + delta;
        if (nextPanel >= 0 && nextPanel < pagePanels.length) {
          setActivePanelIndex(nextPanel);
          return;
        }
        // Advancing past last panel turns to next page; stepping back past first turns to prev page
        const targetPage = stepPageIndex(currentPage, totalPages, delta, "single", widePages);
        if (targetPage !== currentPage) {
          goToPage(targetPage);
        }
        return;
      }

      const next = stepPageIndex(currentPage, totalPages, delta, layout, widePages);
      if (next !== currentPage) {
        goToPage(next);
      }
    },
    [
      activePanelIndex,
      currentPage,
      goToPage,
      guidedEditMode,
      guidedMode,
      isTextDoc,
      layout,
      pagePanels.length,
      totalPages,
      widePages,
    ],
  );

  const handleSaveGuidedPanels = useCallback(
    async (nextPanels: PanelRectInput[]) => {
      setPagePanels(nextPanels);
      setActivePanelIndex(0);
      if (isTauriRuntime()) {
        try {
          await savePagePanels(comic.id, currentPage, nextPanels);
          onNotify("Saved panel guide for this page.");
        } catch (err) {
          onNotify(String(err));
        }
      }
    },
    [comic.id, currentPage, onNotify],
  );

  const handleAddChapterTick = useCallback(async () => {
    const title = `Chapter (Page ${currentPage + 1})`;
    if (isTauriRuntime()) {
      await upsertPageTick(comic.id, currentPage, title, "chapter").catch(() => {});
      const updated = await listPageTicks(comic.id).catch(() => pageTicks);
      setPageTicks(updated);
    } else {
      setPageTicks((prev) => [
        ...prev.filter((t) => !(t.pageIndex === currentPage && t.kind === "chapter")),
        { id: Date.now(), comicId: comic.id, pageIndex: currentPage, title, kind: "chapter" },
      ]);
    }
    onNotify(`Added chapter tick on page ${currentPage + 1}`);
  }, [comic.id, currentPage, onNotify, pageTicks]);

  const adjustZoom = useCallback((factorOrValue: number, absolute = false) => {
    setFitMode("custom");
    setZoom((prev) => {
      const next = absolute ? factorOrValue : prev * factorOrValue;
      const clamped = Math.max(0.5, Math.min(4.0, Number(next.toFixed(2))));
      if (clamped <= 1.01) {
        setPan({ x: 0, y: 0 });
      }
      return clamped;
    });
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const next = !isFullscreen;
    setIsFullscreen(next);
    try {
      await setWindowFullscreen(next);
    } catch {
      // Fallback for non-Tauri browser testing
    }
  }, [isFullscreen]);

  const isCurrentBookmarked = useMemo(
    () => bookmarks.some((b) => b.pageIndex === currentPage),
    [bookmarks, currentPage],
  );

  const toggleBookmark = useCallback(async () => {
    if (!isTauriRuntime()) {
      setBookmarks((prev) =>
        prev.some((b) => b.pageIndex === currentPage)
          ? prev.filter((b) => b.pageIndex !== currentPage)
          : [
              ...prev,
              {
                id: Date.now(),
                comicId: comic.id,
                pageIndex: currentPage,
                label: `Page ${currentPage + 1}`,
                createdAt: Date.now(),
              },
            ],
      );
      return;
    }

    try {
      if (isCurrentBookmarked) {
        await removeBookmark(comic.id, currentPage);
        setBookmarks((prev) => prev.filter((b) => b.pageIndex !== currentPage));
      } else {
        const added = await addBookmark(
          comic.id,
          currentPage,
          `Page ${currentPage + 1}`,
        );
        setBookmarks((prev) =>
          [...prev.filter((b) => b.pageIndex !== currentPage), added].sort(
            (a, b) => a.pageIndex - b.pageIndex,
          ),
        );
      }
    } catch (err) {
      onNotify(String(err));
    }
  }, [comic.id, currentPage, isCurrentBookmarked, onNotify]);

  const handleSaveCurrentPage = useCallback(async () => {
    if (isTextDoc || !isTauriRuntime()) return;
    try {
      const safeStem = comic.title.replace(/[^a-z0-9_-]+/gi, "_");
      const defaultName = `${safeStem}_page_${String(currentPage + 1).padStart(3, "0")}.png`;
      const dest = await pickSaveImagePath(defaultName);
      if (!dest) return;
      await savePageAsImage(comic.id, currentPage, dest);
      onNotify(translate(lang, "savePageSuccess", { path: dest }));
    } catch (err) {
      onNotify(String(err));
    }
  }, [comic.id, comic.title, currentPage, isTextDoc, lang, onNotify]);

  const cycleLayout = useCallback(() => {
    setLayout((prev) =>
      prev === "single" ? "double" : prev === "double" ? "webtoon" : "single",
    );
    resetTransform();
  }, [resetTransform]);

  const cycleFit = useCallback(() => {
    setFitMode((prev) =>
      prev === "fit-height"
        ? "fit-width"
        : prev === "fit-width"
          ? "original"
          : "fit-height",
    );
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const toggleDirection = useCallback(() => {
    setDirection((prev) => (prev === "ltr" ? "rtl" : "ltr"));
  }, []);

  // Full keyboard navigation (Section 7 & Section 10)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setHudVisible(true);
        setShowSearch(true);
        return;
      }

      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        if (showShortcuts) {
          setShowShortcuts(false);
        } else if (showEffects) {
          setShowEffects(false);
        } else if (showSearch) {
          setShowSearch(false);
        } else if (showBookmarks) {
          setShowBookmarks(false);
        } else if (isFullscreen) {
          void toggleFullscreen();
        } else {
          onExit();
        }
        return;
      }

      if (showShortcuts) return;

      switch (e.key) {
        case "ArrowRight":
          e.preventDefault();
          stepPage(horizontalActionToStep("right", direction));
          break;
        case "ArrowLeft":
          e.preventDefault();
          stepPage(horizontalActionToStep("left", direction));
          break;
        case "PageDown":
        case " ":
          if (layout !== "webtoon") {
            e.preventDefault();
            stepPage(1);
          }
          break;
        case "PageUp":
          if (layout !== "webtoon") {
            e.preventDefault();
            stepPage(-1);
          }
          break;
        case "+":
        case "=":
          e.preventDefault();
          adjustZoom(1.2);
          break;
        case "-":
        case "_":
          e.preventDefault();
          adjustZoom(1 / 1.2);
          break;
        case "0":
          e.preventDefault();
          setFitMode("fit-height");
          resetTransform();
          break;
        case "f":
        case "F":
          e.preventDefault();
          void toggleFullscreen();
          break;
        case "b":
        case "B":
          e.preventDefault();
          void toggleBookmark();
          break;
        case "h":
        case "H":
          e.preventDefault();
          setHudVisible((v) => !v);
          break;
        case "?":
          e.preventDefault();
          setShowShortcuts(true);
          break;
        case "/":
          e.preventDefault();
          setHudVisible(true);
          setShowSearch(true);
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    adjustZoom,
    direction,
    isFullscreen,
    layout,
    onExit,
    resetTransform,
    showBookmarks,
    showEffects,
    showSearch,
    showShortcuts,
    stepPage,
    toggleBookmark,
    toggleFullscreen,
  ]);

  // Unified Pointer Events (touch + mouse share one code path)
  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      pinchStartRef.current = { dist: Math.max(10, dist), zoom };
      dragStartRef.current = null;
      setSwipeOffset(0);
    } else if (pointersRef.current.size === 1) {
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        panX: pan.x,
        panY: pan.y,
        time: performance.now(),
        moved: false,
      };
      setIsDragging(zoom > 1.02);
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && pointersRef.current.size === 0) {
      // Moving the mouse brings back zero-chrome controls smoothly
      revealHud();
      return;
    }

    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Pinch to zoom (2 active touch pointers)
    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const scale = dist / pinchStartRef.current.dist;
      const nextZoom = Math.max(0.6, Math.min(4.0, pinchStartRef.current.zoom * scale));
      setFitMode("custom");
      setZoom(Number(nextZoom.toFixed(2)));
      return;
    }

    const start = dragStartRef.current;
    if (!start || pointersRef.current.size !== 1) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.hypot(dx, dy) > 8) {
      start.moved = true;
    }

    if (zoom > 1.02) {
      setPan({ x: start.panX + dx, y: start.panY + dy });
    } else if (start.moved) {
      setSwipeOffset(dx);
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    setIsDragging(false);

    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }

    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const elapsed = performance.now() - start.time;

    // 1. Swipe with inertial momentum (when not zoomed)
    if (zoom <= 1.02 && start.moved && Math.abs(dx) > Math.abs(dy)) {
      const step = evaluateSwipeGesture(
        dx,
        elapsed,
        settings.touchSensitivity,
        direction,
      );
      setSwipeOffset(0);
      if (step !== 0) {
        stepPage(step);
      }
      return;
    }

    setSwipeOffset(0);

    // 2. Tap (or double-tap) when pointer did not drag
    if (!start.moved) {
      const now = performance.now();
      const prevTap = lastTapRef.current;
      if (
        prevTap &&
        now - prevTap.time < 280 &&
        Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 32
      ) {
        lastTapRef.current = null;
        if (zoom > 1.05) {
          resetTransform();
        } else {
          adjustZoom(2.1, true);
        }
        return;
      }
      lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };

      const rect = stageRef.current?.getBoundingClientRect();
      const localX = rect ? e.clientX - rect.left : e.clientX;
      const width = rect ? rect.width : window.innerWidth;
      const zone = classifyTapZone(localX, width);

      if (zone === "center") {
        setHudVisible((v) => {
          const next = !v;
          if (next) scheduleHudHide();
          return next;
        });
      } else {
        stepPage(horizontalActionToStep(zone, direction));
      }
    }
  };

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey) {
      e.preventDefault();
      adjustZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15);
      return;
    }
    if (layout === "webtoon" || isTextDoc) return;

    const now = performance.now();
    if (now - wheelCooldownRef.current < 160) return;
    if (Math.abs(e.deltaY) < 12) return;
    wheelCooldownRef.current = now;
    stepPage(e.deltaY > 0 ? 1 : -1);
  };

  // Detect wide landscape pages on image load for automatic double-page spread handling
  const handleImageLoad = (pageIdx: number, imgEl: HTMLImageElement) => {
    if (imgEl.naturalHeight > 0) {
      const ratio = imgEl.naturalWidth / imgEl.naturalHeight;
      if (ratio > 1.25 && !widePages.has(pageIdx)) {
        setWidePages((prev) => {
          const next = new Set(prev);
          next.add(pageIdx);
          return next;
        });
        if (isTauriRuntime()) {
          void upsertPageTick(
            comic.id,
            pageIdx,
            `Splash (Page ${pageIdx + 1})`,
            "splash",
          ).catch(() => {});
        }
      }
    }
  };

  // Webtoon visible-page tracker
  const webtoonWindowStart = Math.max(0, currentPage - 4);
  const webtoonWindowEnd = Math.min(totalPages - 1, currentPage + 6);
  const webtoonPages = useMemo(() => {
    const out: number[] = [];
    for (let i = webtoonWindowStart; i <= webtoonWindowEnd; i++) {
      out.push(i);
    }
    return out;
  }, [webtoonWindowStart, webtoonWindowEnd]);

  const effectiveSpot = resolveEffectiveSpotColor(comic.coverAccent, settings);
  const spotStyle = effectiveSpot
    ? ({ "--spot-color": effectiveSpot } as CSSProperties)
    : undefined;
  const pageFilterCss = useMemo(
    () => buildImageFilterCss(paperStock, adjustments),
    [paperStock, adjustments],
  );
  const imgFilterStyle: CSSProperties | undefined =
    pageFilterCss !== "none" ? { filter: pageFilterCss } : undefined;

  const pageFitClass = `reader-page-img ${fitMode}${visiblePages.length === 2 ? " is-double" : ""}`;

  return (
    <div className="reader-root" style={spotStyle} onWheel={handleWheel}>
      {/* Top zero-chrome HUD */}
      <header className={`reader-hud-top${hudVisible ? "" : " hidden"}`}>
        <button type="button" className="btn" onClick={onExit}>
          ← {translate(lang, "backToLibrary")}
        </button>

        <div className="reader-hud-title">
          <h2>{comic.title}</h2>
          <div className="reader-hud-meta">
            {translate(lang, isTextDoc ? "chapterIndicator" : "pageIndicator", {
              current: currentPage + 1,
              total: totalPages,
            })}
            {!isTextDoc && ` · ${Math.round(zoom * 100)}%`}
          </div>
        </div>

        {!isTextDoc && (
          <>
            <button
              type="button"
              className="icon-btn"
              onClick={cycleLayout}
              title="Switch layout"
            >
              {layout === "single"
                ? translate(lang, "layoutSingle")
                : layout === "double"
                  ? translate(lang, "layoutDouble")
                  : translate(lang, "layoutWebtoon")}
            </button>

            <button
              type="button"
              className="icon-btn"
              aria-pressed={guidedMode}
              onClick={() => {
                setGuidedMode((prev) => {
                  const next = !prev;
                  if (next) {
                    setLayout("single");
                    resetTransform();
                  } else {
                    setGuidedEditMode(false);
                  }
                  return next;
                });
              }}
            >
              {guidedMode ? translate(lang, "guidedExit") : translate(lang, "guidedView")}
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={cycleFit}
              title="Switch fit mode"
            >
              {fitMode === "fit-height"
                ? translate(lang, "fitHeight")
                : fitMode === "fit-width"
                  ? translate(lang, "fitWidth")
                  : fitMode === "original"
                    ? translate(lang, "fitOriginal")
                    : `${Math.round(zoom * 100)}%`}
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={toggleDirection}
              aria-pressed={direction === "rtl"}
            >
              {direction === "rtl"
                ? translate(lang, "directionRtl")
                : translate(lang, "directionLtr")}
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => adjustZoom(1 / 1.2)}
              aria-label={translate(lang, "zoomOut")}
            >
              −
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => adjustZoom(1.2)}
              aria-label={translate(lang, "zoomIn")}
            >
              +
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={handleSaveCurrentPage}
            >
              {translate(lang, "savePage")}
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-expanded={showEffects}
              onClick={() => setShowEffects((v) => !v)}
            >
              {translate(lang, "displayEffects")}
            </button>
          </>
        )}

        <button
          type="button"
          className="icon-btn"
          aria-pressed={isCurrentBookmarked}
          onClick={() => void toggleBookmark()}
          aria-label={
            isCurrentBookmarked
              ? translate(lang, "bookmarkRemove")
              : translate(lang, "bookmarkAdd")
          }
        >
          {isCurrentBookmarked ? "★" : "☆"}
        </button>

        <button
          type="button"
          className="icon-btn"
          aria-expanded={showBookmarks}
          onClick={() => setShowBookmarks((v) => !v)}
        >
          {translate(lang, "bookmarksList")} ({bookmarks.length})
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={() => void handleAddChapterTick()}
        >
          {translate(lang, "chapterTickAdd")}
        </button>

        <button
          type="button"
          className="icon-btn"
          aria-expanded={showSearch}
          onClick={() => setShowSearch((v) => !v)}
        >
          {translate(lang, "searchInComic")}
        </button>

        <button
          type="button"
          className="icon-btn"
          aria-pressed={isFullscreen}
          onClick={() => void toggleFullscreen()}
        >
          {isFullscreen ? translate(lang, "exitFullscreen") : translate(lang, "fullscreen")}
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={() => setShowShortcuts(true)}
          aria-label={translate(lang, "shortcuts")}
        >
          ?
        </button>
      </header>

      {/* Bookmarks list popover */}
      {showBookmarks && (
        <aside className="bookmarks-popover" aria-label={translate(lang, "bookmarksList")}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong style={{ fontFamily: "var(--font-display)", textTransform: "uppercase" }}>
              {translate(lang, "bookmarksList")}
            </strong>
            <button type="button" className="chip" onClick={() => setShowBookmarks(false)}>
              {translate(lang, "close")}
            </button>
          </div>
          {bookmarks.length === 0 ? (
            <p style={{ margin: "0.25rem 0", color: "var(--text-secondary)", fontSize: "0.85rem" }}>
              {translate(lang, "noBookmarks")}
            </p>
          ) : (
            bookmarks.map((bm) => (
              <div key={bm.id} className="field-row">
                <button
                  type="button"
                  className="chip"
                  style={{ flex: 1, justifyContent: "flex-start" }}
                  onClick={() => {
                    goToPage(bm.pageIndex);
                    setShowBookmarks(false);
                  }}
                >
                  {bm.label || `Page ${bm.pageIndex + 1}`}
                </button>
                <button
                  type="button"
                  className="chip"
                  aria-label={translate(lang, "bookmarkRemove")}
                  onClick={() => {
                    if (isTauriRuntime()) {
                      void removeBookmark(comic.id, bm.pageIndex);
                    }
                    setBookmarks((prev) => prev.filter((x) => x.pageIndex !== bm.pageIndex));
                  }}
                >
                  ×
                </button>
              </div>
            ))
          )}
        </aside>
      )}

      {/* Guided Panel View control strip */}
      {guidedMode && !isTextDoc && (
        <div
          className="guided-bar"
          onPointerDown={(e) => e.stopPropagation()}
          role="toolbar"
          aria-label="Guided panel view controls"
        >
          <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.78rem" }}>
            {pagePanels.length > 0
              ? translate(lang, "guidedPanelIndicator", {
                  current: Math.min(activePanelIndex + 1, pagePanels.length),
                  total: pagePanels.length,
                })
              : "0 panels"}
          </span>
          <button
            type="button"
            className="chip"
            aria-pressed={guidedEditMode}
            onClick={() => setGuidedEditMode((v) => !v)}
          >
            {translate(lang, "guidedEdit")}
          </button>
          <button
            type="button"
            className="chip"
            onClick={() => void handleSaveGuidedPanels(buildGridPanelPreset(2, 2, direction))}
          >
            {translate(lang, "guidedPreset4")}
          </button>
          <button
            type="button"
            className="chip"
            onClick={() => void handleSaveGuidedPanels(buildGridPanelPreset(2, 3, direction))}
          >
            {translate(lang, "guidedPreset6")}
          </button>
          {guidedEditMode && (
            <>
              <button
                type="button"
                className="chip"
                onClick={() => setPagePanels([])}
              >
                {translate(lang, "guidedClear")}
              </button>
              <button
                type="button"
                className="chip active"
                onClick={() => {
                  void handleSaveGuidedPanels(pagePanels);
                  setGuidedEditMode(false);
                }}
              >
                {translate(lang, "guidedSave")}
              </button>
            </>
          )}
        </div>
      )}

      {/* Main viewport: EPUB/TXT vs Webtoon vs Single/Double Spread */}
      {isTextDoc ? (
        <TextReaderPane
          chapter={textChapter}
          loading={textLoading}
          error={pageError}
          lang={lang}
          onPrev={() => stepPage(-1)}
          onNext={() => stepPage(1)}
          onRetry={() => setRetryCounter((n) => n + 1)}
          onToggleHud={() => setHudVisible((v) => !v)}
        />
      ) : layout === "webtoon" ? (
        <div
          ref={webtoonRef}
          className="webtoon-scroller"
          onClick={() => setHudVisible((v) => !v)}
          onMouseMove={revealHud}
        >
          {webtoonPages.map((idx) => (
            <div key={idx} data-webtoon-page={idx} className="webtoon-page-slot">
              <div className={`reader-page-wrap paper-${paperStock}`} style={{ width: "100%" }}>
                <img
                  src={pageImageUrl(comic.id, idx, targetRenderWidth)}
                  alt={`Page ${idx + 1}`}
                  style={imgFilterStyle}
                  decoding="async"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCurrentPage(idx);
                    setHudVisible((v) => !v);
                  }}
                />
                {paperStock !== "raw" && (
                  <div className={`paper-overlay paper-overlay-${paperStock}`} aria-hidden="true" />
                )}
              </div>
            </div>
          ))}
          <div style={{ display: "flex", gap: "0.75rem", marginTop: "1rem" }}>
            <button
              type="button"
              className="btn"
              disabled={currentPage <= 0}
              onClick={(e) => {
                e.stopPropagation();
                goToPage(Math.max(0, currentPage - 5));
              }}
            >
              ↑ {translate(lang, "prevPage")}
            </button>
            <button
              type="button"
              className="btn btn-accent"
              disabled={currentPage >= totalPages - 1}
              onClick={(e) => {
                e.stopPropagation();
                goToPage(Math.min(totalPages - 1, currentPage + 5));
              }}
            >
              {translate(lang, "nextPage")} ↓
            </button>
          </div>
        </div>
      ) : (
        <div
          ref={stageRef}
          className={`reader-stage${zoom > 1.02 ? " zoomed" : ""}${isDragging ? " dragging" : ""}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          role="region"
          aria-label={`Reading ${comic.title}, page ${currentPage + 1} of ${totalPages}`}
        >
          {pageError ? (
            <div className="reader-error-card" role="alert">
              <h3>{translate(lang, "readerErrorTitle")}</h3>
              <p>{pageError}</p>
              <div style={{ display: "flex", gap: "0.5rem", justifyContent: "center" }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setPageError(null);
                    setRetryCounter((n) => n + 1);
                  }}
                >
                  {translate(lang, "readerRetry")}
                </button>
                <button type="button" className="btn" onClick={() => stepPage(1)}>
                  {translate(lang, "nextPage")}
                </button>
              </div>
            </div>
          ) : (
            (() => {
              const activePanel =
                guidedMode && !guidedEditMode ? pagePanels[activePanelIndex] : undefined;
              const guidedTf = activePanel ? computeGuidedPanelTransform(activePanel) : null;
              const groupTransform = guidedTf
                ? `scale(${guidedTf.scale}) translate3d(${guidedTf.translateXPercent}%, ${guidedTf.translateYPercent}%, 0)`
                : `translate3d(${pan.x + swipeOffset}px, ${pan.y}px, 0) scale(${zoom})`;

              return (
                <div
                  className={`reader-page-group${guidedMode ? " guided-motion" : ""}`}
                  style={{ transform: groupTransform }}
                >
                  {(guidedMode ? [currentPage] : visiblePages).map((idx) => (
                    <div
                      key={`${comic.id}-${idx}-${targetRenderWidth}-${retryCounter}`}
                      className={`reader-page-wrap paper-${paperStock}`}
                    >
                      <img
                        className={pageFitClass}
                        style={imgFilterStyle}
                        src={pageImageUrl(
                          comic.id,
                          idx,
                          comic.format === "pdf" ? targetRenderWidth : undefined,
                        )}
                        alt={`Page ${idx + 1} of ${totalPages}`}
                        decoding="async"
                        draggable={false}
                        onLoad={(e) => handleImageLoad(idx, e.currentTarget)}
                        onError={() =>
                          setPageError(
                            `Failed to load page ${idx + 1}. The image may be damaged.`,
                          )
                        }
                      />
                      {paperStock !== "raw" && (
                        <div
                          className={`paper-overlay paper-overlay-${paperStock}`}
                          aria-hidden="true"
                        />
                      )}
                      {guidedMode && idx === currentPage && (
                        <GuidedPanelOverlay
                          panels={pagePanels}
                          activePanelIndex={activePanelIndex}
                          editMode={guidedEditMode}
                          onAddPanel={(rect) =>
                            setPagePanels((prev) => [...prev, rect])
                          }
                          onRemovePanel={(rmIdx) =>
                            setPagePanels((prev) => prev.filter((_, i) => i !== rmIdx))
                          }
                          onSelectPanel={(selIdx) => setActivePanelIndex(selIdx)}
                        />
                      )}
                    </div>
                  ))}
                </div>
              );
            })()
          )}
        </div>
      )}

      {/* Corner thumb-arc menu for one-handed touchscreen ergonomics */}
      {!isTextDoc && (
        <ThumbArcMenu
          lang={lang}
          hudVisible={hudVisible}
          layout={layout}
          fitMode={fitMode}
          direction={direction}
          isBookmarked={isCurrentBookmarked}
          isFullscreen={isFullscreen}
          onCycleLayout={cycleLayout}
          onCycleFit={cycleFit}
          onToggleDirection={toggleDirection}
          onToggleBookmark={() => void toggleBookmark()}
          onToggleFullscreen={() => void toggleFullscreen()}
          onExit={onExit}
        />
      )}

      {/* Bottom filmstrip scrubber & progress bar */}
      <footer className={`reader-hud-bottom${hudVisible ? "" : " hidden"}`}>
        <Filmstrip
          comicId={comic.id}
          totalPages={totalPages}
          currentPage={currentPage}
          isTextDocument={isTextDoc}
          bookmarks={bookmarks}
          pageTicks={pageTicks}
          widePages={widePages}
          onJumpToPage={goToPage}
        />
      </footer>

      {showEffects && !isTextDoc && (
        <DisplayEffectsPopover
          lang={lang}
          paperStock={paperStock}
          adjustments={adjustments}
          onChangePaperStock={setPaperStock}
          onChangeAdjustments={setAdjustments}
          onClose={() => setShowEffects(false)}
        />
      )}

      {showSearch && (
        <SearchDrawer
          comicId={comic.id}
          totalPages={totalPages}
          lang={lang}
          onJumpToPage={(idx) => goToPage(idx)}
          onClose={() => setShowSearch(false)}
        />
      )}

      {showShortcuts && (
        <ShortcutsModal lang={lang} onClose={() => setShowShortcuts(false)} />
      )}
    </div>
  );
}
