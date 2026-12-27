import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  DEFAULT_IMAGE_ADJUSTMENTS,
  DEFAULT_SCAN_CLEANUP,
  type AppSettings,
  type BookmarkRecord,
  type ComicRecord,
  type EpubBookInfo,
  type EpubTheme,
  type FitMode,
  type ImageAdjustments,
  type PageTickRecord,
  type PaperStockMode,
  type ReaderLayout,
  type ReadingDirection,
  type ScanCleanupConfig,
  type ScanCleanupPreset,
  type TextChapterDto,
} from "../../types/panel";
import {
  addBookmark,
  deleteEpubHighlightDb,
  deletePageTick,
  getEpubBookInfo,
  getPageCropMargins,
  getSeriesDisplayPreset,
  getTextChapter,
  getWindowFullscreen,
  isTauriRuntime,
  listBookmarks,
  listEpubHighlightsDb,
  listPageTicks,
  pageImageUrl,
  pickSaveImagePath,
  preloadPages,
  removeBookmark,
  savePageAsImage,
  setComicCoverPage,
  setComicSpreadOffset,
  setSeriesDisplayPreset,
  setWindowFullscreen,
  updateReadingProgress,
  upsertEpubHighlightDb,
  upsertPageTick,
} from "../../lib/tauri";
import {
  buildImageFilterCss,
  buildScanCleanupMatrix,
  resolveEffectiveSpotColor,
  seriesCleanupKey,
} from "../../lib/imageEffects";
import { DisplayEffectsPopover } from "./DisplayEffectsPopover";
import { SearchDrawer } from "./SearchDrawer";
import {
  clampPanOffset,
  classifyTapZone,
  computeFittedPageSize,
  computePinchTransform,
  computePointZoomTransform,
  computeTargetRenderWidth,
  computeVisiblePages,
  computeWebtoonActivePage,
  computeWheelZoomFactor,
  evaluateSwipeGesture,
  horizontalActionToStep,
  stepPageIndex,
} from "../../lib/readerNavigation";
import { useProgressiveRender } from "../../lib/progressiveRender";
import { translate } from "../../i18n";
import { Filmstrip } from "./Filmstrip";
import { ShortcutsModal } from "./ShortcutsModal";
import { TextReaderPane, type TextReaderNavHandle } from "./TextReaderPane";
import { ThumbArcMenu } from "./ThumbArcMenu";
import {
  EpubAnnotationsDrawer,
  EpubTocDrawer,
  EpubTypographyDrawer,
} from "./EpubDrawers";
import {
  loadEpubHighlights,
  loadEpubTypography,
  saveEpubHighlights,
  saveEpubTypography,
  type EpubHighlight,
  type EpubHighlightColor,
  type EpubLayoutMode,
  type EpubTypography,
} from "../../lib/epubStore";

interface ReaderViewProps {
  comic: ComicRecord;
  settings: AppSettings;
  nextIssue?: { comic: ComicRecord; source: "arc" | "series" | "folder"; label: string } | null;
  onOpenNextIssue?: (next: ComicRecord) => void;
  onExit: () => void;
  onProgressUpdated: (updated: ComicRecord) => void;
  onChangeSettings?: (next: AppSettings) => void;
  onNotify: (message: string) => void;
}

interface ActivePointer {
  x: number;
  y: number;
}

const EPUB_THEME_ORDER: readonly EpubTheme[] = ["dark", "light", "sepia"];
const EPUB_LAYOUT_ORDER: readonly EpubLayoutMode[] = ["scroll", "paginated-1", "paginated-2"];

function isEpubTheme(val: unknown): val is EpubTheme {
  return val === "dark" || val === "light" || val === "sepia";
}

function readInitialEpubTheme(comicId: number, fallback?: EpubTheme): EpubTheme {
  try {
    const perBook = window.localStorage.getItem(`cbreader.epubTheme.${comicId}`);
    if (isEpubTheme(perBook)) return perBook;
    const global = window.localStorage.getItem("cbreader.epubTheme");
    if (isEpubTheme(global)) return global;
  } catch {
    // Ignore storage errors
  }
  return isEpubTheme(fallback) ? fallback : "dark";
}

export function ReaderView({
  comic,
  settings,
  nextIssue = null,
  onOpenNextIssue,
  onExit,
  onProgressUpdated,
  onChangeSettings,
  onNotify,
}: ReaderViewProps) {
  const isTextDoc = comic.format === "epub" || comic.format === "txt";
  const lang = settings.language;

  const [currentPage, setCurrentPage] = useState<number>(
    Math.max(0, Math.min(Math.max(0, comic.pageCount - 1), comic.currentPage)),
  );
  const [layout, setLayout] = useState<ReaderLayout>(settings.defaultLayout);
  const [fitMode, setFitMode] = useState<FitMode>(settings.defaultFitMode || "fit-screen");
  const [direction, setDirection] = useState<ReadingDirection>(
    comic.readingDirection || settings.defaultReadingDirection || "ltr",
  );
  const hudTopRef = useRef<HTMLElement>(null);
  const progressSeqRef = useRef(0);
  const [spreadOffset, setSpreadOffset] = useState<boolean>(Boolean(comic.spreadOffset));
  const [autoCrop, setAutoCrop] = useState<boolean>(false);
  const [cropMargins, setCropMargins] = useState<
    Record<number, { top: number; right: number; bottom: number; left: number }>
  >({});
  const [zoom, setZoom] = useState<number>(1);
  const [committedZoom, setCommittedZoom] = useState<number>(1);
  const [renderZoom, setRenderZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [swipeOffset, setSwipeOffset] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isPinching, setIsPinching] = useState(false);

  const [hudVisible, setHudVisible] = useState(false);
  const [pageMenu, setPageMenu] = useState<{ x: number; y: number; pageIndex: number } | null>(null);
  const [showProgressRing, setShowProgressRing] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("cbreader.showProgressRing") !== "false";
    } catch {
      return true;
    }
  });
  const [epubTheme, setEpubTheme] = useState<EpubTheme>(() =>
    readInitialEpubTheme(comic.id, settings.epubTheme),
  );
  const [epubTypography, setEpubTypography] = useState<EpubTypography>(() =>
    loadEpubTypography(comic.id),
  );
  const [epubBookInfo, setEpubBookInfo] = useState<EpubBookInfo | null>(null);
  const [epubHighlights, setEpubHighlights] = useState<EpubHighlight[]>(() =>
    loadEpubHighlights(comic.id),
  );
  const [showEpubToc, setShowEpubToc] = useState(false);
  const [showEpubTypography, setShowEpubTypography] = useState(false);
  const [showEpubNotes, setShowEpubNotes] = useState(false);
  const [epubNotesTab, setEpubNotesTab] = useState<"highlights" | "notes">("highlights");
  const [pendingFragment, setPendingFragment] = useState<string | null>(null);
  const [pendingHighlightJump, setPendingHighlightJump] = useState<{
    id: string;
    chapterIndex: number;
    nonce: number;
  } | null>(null);
  const [epubStartAtEnd, setEpubStartAtEnd] = useState(false);
  const [activeSearchHighlight, setActiveSearchHighlight] = useState<string>("");
  const [pendingSearchJump, setPendingSearchJump] = useState<{
    chapterIndex: number;
    matchIndex: number;
    nonce: number;
  } | null>(null);
  const textNavRef = useRef<TextReaderNavHandle | null>(null);
  const [navHistory, setNavHistory] = useState<{
    back: number[];
    forward: number[];
  }>({ back: [], forward: [] });

  useEffect(() => {
    setEpubTheme(readInitialEpubTheme(comic.id, settings.epubTheme));
    setEpubTypography(loadEpubTypography(comic.id));
    setEpubHighlights(loadEpubHighlights(comic.id));
    setNavHistory({ back: [], forward: [] });
    setPendingFragment(null);
    setPendingHighlightJump(null);
    setEpubStartAtEnd(false);
    setActiveSearchHighlight("");
    setPendingSearchJump(null);
    if (isTextDoc && isTauriRuntime()) {
      listEpubHighlightsDb(comic.id)
        .then((rows) => {
          if (rows.length > 0) {
            setEpubHighlights(
              rows.map((r) => ({
                id: r.id,
                comicId: r.comicId,
                chapterIndex: r.chapterIndex,
                chapterTitle: r.chapterTitle,
                text: r.text,
                color: (r.color as EpubHighlightColor) || "yellow",
                note: r.note,
                createdAt: r.createdAt,
              })),
            );
          } else {
            // One-time idempotent migration from localStorage to SQLite
            const local = loadEpubHighlights(comic.id);
            for (const h of local) {
              void upsertEpubHighlightDb(h).catch(() => {});
            }
          }
        })
        .catch(() => {});
    }
  }, [comic.id, isTextDoc, settings.epubTheme]);

  useEffect(() => {
    if (comic.format !== "epub" || !isTauriRuntime()) {
      setEpubBookInfo(null);
      return;
    }
    let active = true;
    getEpubBookInfo(comic.id)
      .then((info) => {
        if (active) setEpubBookInfo(info);
      })
      .catch(() => {
        if (active) setEpubBookInfo(null);
      });
    return () => {
      active = false;
    };
  }, [comic.format, comic.id]);

  const updateEpubTypography = useCallback(
    (next: EpubTypography) => {
      setEpubTypography(next);
      saveEpubTypography(comic.id, next);
    },
    [comic.id],
  );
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
  const [scanCleanup, setScanCleanup] = useState<ScanCleanupConfig>({
    ...DEFAULT_SCAN_CLEANUP,
  });
  const [showCleanupOriginal, setShowCleanupOriginal] = useState(false);

  const cleanupSeriesKey = useMemo(
    () => seriesCleanupKey(comic),
    [comic.id, comic.series],
  );

  useEffect(() => {
    setShowCleanupOriginal(false);
    if (isTextDoc || !isTauriRuntime()) {
      setScanCleanup({ ...DEFAULT_SCAN_CLEANUP });
      return;
    }
    let active = true;
    getSeriesDisplayPreset(cleanupSeriesKey)
      .then((rec) => {
        if (!active) return;
        if (rec) {
          const validPreset: ScanCleanupPreset =
            rec.cleanupPreset === "yellowed" ||
            rec.cleanupPreset === "faded" ||
            rec.cleanupPreset === "balanced"
              ? rec.cleanupPreset
              : "off";
          setScanCleanup({
            preset: validPreset,
            intensity: Math.max(0, Math.min(1, rec.cleanupIntensity)),
          });
        } else {
          setScanCleanup({ ...DEFAULT_SCAN_CLEANUP });
        }
      })
      .catch(() => {
        if (active) setScanCleanup({ ...DEFAULT_SCAN_CLEANUP });
      });
    return () => {
      active = false;
    };
  }, [cleanupSeriesKey, isTextDoc]);

  const handleChangeScanCleanup = useCallback(
    (next: ScanCleanupConfig) => {
      setScanCleanup(next);
      setShowCleanupOriginal(false);
      if (isTauriRuntime()) {
        void setSeriesDisplayPreset(cleanupSeriesKey, next.preset, next.intensity).catch(
          (err) => console.error("Failed to save scan cleanup preset:", err),
        );
      }
    },
    [cleanupSeriesKey],
  );
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [pageTicks, setPageTicks] = useState<PageTickRecord[]>([]);
  const [widePages, setWidePages] = useState<Set<number>>(() => new Set());
  const [pageError, setPageError] = useState<string | null>(null);
  const [retryCounter, setRetryCounter] = useState(0);

  // EPUB/TXT chapter state
  const [textChapter, setTextChapter] = useState<TextChapterDto | null>(null);
  const [textLoading, setTextLoading] = useState(false);

  // Viewport size & loaded natural image sizes for exact full-page fit & clamped pan
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  }));
  const [naturalSizes, setNaturalSizes] = useState<
    Record<number, { width: number; height: number }>
  >({});

  // Unified Pointer Events state machine (separates single taps from multi-touch pinch/pan)
  const pointersRef = useRef<Map<number, ActivePointer>>(new Map());
  const dragStartRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    panX: number;
    panY: number;
    time: number;
    moved: boolean;
  } | null>(null);
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    zoom: number;
    panX: number;
    panY: number;
  } | null>(null);
  const gestureSessionRef = useRef<{
    hadMultiTouch: boolean;
    hadDragOrPan: boolean;
    lastMultiTouchEndTime: number;
  }>({
    hadMultiTouch: false,
    hadDragOrPan: false,
    lastMultiTouchEndTime: 0,
  });
  const pendingTapTimerRef = useRef<number | null>(null);
  const wheelPinchSettleTimerRef = useRef<number | null>(null);
  const epubPinchAccumRef = useRef<number>(0);
  const wheelSwipeAccumRef = useRef<number>(0);
  const wheelSwipeYAccumRef = useRef<number>(0);
  const lastWheelTimeRef = useRef<number>(0);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const wheelCooldownRef = useRef<number>(0);
  const readerRootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const webtoonRef = useRef<HTMLDivElement>(null);
  const webtoonZoomAnchorRef = useRef<{
    pageIdx: number;
    fracX: number;
    fracY: number;
    relX: number;
    relY: number;
    appliedScrollTop: number;
    appliedScrollLeft: number;
  } | null>(null);
  const webtoonGestureAnchorRef = useRef<{
    pageIdx: number;
    fracX: number;
    fracY: number;
    relX: number;
    relY: number;
    appliedScrollTop: number;
    appliedScrollLeft: number;
  } | null>(null);
  const webtoonZoomingTimerRef = useRef<number | null>(null);
  const webtoonZoomingRef = useRef(false);
  const webtoonClickTimerRef = useRef<number | null>(null);
  const webtoonPendingScrollRef = useRef<{ pageIdx: number; aligned: boolean } | null>(null);
  const webtoonAlignTimerRef = useRef<number | null>(null);
  const prevLayoutRef = useRef<ReaderLayout | null>(null);

  const clearWebtoonPendingScroll = useCallback(() => {
    webtoonPendingScrollRef.current = null;
    if (webtoonAlignTimerRef.current !== null) {
      window.clearTimeout(webtoonAlignTimerRef.current);
      webtoonAlignTimerRef.current = null;
    }
    if (!webtoonZoomingRef.current && webtoonRef.current) {
      webtoonRef.current.style.overflowAnchor = "";
    }
  }, []);

  const alignWebtoonToPage = useCallback((pageIdx: number): boolean => {
    const el = webtoonRef.current;
    if (!el) return false;
    const slot = el.querySelector<HTMLElement>(`[data-webtoon-page="${pageIdx}"]`);
    if (!slot) return false;
    const containerRect = el.getBoundingClientRect();
    const slotRect = slot.getBoundingClientRect();
    el.style.overflowAnchor = "none";
    if (pageIdx === 0) {
      el.scrollTop = 0;
    } else {
      el.scrollTop = Math.max(0, el.scrollTop + (slotRect.top - containerRect.top));
    }
    el.scrollLeft = 0;

    if (webtoonAlignTimerRef.current !== null) {
      window.clearTimeout(webtoonAlignTimerRef.current);
    }
    webtoonAlignTimerRef.current = window.setTimeout(() => {
      webtoonAlignTimerRef.current = null;
      const pending = webtoonPendingScrollRef.current;
      const container = webtoonRef.current;
      if (!pending || !container) return;
      const imgs = container.querySelectorAll<HTMLImageElement>("[data-webtoon-page] img");
      let loadingAbove = false;
      imgs.forEach((img) => {
        const p = Number(img.closest("[data-webtoon-page]")?.getAttribute("data-webtoon-page"));
        if (Number.isFinite(p) && p <= pending.pageIdx && !img.complete) {
          loadingAbove = true;
        }
      });
      if (!loadingAbove) {
        webtoonPendingScrollRef.current = null;
        if (!webtoonZoomingRef.current) {
          container.style.overflowAnchor = "";
        }
      }
    }, 250);
    return true;
  }, []);

  const captureWebtoonZoomAnchor = useCallback(
    (_oldZoom: number, _newZoom: number, focusX?: number, focusY?: number) => {
      const el = webtoonRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const clientW = el.clientWidth || rect.width || window.innerWidth;
      const clientH = el.clientHeight || rect.height || window.innerHeight;
      const relX =
        focusX !== undefined && focusX !== 0
          ? focusX - rect.left
          : clientW / 2;
      const relY =
        focusY !== undefined && focusY !== 0
          ? focusY - rect.top
          : clientH / 2;

      const prev = webtoonGestureAnchorRef.current;
      const canReuse =
        prev !== null &&
        Math.abs(relX - prev.relX) <= 2 &&
        Math.abs(relY - prev.relY) <= 2 &&
        Math.abs(el.scrollTop - prev.appliedScrollTop) <= 4 &&
        Math.abs(el.scrollLeft - prev.appliedScrollLeft) <= 4;

      if (canReuse) {
        webtoonZoomAnchorRef.current = { ...prev };
      } else {
        const targetClientY = rect.top + relY;
        const slots = el.querySelectorAll<HTMLElement>("[data-webtoon-page]");
        let anchorSlot: HTMLElement | null = null;
        let bestDist = Infinity;
        slots.forEach((slot) => {
          const sr = slot.getBoundingClientRect();
          if (targetClientY >= sr.top && targetClientY <= sr.bottom) {
            anchorSlot = slot;
            bestDist = 0;
          } else if (bestDist > 0) {
            const d = Math.min(
              Math.abs(targetClientY - sr.top),
              Math.abs(targetClientY - sr.bottom),
            );
            if (d < bestDist) {
              bestDist = d;
              anchorSlot = slot;
            }
          }
        });

        const foundSlot = anchorSlot as HTMLElement | null;
        const pageIdx = foundSlot
          ? Number(foundSlot.getAttribute("data-webtoon-page"))
          : currentPage;
        const sr = foundSlot?.getBoundingClientRect();
        const fracY =
          sr && sr.height > 0 ? (targetClientY - sr.top) / sr.height : 0;
        const fracX =
          sr && sr.width > 0
            ? Math.max(0, Math.min(1, (rect.left + relX - sr.left) / sr.width))
            : 0.5;

        const nextAnchor = {
          pageIdx: Number.isFinite(pageIdx) ? pageIdx : currentPage,
          fracX,
          fracY,
          relX,
          relY,
          appliedScrollTop: el.scrollTop,
          appliedScrollLeft: el.scrollLeft,
        };
        webtoonGestureAnchorRef.current = nextAnchor;
        webtoonZoomAnchorRef.current = { ...nextAnchor };
      }

      webtoonZoomingRef.current = true;
      // Disable Chromium scroll anchoring while we manually restore scrollTop/scrollLeft
      el.style.overflowAnchor = "none";
      if (webtoonZoomingTimerRef.current !== null) {
        window.clearTimeout(webtoonZoomingTimerRef.current);
      }
      webtoonZoomingTimerRef.current = window.setTimeout(() => {
        webtoonZoomingRef.current = false;
        webtoonZoomingTimerRef.current = null;
        if (webtoonRef.current) {
          webtoonRef.current.style.overflowAnchor = "";
        }
      }, 160);
    },
    [currentPage],
  );

  // Restore exact vertical & horizontal anchor synchronously before paint when webtoon zooms
  useLayoutEffect(() => {
    if (layout !== "webtoon") return;
    const anchor = webtoonZoomAnchorRef.current;
    const el = webtoonRef.current;
    if (!anchor || !el) return;
    webtoonZoomAnchorRef.current = null;

    const slot = el.querySelector<HTMLElement>(`[data-webtoon-page="${anchor.pageIdx}"]`);
    if (slot) {
      const containerRect = el.getBoundingClientRect();
      const slotRect = slot.getBoundingClientRect();
      const desiredTopInViewport = anchor.relY - anchor.fracY * slotRect.height;
      const currentTopInViewport = slotRect.top - containerRect.top;
      el.scrollTop = Math.max(0, el.scrollTop + (currentTopInViewport - desiredTopInViewport));

      const clientW = el.clientWidth || containerRect.width || window.innerWidth;
      const maxScrollLeft = Math.max(0, slotRect.width - clientW);
      el.scrollLeft =
        slotRect.width <= clientW
          ? 0
          : Math.max(0, Math.min(maxScrollLeft, anchor.fracX * slotRect.width - anchor.relX));
    }

    if (webtoonGestureAnchorRef.current) {
      webtoonGestureAnchorRef.current.appliedScrollTop = el.scrollTop;
      webtoonGestureAnchorRef.current.appliedScrollLeft = el.scrollLeft;
    }
  }, [layout, zoom]);

  const totalPages = Math.max(1, comic.pageCount);

  // Commit layout zoom immediately when not actively pinching so Chromium rasterizes
  // the <img> directly from true native source pixels (zero stretched-bitmap blur).
  useEffect(() => {
    if (!isPinching) {
      setCommittedZoom(zoom);
    }
    const id = window.setTimeout(() => {
      setRenderZoom(zoom);
    }, 150);
    return () => window.clearTimeout(id);
  }, [isPinching, zoom]);

  useEffect(() => {
    const updateSize = () => {
      const el = stageRef.current;
      const rect = el?.getBoundingClientRect();
      if (el && rect && rect.width > 0 && rect.height > 0) {
        const cs = typeof window.getComputedStyle === "function" ? window.getComputedStyle(el) : null;
        const padH = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0;
        const padV = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 0;
        setStageSize({
          width: Math.max(120, rect.width - padH),
          height: Math.max(120, rect.height - padV),
        });
      } else {
        setStageSize({ width: window.innerWidth, height: window.innerHeight });
      }
    };
    updateSize();
    window.addEventListener("resize", updateSize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined" && stageRef.current) {
      ro = new ResizeObserver(updateSize);
      ro.observe(stageRef.current);
    }
    return () => {
      window.removeEventListener("resize", updateSize);
      ro?.disconnect();
    };
  }, [layout, isTextDoc]);

  useEffect(() => {
    return () => {
      if (pendingTapTimerRef.current !== null) {
        window.clearTimeout(pendingTapTimerRef.current);
      }
      if (wheelPinchSettleTimerRef.current !== null) {
        window.clearTimeout(wheelPinchSettleTimerRef.current);
      }
      if (webtoonZoomingTimerRef.current !== null) {
        window.clearTimeout(webtoonZoomingTimerRef.current);
      }
      if (webtoonClickTimerRef.current !== null) {
        window.clearTimeout(webtoonClickTimerRef.current);
      }
      if (webtoonAlignTimerRef.current !== null) {
        window.clearTimeout(webtoonAlignTimerRef.current);
      }
    };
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

  // Keep --hud-top-height synced with the actual rendered height of the top HUD bar
  // so popovers, drawers, and EPUB headings never overlap wrapped HUD rows (UI-01/02/03).
  useEffect(() => {
    const hud = hudTopRef.current;
    const root = readerRootRef.current;
    if (!hud || !root) return;
    const syncHeight = () => {
      const h = hud.offsetHeight;
      if (h > 0) {
        root.style.setProperty("--hud-top-height", `${h}px`);
      }
    };
    syncHeight();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(syncHeight);
    ro.observe(hud);
    return () => ro.disconnect();
  }, [hudVisible, isTextDoc, layout]);

  // Keep ReaderView fullscreen state in sync with TitleBar fullscreen button and OS resize
  useEffect(() => {
    const onCustomFs = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      if (typeof detail === "boolean") setIsFullscreen(detail);
    };
    window.addEventListener("panel:fullscreen-change", onCustomFs);
    const onWindowResize = () => {
      if (!isTauriRuntime()) return;
      getWindowFullscreen()
        .then(setIsFullscreen)
        .catch(() => {});
    };
    window.addEventListener("resize", onWindowResize);
    return () => {
      window.removeEventListener("panel:fullscreen-change", onCustomFs);
      window.removeEventListener("resize", onWindowResize);
    };
  }, []);

  // Always exit fullscreen when returning to the library
  useEffect(() => {
    return () => {
      window.dispatchEvent(new CustomEvent("panel:fullscreen-change", { detail: false }));
      if (isTauriRuntime()) {
        void setWindowFullscreen(false).catch(() => {});
      }
    };
  }, []);

  // Persist reading progress & warm next 3 pages off UI thread
  const targetRenderWidth = useMemo(() => {
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    return computeTargetRenderWidth(stageSize.width, renderZoom, dpr, layout);
  }, [stageSize.width, renderZoom, layout]);

  // Progressive PDF rendering: show a cheap preview while a large render rasterizes.
  const progressiveFullUrl =
    comic.format === "pdf" && !isTextDoc
      ? pageImageUrl(comic.id, currentPage, targetRenderWidth)
      : undefined;
  const progressive = useProgressiveRender(
    targetRenderWidth,
    comic.format === "pdf" && !isTextDoc,
    `${comic.id}-${currentPage}`,
    progressiveFullUrl,
  );
  const effectiveRenderWidth = comic.format === "pdf" ? progressive.renderWidth : undefined;

  useEffect(() => {
    setPageError(null);
    if (!isTauriRuntime()) return;
    if (!isTextDoc) {
      preloadPages(comic.id, currentPage, targetRenderWidth).catch(() => {});

      // Browser-side Image prefetch & decode so WebView2 has adjacent (and last) pages ready in GPU cache
      const prefetchIndices = new Set<number>();
      if (currentPage + 1 < totalPages) prefetchIndices.add(currentPage + 1);
      if (currentPage + 2 < totalPages) prefetchIndices.add(currentPage + 2);
      if (currentPage - 1 >= 0) prefetchIndices.add(currentPage - 1);
      if (currentPage <= 2 && totalPages > 1) prefetchIndices.add(totalPages - 1);

      const widthParam = comic.format === "pdf" ? targetRenderWidth : undefined;
      const prefetchedImgs: HTMLImageElement[] = [];
      for (const idx of prefetchIndices) {
        const img = new Image();
        img.decoding = "async";
        img.onload = () => {
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            setNaturalSizes((prev) => {
              const existing = prev[idx];
              if (
                existing &&
                existing.width === img.naturalWidth &&
                existing.height === img.naturalHeight
              ) {
                return prev;
              }
              return {
                ...prev,
                [idx]: { width: img.naturalWidth, height: img.naturalHeight },
              };
            });
            if (img.naturalWidth / img.naturalHeight > 1.25) {
              setWidePages((prev) => {
                if (prev.has(idx)) return prev;
                const next = new Set(prev);
                next.add(idx);
                return next;
              });
            }
          }
        };
        img.src = pageImageUrl(comic.id, idx, widthParam);
        img.decode?.().catch(() => {});
        prefetchedImgs.push(img);
      }
      return () => {
        for (const img of prefetchedImgs) {
          img.onload = null;
          img.src = "";
        }
      };
    }
  }, [comic.format, comic.id, comic.pageCount, currentPage, isTextDoc, onProgressUpdated, targetRenderWidth, totalPages]);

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
    () => computeVisiblePages(currentPage, totalPages, layout, direction, widePages, spreadOffset),
    [currentPage, totalPages, layout, direction, widePages, spreadOffset],
  );

  // Persist reading progress with sequence guard (decoupled from targetRenderWidth, EDGE-07).
  // In double-page spread mode, reaching the final page inside the visible spread counts as completed (DATA-10).
  const lastVisiblePage =
    visiblePages.length > 0 ? Math.max(...visiblePages) : currentPage;
  const effectiveProgressPage =
    !isTextDoc && totalPages > 0 && lastVisiblePage >= totalPages - 1
      ? totalPages - 1
      : currentPage;

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const seq = ++progressSeqRef.current;
    updateReadingProgress(comic.id, effectiveProgressPage, comic.pageCount)
      .then((updated) => {
        if (seq === progressSeqRef.current) {
          onProgressUpdated(updated);
        }
      })
      .catch(() => {});
  }, [comic.id, comic.pageCount, effectiveProgressPage, onProgressUpdated]);

  // Lazy-fetch conservative luminance-based crop margins when Auto-Crop is toggled on
  useEffect(() => {
    if (!autoCrop || isTextDoc || !isTauriRuntime()) return;
    for (const idx of visiblePages) {
      if (cropMargins[idx]) continue;
      void getPageCropMargins(comic.id, idx)
        .then((margins) => {
          setCropMargins((prev) => ({ ...prev, [idx]: margins }));
        })
        .catch(() => {});
    }
  }, [autoCrop, comic.id, cropMargins, isTextDoc, visiblePages]);

  // Compute exact fitted box per visible page so every page opens 100% visible in viewport
  const fittedPages = useMemo(() => {
    const isDouble = visiblePages.length === 2;
    return visiblePages.map((idx) => {
      const nat = naturalSizes[idx];
      const box = nat
        ? computeFittedPageSize(
            nat.width,
            nat.height,
            stageSize.width,
            stageSize.height,
            fitMode,
            isDouble,
          )
        : null;
      return { idx, box };
    });
  }, [fitMode, naturalSizes, stageSize.height, stageSize.width, visiblePages]);

  const contentBounds = useMemo(() => {
    let totalW = 0;
    let maxH = 0;
    for (const item of fittedPages) {
      if (item.box) {
        totalW += item.box.width;
        maxH = Math.max(maxH, item.box.height);
      }
    }
    if (fittedPages.length === 2 && totalW > 0) totalW += 8;
    return {
      width: totalW > 0 ? totalW : stageSize.width,
      height: maxH > 0 ? maxH : stageSize.height,
    };
  }, [fittedPages, stageSize.height, stageSize.width]);

  const resetTransform = useCallback(
    (preserveWebtoonAnchor = false) => {
      if (wheelPinchSettleTimerRef.current !== null) {
        window.clearTimeout(wheelPinchSettleTimerRef.current);
        wheelPinchSettleTimerRef.current = null;
      }
      if (
        preserveWebtoonAnchor &&
        layout === "webtoon" &&
        wheelStateRef.current.zoom > 1.001
      ) {
        captureWebtoonZoomAnchor(wheelStateRef.current.zoom, 1);
      } else {
        webtoonZoomAnchorRef.current = null;
        webtoonGestureAnchorRef.current = null;
      }
      wheelStateRef.current.zoom = 1;
      wheelStateRef.current.pan = { x: 0, y: 0 };
      setZoom(1);
      setCommittedZoom(1);
      setPan({ x: 0, y: 0 });
      setSwipeOffset(0);
      setIsPinching(false);
    },
    [captureWebtoonZoomAnchor, layout],
  );

  const goToPage = useCallback(
    (idx: number) => {
      const clamped = Math.max(0, Math.min(totalPages - 1, idx));
      setCurrentPage(clamped);
      resetTransform(false);
      if (layout === "webtoon") {
        webtoonPendingScrollRef.current = { pageIdx: clamped, aligned: false };
        if (alignWebtoonToPage(clamped) && webtoonPendingScrollRef.current) {
          webtoonPendingScrollRef.current.aligned = true;
        }
      }
    },
    [alignWebtoonToPage, layout, resetTransform, totalPages],
  );

  const stepPage = useCallback(
    (delta: 1 | -1) => {
      const next = stepPageIndex(currentPage, totalPages, delta, layout, widePages, spreadOffset);
      if (next !== currentPage) {
        goToPage(next);
      }
    },
    [
      currentPage,
      goToPage,
      layout,
      spreadOffset,
      totalPages,
      widePages,
    ],
  );

  const currentChapterTick = pageTicks.find(
    (t) => t.pageIndex === currentPage && t.kind === "chapter",
  );

  const handleToggleChapterTick = useCallback(async () => {
    if (currentChapterTick) {
      if (isTauriRuntime()) {
        await deletePageTick(comic.id, currentPage, "chapter").catch((err) => {
          onNotify(String(err));
        });
        const updated = await listPageTicks(comic.id).catch(() => pageTicks);
        setPageTicks(updated);
      } else {
        setPageTicks((prev) =>
          prev.filter((t) => !(t.pageIndex === currentPage && t.kind === "chapter")),
        );
      }
      onNotify(`Removed chapter tick on page ${currentPage + 1}`);
      return;
    }
    const title = `Chapter (Page ${currentPage + 1})`;
    if (isTauriRuntime()) {
      await upsertPageTick(comic.id, currentPage, title, "chapter").catch((err) => {
        onNotify(String(err));
      });
      const updated = await listPageTicks(comic.id).catch(() => pageTicks);
      setPageTicks(updated);
    } else {
      setPageTicks((prev) => [
        ...prev.filter((t) => !(t.pageIndex === currentPage && t.kind === "chapter")),
        { id: Date.now(), comicId: comic.id, pageIndex: currentPage, title, kind: "chapter" },
      ]);
    }
    onNotify(`Added chapter tick on page ${currentPage + 1}`);
  }, [comic.id, currentChapterTick, currentPage, onNotify, pageTicks]);

  const adjustZoom = useCallback(
    (factorOrValue: number, absolute = false, focusPoint?: { x: number; y: number }) => {
      if (wheelPinchSettleTimerRef.current !== null) {
        window.clearTimeout(wheelPinchSettleTimerRef.current);
        wheelPinchSettleTimerRef.current = null;
      }
      setIsPinching(false);
      const currentZoom = wheelStateRef.current.zoom;
      const currentPan = wheelStateRef.current.pan;
      const rawTarget = absolute ? factorOrValue : currentZoom * factorOrValue;
      const targetZoom = Math.max(1.0, Math.min(5.0, Number(rawTarget.toFixed(2))));

      if (layout === "webtoon") {
        captureWebtoonZoomAnchor(currentZoom, targetZoom, focusPoint?.x, focusPoint?.y);
        wheelStateRef.current.zoom = targetZoom <= 1.01 ? 1 : targetZoom;
        wheelStateRef.current.pan = { x: 0, y: 0 };
        setZoom(targetZoom <= 1.01 ? 1 : targetZoom);
        setCommittedZoom(targetZoom <= 1.01 ? 1 : targetZoom);
        setPan({ x: 0, y: 0 });
        return;
      }

      setFitMode("custom");
      const rect = stageRef.current?.getBoundingClientRect();
      const stageW = rect && rect.width > 0 ? rect.width : stageSize.width;
      const stageH = rect && rect.height > 0 ? rect.height : stageSize.height;
      const centerX = rect ? rect.left + stageW / 2 : stageW / 2;
      const centerY = rect ? rect.top + stageH / 2 : stageH / 2;

      if (targetZoom <= 1.01) {
        wheelStateRef.current.zoom = 1;
        wheelStateRef.current.pan = { x: 0, y: 0 };
        setFitMode("fit-screen");
        setZoom(1);
        setCommittedZoom(1);
        setPan({ x: 0, y: 0 });
        return;
      }

      if (focusPoint) {
        const res = computePointZoomTransform(
          focusPoint.x,
          focusPoint.y,
          currentZoom,
          targetZoom,
          currentPan.x,
          currentPan.y,
          centerX,
          centerY,
          contentBounds.width,
          contentBounds.height,
          stageW,
          stageH,
        );
        wheelStateRef.current.zoom = res.zoom;
        wheelStateRef.current.pan = res.pan;
        setZoom(res.zoom);
        setCommittedZoom(res.zoom);
        setPan(res.pan);
      } else {
        const clampedPan = clampPanOffset(
          currentPan.x,
          currentPan.y,
          contentBounds.width,
          contentBounds.height,
          stageW,
          stageH,
          targetZoom,
        );
        wheelStateRef.current.zoom = targetZoom;
        wheelStateRef.current.pan = clampedPan;
        setZoom(targetZoom);
        setCommittedZoom(targetZoom);
        setPan(clampedPan);
      }
    },
    [
      captureWebtoonZoomAnchor,
      contentBounds.height,
      contentBounds.width,
      layout,
      stageSize.height,
      stageSize.width,
    ],
  );

  const toggleFullscreen = useCallback(async () => {
    const next = !isFullscreen;
    setIsFullscreen(next);
    window.dispatchEvent(new CustomEvent("panel:fullscreen-change", { detail: next }));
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
    const bookmarkLabel = isTextDoc
      ? textChapter?.title?.trim()
        ? `Chapter ${currentPage + 1} · ${textChapter.title.trim()}`
        : `Chapter ${currentPage + 1}`
      : `Page ${currentPage + 1}`;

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
                label: bookmarkLabel,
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
        const added = await addBookmark(comic.id, currentPage, bookmarkLabel);
        setBookmarks((prev) =>
          [...prev.filter((b) => b.pageIndex !== currentPage), added].sort(
            (a, b) => a.pageIndex - b.pageIndex,
          ),
        );
      }
    } catch (err) {
      onNotify(String(err));
    }
  }, [comic.id, currentPage, isCurrentBookmarked, isTextDoc, onNotify, textChapter?.title]);

  const handleSaveCurrentPage = useCallback(async (pageOverride?: number) => {
    if (isTextDoc || !isTauriRuntime()) return;
    const targetPage = pageOverride ?? currentPage;
    try {
      const safeStem =
        comic.title
          .replace(/[^a-z0-9_-]+/gi, "_")
          .replace(/_+/g, "_")
          .replace(/^_|_$/g, "")
          .slice(0, 80) || "page";
      const defaultName = `${safeStem}_page_${String(targetPage + 1).padStart(3, "0")}.png`;
      const dest = await pickSaveImagePath(defaultName);
      if (!dest) return;
      await savePageAsImage(comic.id, targetPage, dest);
      onNotify(translate(lang, "savePageSuccess", { path: dest }));
    } catch (err) {
      onNotify(`Save failed: ${String(err)}`);
    }
  }, [comic.id, comic.title, currentPage, isTextDoc, lang, onNotify]);

  const handleSetCoverPage = useCallback(async (pageOverride?: number) => {
    if (isTextDoc || !isTauriRuntime()) return;
    const targetPage = pageOverride ?? currentPage;
    try {
      const normalized = targetPage > 0 ? targetPage : null;
      const updated = await setComicCoverPage(comic.id, normalized);
      onProgressUpdated(updated);
      onNotify(
        normalized !== null
          ? translate(lang, "coverUpdated", { page: normalized + 1 })
          : translate(lang, "coverResetDone"),
      );
    } catch (err) {
      onNotify(String(err));
    }
  }, [comic.id, currentPage, isTextDoc, lang, onNotify, onProgressUpdated]);

  const openPageContextMenu = useCallback(
    (e: React.MouseEvent, pageIndex: number) => {
      if (isTextDoc) return;
      e.preventDefault();
      e.stopPropagation();
      const menuW = 200;
      const menuH = 180;
      const maxX = Math.max(8, window.innerWidth - menuW - 8);
      const maxY = Math.max(8, window.innerHeight - menuH - 8);
      setPageMenu({
        x: Math.min(Math.max(8, e.clientX), maxX),
        y: Math.min(Math.max(8, e.clientY), maxY),
        pageIndex,
      });
    },
    [isTextDoc],
  );

  useEffect(() => {
    if (!pageMenu) return;
    const closeMenu = () => setPageMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeMenu();
      }
    };
    window.addEventListener("pointerdown", closeMenu);
    window.addEventListener("resize", closeMenu);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", closeMenu);
      window.removeEventListener("resize", closeMenu);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [pageMenu]);

  const cycleLayout = useCallback(() => {
    setLayout((prev) =>
      prev === "single" ? "double" : prev === "double" ? "webtoon" : "single",
    );
    resetTransform(false);
  }, [resetTransform]);

  const nextEpubTheme: EpubTheme =
    EPUB_THEME_ORDER[(EPUB_THEME_ORDER.indexOf(epubTheme) + 1) % EPUB_THEME_ORDER.length];

  const nextEpubLayout: EpubLayoutMode =
    EPUB_LAYOUT_ORDER[
      (EPUB_LAYOUT_ORDER.indexOf(epubTypography.layout) + 1) % EPUB_LAYOUT_ORDER.length
    ];

  const cycleEpubLayout = useCallback(() => {
    const idx = EPUB_LAYOUT_ORDER.indexOf(epubTypography.layout);
    const next = EPUB_LAYOUT_ORDER[(idx + 1) % EPUB_LAYOUT_ORDER.length];
    updateEpubTypography({ ...epubTypography, layout: next });
  }, [epubTypography, updateEpubTypography]);

  const handleEpubStep = useCallback(
    (delta: 1 | -1) => {
      if (
        isTextDoc &&
        epubTypography.layout !== "scroll" &&
        epubTypography.writingMode !== "vertical" &&
        textNavRef.current?.stepPage(delta)
      ) {
        return;
      }
      if (isTextDoc && delta === -1 && currentPage > 0) {
        setEpubStartAtEnd(true);
      } else {
        setEpubStartAtEnd(false);
      }
      stepPage(delta);
    },
    [currentPage, epubTypography.layout, epubTypography.writingMode, isTextDoc, stepPage],
  );

  const handleEpubPrevToEnd = useCallback(() => {
    if (currentPage > 0) {
      setEpubStartAtEnd(true);
      stepPage(-1);
    }
  }, [currentPage, stepPage]);

  const handleStartAtEndConsumed = useCallback(() => {
    setEpubStartAtEnd(false);
  }, []);

  const cycleEpubTheme = useCallback(() => {
    const idx = EPUB_THEME_ORDER.indexOf(epubTheme);
    const next = EPUB_THEME_ORDER[(idx + 1) % EPUB_THEME_ORDER.length];
    setEpubTheme(next);
    try {
      window.localStorage.setItem(`cbreader.epubTheme.${comic.id}`, next);
      window.localStorage.setItem("cbreader.epubTheme", next);
    } catch {
      // Ignore storage errors
    }
    if (onChangeSettings) {
      onChangeSettings({ ...settings, epubTheme: next });
    }
  }, [comic.id, epubTheme, onChangeSettings, settings]);

  const jumpEpubWithHistory = useCallback(
    (targetChapter: number, fragment?: string | null) => {
      setNavHistory((prev) => ({
        back: [...prev.back.slice(-19), currentPage],
        forward: [],
      }));
      setPendingFragment(fragment ?? null);
      goToPage(targetChapter);
    },
    [currentPage, goToPage],
  );

  const handleEpubHistoryBack = useCallback(() => {
    if (navHistory.back.length === 0) return;
    const target = navHistory.back[navHistory.back.length - 1];
    setNavHistory({
      back: navHistory.back.slice(0, -1),
      forward: [...navHistory.forward, currentPage],
    });
    goToPage(target);
  }, [currentPage, goToPage, navHistory]);

  const handleEpubHistoryForward = useCallback(() => {
    if (navHistory.forward.length === 0) return;
    const target = navHistory.forward[navHistory.forward.length - 1];
    setNavHistory({
      back: [...navHistory.back, currentPage],
      forward: navHistory.forward.slice(0, -1),
    });
    goToPage(target);
  }, [currentPage, goToPage, navHistory]);

  const handleAddEpubHighlight = useCallback(
    (text: string, color: EpubHighlightColor, note: string) => {
      const next: EpubHighlight[] = [
        ...epubHighlights,
        {
          id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          comicId: comic.id,
          chapterIndex: currentPage,
          chapterTitle: textChapter?.title ?? `Chapter ${currentPage + 1}`,
          text,
          color,
          note,
          createdAt: Date.now(),
        },
      ];
      setEpubHighlights(next);
      saveEpubHighlights(comic.id, next);
      if (isTauriRuntime()) {
        const added = next[next.length - 1];
        void upsertEpubHighlightDb(added).catch(() => {});
      }
      onNotify("Saved highlight");
    },
    [comic.id, currentPage, epubHighlights, onNotify, textChapter?.title],
  );

  const handleDeleteEpubHighlight = useCallback(
    (id: string) => {
      const next = epubHighlights.filter((h) => h.id !== id);
      setEpubHighlights(next);
      saveEpubHighlights(comic.id, next);
      if (isTauriRuntime()) {
        void deleteEpubHighlightDb(id).catch(() => {});
      }
    },
    [comic.id, epubHighlights],
  );

  const handleEditEpubHighlightNote = useCallback(
    (id: string, note: string) => {
      const next = epubHighlights.map((h) => (h.id === id ? { ...h, note } : h));
      setEpubHighlights(next);
      saveEpubHighlights(comic.id, next);
      if (isTauriRuntime()) {
        const updated = next.find((h) => h.id === id);
        if (updated) void upsertEpubHighlightDb(updated).catch(() => {});
      }
      onNotify("Updated highlight note");
    },
    [comic.id, epubHighlights, onNotify],
  );

  // Full keyboard navigation (Section 7 & Section 10)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setHudVisible(true);
        setShowSearch(true);
        return;
      }

      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        if (e.key === "Escape") {
          (e.target as HTMLElement).blur();
        }
        return;
      }

      if (e.key === "Escape") {
        e.preventDefault();
        if (showShortcuts) {
          setShowShortcuts(false);
        } else if (showEpubToc) {
          setShowEpubToc(false);
        } else if (showEpubTypography) {
          setShowEpubTypography(false);
        } else if (showEpubNotes) {
          setShowEpubNotes(false);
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

      // User-defined custom key bindings (checked before defaults; Escape stays reserved)
      const km = settings.customKeymap;
      if (km && Object.keys(km).length > 0) {
        const match = (action: string) => {
          const bound = km[action]?.trim();
          return Boolean(bound && (e.key === bound || e.key.toLowerCase() === bound.toLowerCase()));
        };
        if (match("nextPage")) {
          e.preventDefault();
          if (isTextDoc) handleEpubStep(1);
          else stepPage(1);
          return;
        }
        if (match("prevPage")) {
          e.preventDefault();
          if (isTextDoc) handleEpubStep(-1);
          else stepPage(-1);
          return;
        }
        if (match("bookmark")) {
          e.preventDefault();
          void toggleBookmark();
          return;
        }
        if (match("fullscreen")) {
          e.preventDefault();
          void toggleFullscreen();
          return;
        }
        if (match("toggleHud")) {
          e.preventDefault();
          setHudVisible((v) => !v);
          return;
        }
      }

      if (e.code === "NumpadAdd" && e.key !== "+") {
        e.preventDefault();
        if (isTextDoc) {
          updateEpubTypography({
            ...epubTypography,
            fontSizePx: Math.max(14, Math.min(32, epubTypography.fontSizePx + 2)),
          });
        } else {
          adjustZoom(1.2);
        }
        return;
      }
      if (e.code === "NumpadSubtract" && e.key !== "-") {
        e.preventDefault();
        if (isTextDoc) {
          updateEpubTypography({
            ...epubTypography,
            fontSizePx: Math.max(14, Math.min(32, epubTypography.fontSizePx - 2)),
          });
        } else {
          adjustZoom(1 / 1.2);
        }
        return;
      }
      if (e.code === "Numpad0" && e.key !== "0") {
        e.preventDefault();
        if (isTextDoc) {
          updateEpubTypography({
            ...epubTypography,
            fontSizePx: 18,
          });
        } else {
          setFitMode("fit-screen");
          resetTransform(true);
        }
        return;
      }

      switch (e.key) {
        case "ArrowRight":
          e.preventDefault();
          if (isTextDoc) {
            handleEpubStep(horizontalActionToStep("right", direction));
          } else {
            stepPage(horizontalActionToStep("right", direction));
          }
          break;
        case "ArrowLeft":
          e.preventDefault();
          if (isTextDoc) {
            handleEpubStep(horizontalActionToStep("left", direction));
          } else {
            stepPage(horizontalActionToStep("left", direction));
          }
          break;
        case "PageDown":
        case " ":
          if (isTextDoc || layout !== "webtoon") {
            e.preventDefault();
            const d: 1 | -1 = e.key === " " && e.shiftKey ? -1 : 1;
            if (isTextDoc) handleEpubStep(d);
            else stepPage(d);
          }
          break;
        case "PageUp":
          if (isTextDoc || layout !== "webtoon") {
            e.preventDefault();
            if (isTextDoc) handleEpubStep(-1);
            else stepPage(-1);
          }
          break;
        case "Home":
          e.preventDefault();
          if (
            isTextDoc &&
            epubTypography.layout !== "scroll" &&
            epubTypography.writingMode !== "vertical" &&
            textNavRef.current?.goFirst()
          ) {
            break;
          }
          setEpubStartAtEnd(false);
          goToPage(0);
          break;
        case "End":
          e.preventDefault();
          if (
            isTextDoc &&
            epubTypography.layout !== "scroll" &&
            epubTypography.writingMode !== "vertical" &&
            textNavRef.current?.goLast()
          ) {
            break;
          }
          setEpubStartAtEnd(false);
          goToPage(Math.max(0, totalPages - 1));
          break;
        case "t":
        case "T":
          if (isTextDoc) {
            e.preventDefault();
            cycleEpubTheme();
          }
          break;
        case "l":
        case "L":
          if (isTextDoc) {
            e.preventDefault();
            cycleEpubLayout();
          }
          break;
        case "o":
        case "O":
          if (isTextDoc) {
            e.preventDefault();
            setHudVisible(true);
            setShowEpubToc((v) => !v);
          }
          break;
        case "+":
        case "=":
          e.preventDefault();
          if (isTextDoc) {
            updateEpubTypography({
              ...epubTypography,
              fontSizePx: Math.max(14, Math.min(32, epubTypography.fontSizePx + 2)),
            });
          } else {
            adjustZoom(1.2);
          }
          break;
        case "-":
        case "_":
          e.preventDefault();
          if (isTextDoc) {
            updateEpubTypography({
              ...epubTypography,
              fontSizePx: Math.max(14, Math.min(32, epubTypography.fontSizePx - 2)),
            });
          } else {
            adjustZoom(1 / 1.2);
          }
          break;
        case "0":
          e.preventDefault();
          if (isTextDoc) {
            updateEpubTypography({
              ...epubTypography,
              fontSizePx: 18,
            });
          } else {
            setFitMode("fit-screen");
            resetTransform(true);
          }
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
    cycleEpubLayout,
    cycleEpubTheme,
    direction,
    epubTypography,
    goToPage,
    handleEpubStep,
    isFullscreen,
    isTextDoc,
    layout,
    onExit,
    resetTransform,
    showBookmarks,
    showEffects,
    showEpubNotes,
    showEpubToc,
    showEpubTypography,
    showSearch,
    showShortcuts,
    stepPage,
    toggleBookmark,
    toggleFullscreen,
    totalPages,
    updateEpubTypography,
  ]);

  // Unified Pointer Events (touch + mouse share one non-conflicting gesture state machine)
  const cancelPendingTap = () => {
    if (pendingTapTimerRef.current !== null) {
      window.clearTimeout(pendingTapTimerRef.current);
      pendingTapTimerRef.current = null;
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Support mouse Back (3) and Forward (4) side buttons for effortless page turning
    if (e.pointerType === "mouse") {
      if (e.button === 3) {
        e.preventDefault();
        if (isTextDoc) handleEpubStep(-1);
        else stepPage(-1);
        return;
      }
      if (e.button === 4) {
        e.preventDefault();
        if (isTextDoc) handleEpubStep(1);
        else stepPage(1);
        return;
      }
      // Allow primary button (0) or middle button (1) when zoomed for drag-panning
      if (e.button === 1 && zoom > 1.02) {
        e.preventDefault();
      } else if (e.button !== 0) {
        return;
      }
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic PointerEvent in tests without pointer capture target
    }

    const wasEmpty = pointersRef.current.size === 0;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (wasEmpty) {
      gestureSessionRef.current.hadMultiTouch = false;
      gestureSessionRef.current.hadDragOrPan = false;
    }

    if (pointersRef.current.size >= 2) {
      // Multi-touch started -> cancel any pending tap immediately so pinch never flips pages
      cancelPendingTap();
      lastTapRef.current = null;
      gestureSessionRef.current.hadMultiTouch = true;
      gestureSessionRef.current.hadDragOrPan = true;

      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      pinchStartRef.current = {
        dist: Math.max(10, dist),
        midX: (p1.x + p2.x) / 2,
        midY: (p1.y + p2.y) / 2,
        zoom: wheelStateRef.current.zoom,
        panX: wheelStateRef.current.pan.x,
        panY: wheelStateRef.current.pan.y,
      };
      dragStartRef.current = null;
      setSwipeOffset(0);
      setIsDragging(true);
      setIsPinching(true);
    } else if (pointersRef.current.size === 1) {
      dragStartRef.current = {
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        panX: wheelStateRef.current.pan.x,
        panY: wheelStateRef.current.pan.y,
        time: performance.now(),
        moved: false,
      };
      setIsDragging(wheelStateRef.current.zoom > 1.02);
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Two-finger midpoint-anchored pinch-to-zoom + simultaneous two-finger pan
    if (pointersRef.current.size >= 2 && pinchStartRef.current) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2;

      const rect = stageRef.current?.getBoundingClientRect();
      const stageW = rect && rect.width > 0 ? rect.width : stageSize.width;
      const stageH = rect && rect.height > 0 ? rect.height : stageSize.height;
      const centerX = rect ? rect.left + stageW / 2 : stageW / 2;
      const centerY = rect ? rect.top + stageH / 2 : stageH / 2;

      const next = computePinchTransform({
        startDist: pinchStartRef.current.dist,
        currentDist: dist,
        startMidX: pinchStartRef.current.midX,
        startMidY: pinchStartRef.current.midY,
        currentMidX: midX,
        currentMidY: midY,
        startZoom: pinchStartRef.current.zoom,
        startPanX: pinchStartRef.current.panX,
        startPanY: pinchStartRef.current.panY,
        viewportCenterX: centerX,
        viewportCenterY: centerY,
        contentWidth: contentBounds.width,
        contentHeight: contentBounds.height,
        viewportWidth: stageW,
        viewportHeight: stageH,
      });

      wheelStateRef.current.zoom = next.zoom;
      wheelStateRef.current.pan = next.pan;
      setFitMode("custom");
      setZoom(next.zoom);
      setPan(next.pan);
      return;
    }

    const start = dragStartRef.current;
    if (!start || start.pointerId !== e.pointerId || pointersRef.current.size !== 1) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.hypot(dx, dy) > 10) {
      start.moved = true;
      gestureSessionRef.current.hadDragOrPan = true;
      cancelPendingTap();
    }

    if (wheelStateRef.current.zoom > 1.02) {
      const rect = stageRef.current?.getBoundingClientRect();
      const stageW = rect && rect.width > 0 ? rect.width : stageSize.width;
      const stageH = rect && rect.height > 0 ? rect.height : stageSize.height;
      const nextPan = clampPanOffset(
        start.panX + dx,
        start.panY + dy,
        contentBounds.width,
        contentBounds.height,
        stageW,
        stageH,
        wheelStateRef.current.zoom,
      );
      wheelStateRef.current.pan = nextPan;
      setPan(nextPan);
    } else if (start.moved && !gestureSessionRef.current.hadMultiTouch) {
      setSwipeOffset(dx);
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const wasMultiTouch = pointersRef.current.size >= 2;
    pointersRef.current.delete(e.pointerId);

    // Seamless handoff from 2-finger pinch -> 1-finger pan without jumping
    if (wasMultiTouch && pointersRef.current.size === 1) {
      pinchStartRef.current = null;
      setIsPinching(false);
      const liveZoom = wheelStateRef.current.zoom;
      setCommittedZoom(liveZoom);
      const [remId, remPos] = Array.from(pointersRef.current.entries())[0];
      if (liveZoom > 1.02) {
        dragStartRef.current = {
          pointerId: remId,
          x: remPos.x,
          y: remPos.y,
          panX: wheelStateRef.current.pan.x,
          panY: wheelStateRef.current.pan.y,
          time: performance.now(),
          moved: true,
        };
      } else {
        dragStartRef.current = null;
      }
      return;
    }

    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null;
      setIsPinching(false);
    }

    if (pointersRef.current.size > 0) {
      return;
    }

    // All pointers lifted
    setIsDragging(false);
    setIsPinching(false);
    const liveZoom = wheelStateRef.current.zoom;
    const settledZoom = liveZoom < 1.01 ? 1 : liveZoom;
    if (settledZoom === 1) {
      if (fitMode === "custom") {
        setFitMode("fit-screen");
      }
      wheelStateRef.current.zoom = 1;
      wheelStateRef.current.pan = { x: 0, y: 0 };
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
    setCommittedZoom(settledZoom);
    const now = performance.now();

    if (gestureSessionRef.current.hadMultiTouch) {
      gestureSessionRef.current.lastMultiTouchEndTime = now;
      gestureSessionRef.current.hadMultiTouch = false;
      gestureSessionRef.current.hadDragOrPan = false;
      dragStartRef.current = null;
      setSwipeOffset(0);
      return;
    }

    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const elapsed = now - start.time;

    // 1. Single-finger swipe with inertial momentum (only when unzoomed and not post-pinch)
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

    // 2. Ignore taps right after a multi-touch session or after any drag/pan
    if (
      start.moved ||
      gestureSessionRef.current.hadDragOrPan ||
      now - gestureSessionRef.current.lastMultiTouchEndTime < 260
    ) {
      return;
    }

    const rect = stageRef.current?.getBoundingClientRect();
    const localX = rect ? e.clientX - rect.left : e.clientX;
    const width = rect && rect.width > 0 ? rect.width : stageSize.width;
    const zone = classifyTapZone(localX, width, settings.tapZoneMode ?? "standard");

    // Rapid mouse clicks on left/right edge zones should turn pages cleanly, even when zoomed in
    if (e.pointerType === "mouse" && zone !== "center") {
      lastTapRef.current = null;
      stepPage(horizontalActionToStep(zone, direction));
      return;
    }

    // 3. Double-tap zoom focused on tapped point
    const prevTap = lastTapRef.current;
    if (
      prevTap &&
      now - prevTap.time < 260 &&
      Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 36
    ) {
      cancelPendingTap();
      lastTapRef.current = null;
      if (zoom > 1.05) {
        setFitMode("fit-screen");
        resetTransform();
      } else {
        adjustZoom(2.2, true, { x: e.clientX, y: e.clientY });
      }
      return;
    }
    lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };

    const runSingleTapAction = () => {
      pendingTapTimerRef.current = null;
      if (zone === "center") {
        setHudVisible((v) => !v);
      } else {
        // Turn pages on clean left/right edge tap regardless of zoom level
        stepPage(horizontalActionToStep(zone, direction));
      }
    };

    if (e.pointerType === "mouse") {
      runSingleTapAction();
    } else {
      // Short touch disambiguation window so double-tap near edges never turns the page first
      cancelPendingTap();
      pendingTapTimerRef.current = window.setTimeout(runSingleTapAction, 220);
    }
  };

  // Keep latest values in a ref so the native non-passive wheel listener stays mounted
  // and intercepts Windows Precision Touchpad pinch-to-zoom (ctrlKey + wheel) cleanly.
  const wheelStateRef = useRef({
    zoom,
    pan,
    layout,
    isTextDoc,
    epubTypography,
    updateEpubTypography,
    direction,
    contentBounds,
    stageSize,
    stepPage,
    captureWebtoonZoomAnchor,
  });
  // Keep zoom & pan authoritative in wheelStateRef so mid-gesture React renders
  // never overwrite synchronous 120Hz trackpad pinch / pan deltas with stale state.
  wheelStateRef.current.layout = layout;
  wheelStateRef.current.isTextDoc = isTextDoc;
  wheelStateRef.current.epubTypography = epubTypography;
  wheelStateRef.current.updateEpubTypography = updateEpubTypography;
  wheelStateRef.current.direction = direction;
  wheelStateRef.current.contentBounds = contentBounds;
  wheelStateRef.current.stageSize = stageSize;
  wheelStateRef.current.stepPage = stepPage;
  wheelStateRef.current.captureWebtoonZoomAnchor = captureWebtoonZoomAnchor;

  useEffect(() => {
    const applyPinchFactor = (factor: number, clientX: number, clientY: number) => {
      const st = wheelStateRef.current;
      if (st.isTextDoc || factor === 1 || !Number.isFinite(factor)) return;

      if (st.layout === "webtoon") {
        const targetZoom = Math.max(1.0, Math.min(5.0, st.zoom * factor));
        st.captureWebtoonZoomAnchor(st.zoom, targetZoom, clientX, clientY);
        st.zoom = targetZoom;
        st.pan = { x: 0, y: 0 };
        setIsPinching(true);
        setZoom(targetZoom);

        if (wheelPinchSettleTimerRef.current !== null) {
          window.clearTimeout(wheelPinchSettleTimerRef.current);
        }
        wheelPinchSettleTimerRef.current = window.setTimeout(() => {
          wheelPinchSettleTimerRef.current = null;
          const finalZoom = wheelStateRef.current.zoom < 1.01 ? 1 : wheelStateRef.current.zoom;
          if (finalZoom === 1) {
            wheelStateRef.current.captureWebtoonZoomAnchor(
              wheelStateRef.current.zoom,
              1,
              clientX,
              clientY,
            );
            wheelStateRef.current.zoom = 1;
            setZoom(1);
          }
          setIsPinching(false);
          setCommittedZoom(finalZoom);
        }, 110);
        return;
      }

      const rect = stageRef.current?.getBoundingClientRect();
      const stageW = rect && rect.width > 0 ? rect.width : st.stageSize.width;
      const stageH = rect && rect.height > 0 ? rect.height : st.stageSize.height;
      const centerX = rect ? rect.left + stageW / 2 : stageW / 2;
      const centerY = rect ? rect.top + stageH / 2 : stageH / 2;
      const focusX = clientX === 0 && clientY === 0 ? centerX : clientX;
      const focusY = clientX === 0 && clientY === 0 ? centerY : clientY;

      const targetZoom = Math.max(1.0, Math.min(5.0, st.zoom * factor));
      const next = computePointZoomTransform(
        focusX,
        focusY,
        st.zoom,
        targetZoom,
        st.pan.x,
        st.pan.y,
        centerX,
        centerY,
        st.contentBounds.width,
        st.contentBounds.height,
        stageW,
        stageH,
      );

      // Update ref synchronously so high-frequency 120Hz trackpad pinch events never drop deltas
      st.zoom = next.zoom;
      st.pan = next.pan;
      setFitMode(next.zoom <= 1.0 ? "fit-screen" : "custom");
      setIsPinching(true);
      setZoom(next.zoom);
      setPan(next.pan);

      if (wheelPinchSettleTimerRef.current !== null) {
        window.clearTimeout(wheelPinchSettleTimerRef.current);
      }
      wheelPinchSettleTimerRef.current = window.setTimeout(() => {
        wheelPinchSettleTimerRef.current = null;
        const finalZoom = wheelStateRef.current.zoom < 1.01 ? 1 : wheelStateRef.current.zoom;
        if (finalZoom === 1) {
          wheelStateRef.current.zoom = 1;
          wheelStateRef.current.pan = { x: 0, y: 0 };
          setFitMode("fit-screen");
          setZoom(1);
          setPan({ x: 0, y: 0 });
        }
        setIsPinching(false);
        setCommittedZoom(finalZoom);
      }, 110);
    };

    const onNativeWheel = (e: WheelEvent) => {
      const st = wheelStateRef.current;
      const targetEl = e.target instanceof Element ? e.target : null;
      const isOverModalOrDrawer = Boolean(
        targetEl?.closest(".modal-backdrop, .search-drawer, .bookmarks-popover, .epub-drawer"),
      );
      const isOverScrollableChrome = Boolean(
        targetEl?.closest(
          ".app-titlebar, .modal-backdrop, .search-drawer, .bookmarks-popover, .epub-drawer, .reader-hud-bottom, .reader-hud-top, .guided-bar",
        ),
      );

      // 1. Trackpad pinch-to-zoom & Mouse Ctrl+Wheel (capture on window so WebView2 never zooms UI chrome)
      if (e.ctrlKey) {
        e.preventDefault();
        if (isOverModalOrDrawer) return;
        const primaryDelta = e.deltaY !== 0 ? e.deltaY : e.deltaZ;
        if (st.isTextDoc) {
          const pxDelta =
            e.deltaMode === 1 ? primaryDelta * 32 : e.deltaMode === 2 ? primaryDelta * 400 : primaryDelta;
          epubPinchAccumRef.current += pxDelta;
          const threshold = 24;
          if (Math.abs(epubPinchAccumRef.current) >= threshold) {
            const steps = Math.trunc(epubPinchAccumRef.current / threshold);
            epubPinchAccumRef.current -= steps * threshold;
            const nextSize = Math.max(14, Math.min(32, st.epubTypography.fontSizePx - steps));
            if (nextSize !== st.epubTypography.fontSizePx) {
              st.epubTypography = { ...st.epubTypography, fontSizePx: nextSize };
              st.updateEpubTypography(st.epubTypography);
            }
          }
          return;
        }
        const factor = computeWheelZoomFactor(primaryDelta, e.deltaMode);
        applyPinchFactor(factor, e.clientX, e.clientY);
        return;
      }

      // Let modals, drawers, popovers, and the filmstrip handle their own scrolling natively
      if (isOverScrollableChrome || st.layout === "webtoon" || st.isTextDoc) return;

      const scaleMult = e.deltaMode === 1 ? 28 : e.deltaMode === 2 ? 400 : 1;
      const rawDx = e.deltaX * scaleMult;
      const rawDy = e.deltaY * scaleMult;

      // 2. When zoomed in, trackpad two-finger scroll & mouse wheel (or Shift+Wheel) pan smoothly in 2D
      if (st.zoom > 1.02) {
        e.preventDefault();
        const rect = stageRef.current?.getBoundingClientRect();
        const stageW = rect && rect.width > 0 ? rect.width : st.stageSize.width;
        const stageH = rect && rect.height > 0 ? rect.height : st.stageSize.height;

        const panDx = e.shiftKey && rawDx === 0 ? -rawDy : -rawDx;
        const panDy = e.shiftKey && rawDx === 0 ? 0 : -rawDy;
        const nextPan = clampPanOffset(
          st.pan.x + panDx,
          st.pan.y + panDy,
          st.contentBounds.width,
          st.contentBounds.height,
          stageW,
          stageH,
          st.zoom,
        );

        st.pan = nextPan;
        setPan(nextPan);
        return;
      }

      // 3. At 1x full-page view: trackpad horizontal/vertical two-finger gestures or mouse wheel flip pages
      e.preventDefault();
      const now = performance.now();
      if (now - lastWheelTimeRef.current > 180) {
        wheelSwipeAccumRef.current = 0;
        wheelSwipeYAccumRef.current = 0;
      }
      lastWheelTimeRef.current = now;

      // Trackpad two-finger horizontal swipe (supports smooth 120Hz sub-4px Precision Touchpad ticks)
      if (Math.abs(rawDx) > Math.abs(rawDy) && Math.abs(rawDx) > 0.5) {
        wheelSwipeYAccumRef.current = 0;
        if (now - wheelCooldownRef.current < 420) {
          wheelSwipeAccumRef.current = 0;
          return;
        }
        wheelSwipeAccumRef.current += rawDx;
        if (Math.abs(wheelSwipeAccumRef.current) >= 44) {
          const side: "left" | "right" = wheelSwipeAccumRef.current > 0 ? "right" : "left";
          wheelSwipeAccumRef.current = 0;
          wheelCooldownRef.current = now;
          st.stepPage(horizontalActionToStep(side, st.direction));
        }
        return;
      }

      wheelSwipeAccumRef.current = 0;
      const isDiscreteMouseNotch =
        e.deltaMode === 1 || (e.deltaMode === 0 && rawDx === 0 && Math.abs(rawDy) >= 80);
      const yCooldown = isDiscreteMouseNotch ? 110 : 360;
      if (now - wheelCooldownRef.current < yCooldown) {
        wheelSwipeYAccumRef.current = 0;
        return;
      }
      if (Math.abs(rawDy) < 0.5) return;
      wheelSwipeYAccumRef.current += rawDy;
      if (Math.abs(wheelSwipeYAccumRef.current) >= 44) {
        const dir = wheelSwipeYAccumRef.current > 0 ? 1 : -1;
        wheelSwipeYAccumRef.current = 0;
        wheelCooldownRef.current = now;
        st.stepPage(dir);
      }
    };

    // WebKit/Safari trackpad pinch events (future macOS parity, no-op on Windows WebView2)
    let lastGestureScale = 1;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      lastGestureScale = (e as unknown as { scale?: number }).scale ?? 1;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const ge = e as unknown as { scale?: number; clientX?: number; clientY?: number };
      const scale = ge.scale ?? 1;
      if (lastGestureScale > 0 && scale > 0) {
        applyPinchFactor(scale / lastGestureScale, ge.clientX ?? 0, ge.clientY ?? 0);
      }
      lastGestureScale = scale;
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      lastGestureScale = 1;
    };

    window.addEventListener("wheel", onNativeWheel, { passive: false, capture: true });
    window.addEventListener("gesturestart", onGestureStart, { passive: false });
    window.addEventListener("gesturechange", onGestureChange, { passive: false });
    window.addEventListener("gestureend", onGestureEnd, { passive: false });
    return () => {
      window.removeEventListener("wheel", onNativeWheel, { capture: true });
      window.removeEventListener("gesturestart", onGestureStart);
      window.removeEventListener("gesturechange", onGestureChange);
      window.removeEventListener("gestureend", onGestureEnd);
      if (wheelPinchSettleTimerRef.current !== null) {
        window.clearTimeout(wheelPinchSettleTimerRef.current);
        wheelPinchSettleTimerRef.current = null;
      }
    };
  }, []);

  // Capture natural dimensions for exact fit-to-screen scaling & auto wide-spread detection
  const handleImageLoad = (pageIdx: number, imgEl: HTMLImageElement) => {
    if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
      setNaturalSizes((prev) => {
        const existing = prev[pageIdx];
        if (
          existing &&
          existing.width === imgEl.naturalWidth &&
          existing.height === imgEl.naturalHeight
        ) {
          return prev;
        }
        return {
          ...prev,
          [pageIdx]: { width: imgEl.naturalWidth, height: imgEl.naturalHeight },
        };
      });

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

  // Seamlessly land on the exact current page when entering webtoon mode or jumping outside the window
  useLayoutEffect(() => {
    const prevLayout = prevLayoutRef.current;
    prevLayoutRef.current = layout;

    if (layout !== "webtoon") {
      clearWebtoonPendingScroll();
      return;
    }

    if (prevLayout !== "webtoon") {
      webtoonPendingScrollRef.current = { pageIdx: currentPage, aligned: false };
    }

    const pending = webtoonPendingScrollRef.current;
    if (pending && alignWebtoonToPage(pending.pageIdx)) {
      pending.aligned = true;
    }
  }, [alignWebtoonToPage, clearWebtoonPendingScroll, currentPage, layout, webtoonWindowEnd, webtoonWindowStart]);

  const handleWebtoonImageLoad = useCallback(
    (pageIdx: number, imgEl: HTMLImageElement) => {
      handleImageLoad(pageIdx, imgEl);
      const pending = webtoonPendingScrollRef.current;
      if (pending && pageIdx <= pending.pageIdx) {
        alignWebtoonToPage(pending.pageIdx);
      }
    },
    [alignWebtoonToPage, handleImageLoad],
  );

  const effectiveSpot = resolveEffectiveSpotColor(comic.coverAccent, settings);
  const spotStyle = effectiveSpot
    ? ({ "--spot-color": effectiveSpot } as CSSProperties)
    : undefined;
  const cleanupMatrix = useMemo(
    () => (showCleanupOriginal ? null : buildScanCleanupMatrix(scanCleanup)),
    [scanCleanup, showCleanupOriginal],
  );
  const cleanupFilterId = cleanupMatrix ? "panel-scan-cleanup" : null;
  const pageFilterCss = useMemo(
    () => buildImageFilterCss(paperStock, adjustments, cleanupFilterId),
    [paperStock, adjustments, cleanupFilterId],
  );
  const imgFilterStyle: CSSProperties | undefined =
    pageFilterCss !== "none" ? { filter: pageFilterCss } : undefined;

  const pageFitClass = `reader-page-img fit-mode-${fitMode}${visiblePages.length === 2 ? " is-double" : ""}`;

  const epubThemeLabel = (mode: EpubTheme) =>
    mode === "light"
      ? translate(lang, "epubThemeLight")
      : mode === "sepia"
        ? translate(lang, "epubThemeSepia")
        : translate(lang, "epubThemeDark");
  const epubThemeIcon =
    epubTheme === "light" ? "☀" : epubTheme === "sepia" ? "◒" : "◐";
  const epubThemeAria = translate(lang, "epubThemeToggleAria", {
    current: epubThemeLabel(epubTheme),
    next: epubThemeLabel(nextEpubTheme),
  });
  const epubLayoutLabel = (mode: EpubLayoutMode) =>
    mode === "paginated-2"
      ? translate(lang, "epubLayoutSpread")
      : mode === "paginated-1"
        ? translate(lang, "epubLayoutSingle")
        : translate(lang, "epubLayoutScroll");
  const epubLayoutIcon =
    epubTypography.layout === "paginated-2"
      ? "◫"
      : epubTypography.layout === "paginated-1"
        ? "▯"
        : "▤";
  const epubLayoutAria = translate(lang, "epubLayoutToggleAria", {
    current: epubLayoutLabel(epubTypography.layout),
    next: epubLayoutLabel(nextEpubLayout),
  });

  return (
    <div
      ref={readerRootRef}
      className={`reader-root${hudVisible ? " hud-open" : ""}`}
      data-epub-theme={isTextDoc ? epubTheme : undefined}
      style={spotStyle}
      onAuxClick={(e) => {
        if (e.button === 1 || e.button === 3 || e.button === 4) e.preventDefault();
      }}
    >
      {/* Top zero-chrome HUD */}
      <header ref={hudTopRef} className={`reader-hud-top${hudVisible ? "" : " hidden"}`}>
        <div className="reader-hud-left">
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
        </div>

        <div className="reader-hud-controls">

        {isTextDoc && (
          <>
            <button
              type="button"
              className="icon-btn"
              onClick={cycleEpubLayout}
              aria-label={epubLayoutAria}
              title={epubLayoutAria}
              data-testid="epub-layout-toggle"
            >
              {epubLayoutIcon} {epubLayoutLabel(epubTypography.layout)}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={cycleEpubTheme}
              aria-label={epubThemeAria}
              title={epubThemeAria}
              data-testid="epub-theme-toggle"
            >
              {epubThemeIcon} {epubThemeLabel(epubTheme)}
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-expanded={showEpubToc}
              onClick={() => {
                setShowEpubToc((v) => !v);
                setShowEpubTypography(false);
                setShowEpubNotes(false);
                setShowBookmarks(false);
                setShowSearch(false);
              }}
            >
              Contents
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-expanded={showEpubTypography}
              onClick={() => {
                setShowEpubTypography((v) => !v);
                setShowEpubToc(false);
                setShowEpubNotes(false);
                setShowBookmarks(false);
                setShowSearch(false);
              }}
            >
              Layout
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-expanded={showEpubNotes && epubNotesTab === "highlights"}
              onClick={() => {
                if (showEpubNotes && epubNotesTab === "highlights") {
                  setShowEpubNotes(false);
                } else {
                  setEpubNotesTab("highlights");
                  setShowEpubNotes(true);
                }
                setShowEpubToc(false);
                setShowEpubTypography(false);
                setShowBookmarks(false);
                setShowSearch(false);
              }}
            >
              Highlights ({epubHighlights.filter((h) => !h.note.trim()).length})
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-expanded={showEpubNotes && epubNotesTab === "notes"}
              onClick={() => {
                if (showEpubNotes && epubNotesTab === "notes") {
                  setShowEpubNotes(false);
                } else {
                  setEpubNotesTab("notes");
                  setShowEpubNotes(true);
                }
                setShowEpubToc(false);
                setShowEpubTypography(false);
                setShowBookmarks(false);
                setShowSearch(false);
              }}
            >
              Notes ({epubHighlights.filter((h) => h.note.trim().length > 0).length})
            </button>
          </>
        )}

        {!isTextDoc && (
          <>
            <button
              type="button"
              className="icon-btn"
              onClick={cycleLayout}
              title="Switch layout"
              aria-label={translate(lang, "shortcutsSwitchLayout")}
            >
              {layout === "single"
                ? translate(lang, "layoutSingle")
                : layout === "double"
                  ? translate(lang, "layoutDouble")
                  : translate(lang, "layoutWebtoon")}
            </button>

            {layout === "double" && (
              <button
                type="button"
                className="icon-btn"
                aria-pressed={spreadOffset}
                title={translate(lang, "spreadOffsetTitle")}
                onClick={() => {
                  const next = !spreadOffset;
                  setSpreadOffset(next);
                  if (isTauriRuntime()) {
                    void setComicSpreadOffset(comic.id, next).catch(() => {});
                  }
                }}
              >
                {spreadOffset
                  ? translate(lang, "spreadOffsetPair")
                  : translate(lang, "spreadOffsetSolo")}
              </button>
            )}

            <button
              type="button"
              className="icon-btn"
              onClick={() => setDirection((d) => (d === "ltr" ? "rtl" : "ltr"))}
              aria-pressed={direction === "rtl"}
              title={translate(lang, "defaultDirectionLabel")}
            >
              {direction === "rtl"
                ? translate(lang, "directionRtl")
                : translate(lang, "directionLtr")}
            </button>

            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                const order: FitMode[] = ["fit-screen", "fit-width", "fit-height", "original"];
                const idx = order.indexOf(fitMode);
                const next = order[(idx + 1) % order.length];
                setFitMode(next);
                setZoom(1);
                setCommittedZoom(1);
                setRenderZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              title={translate(lang, "shortcutsSwitchFit")}
              aria-label={translate(lang, "shortcutsSwitchFit")}
            >
              {fitMode === "fit-width"
                ? translate(lang, "fitWidth")
                : fitMode === "fit-height"
                  ? translate(lang, "fitHeight")
                  : fitMode === "original"
                    ? translate(lang, "fitOriginal")
                    : fitMode === "custom"
                      ? translate(lang, "fitCustom")
                      : translate(lang, "fitScreen")}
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
              onClick={() => {
                setZoom(1);
                setCommittedZoom(1);
                setRenderZoom(1);
                setPan({ x: 0, y: 0 });
                setFitMode("fit-screen");
              }}
              aria-label={translate(lang, "zoomReset")}
              title={translate(lang, "zoomReset")}
            >
              {translate(lang, "resetAdjustments")}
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
              onClick={() => void handleSaveCurrentPage()}
            >
              {translate(lang, "savePage")}
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-expanded={showEffects}
              onClick={() => {
                setShowEffects((v) => !v);
                setShowBookmarks(false);
                setShowSearch(false);
              }}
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
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill={isCurrentBookmarked ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            style={{ display: "block" }}
          >
            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
          </svg>
        </button>

        <button
          type="button"
          className="icon-btn"
          aria-expanded={showBookmarks}
          onClick={() => {
            setShowBookmarks((v) => !v);
            setShowSearch(false);
            setShowEffects(false);
            setShowEpubToc(false);
            setShowEpubTypography(false);
            setShowEpubNotes(false);
          }}
        >
          {translate(lang, "bookmarksList")} ({bookmarks.length})
        </button>

        {!isTextDoc && (
          <button
            type="button"
            className="icon-btn"
            aria-pressed={Boolean(currentChapterTick)}
            onClick={() => void handleToggleChapterTick()}
          >
            {currentChapterTick ? "× CH Tick" : translate(lang, "chapterTickAdd")}
          </button>
        )}

        <button
          type="button"
          className="icon-btn"
          aria-expanded={showSearch}
          onClick={() => {
            setShowSearch((v) => !v);
            setShowBookmarks(false);
            setShowEffects(false);
            setShowEpubToc(false);
            setShowEpubTypography(false);
            setShowEpubNotes(false);
          }}
        >
          {translate(lang, "searchInComic")}
        </button>

        <button
          type="button"
          className="icon-btn"
          aria-pressed={showProgressRing}
          onClick={() => {
            setShowProgressRing((prev) => {
              const next = !prev;
              try {
                window.localStorage.setItem("cbreader.showProgressRing", String(next));
              } catch {
                // Ignore storage errors
              }
              return next;
            });
          }}
          title={
            showProgressRing
              ? "Hide circular progress indicator"
              : "Show circular progress indicator"
          }
          aria-label="Toggle circular progress indicator"
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              style={{ display: "block", flexShrink: 0 }}
            >
              {showProgressRing ? (
                <>
                  <circle cx="12" cy="12" r="8.5" opacity="0.3" />
                  <path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5" />
                </>
              ) : (
                <>
                  <circle cx="12" cy="12" r="8.5" strokeDasharray="3 3" opacity="0.55" />
                  <line x1="4" y1="20" x2="20" y2="4" />
                </>
              )}
            </svg>
            <span>Ring</span>
          </span>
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
        </div>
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
                  {(() => {
                    if (!isTextDoc) return bm.label || `Page ${bm.pageIndex + 1}`;
                    if (bm.label && !/^Page\s+\d+$/i.test(bm.label.trim())) return bm.label;
                    const chTitle = epubBookInfo?.chapterTitles[bm.pageIndex]?.trim();
                    return chTitle
                      ? `Chapter ${bm.pageIndex + 1} · ${chTitle}`
                      : `Chapter ${bm.pageIndex + 1}`;
                  })()}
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

      {/* Main viewport: EPUB/TXT vs Webtoon vs Single/Double Spread */}
      {isTextDoc ? (
        <TextReaderPane
          comicId={comic.id}
          chapter={textChapter}
          loading={textLoading}
          error={pageError}
          lang={lang}
          typography={epubTypography}
          hudVisible={hudVisible}
          bookLanguage={epubBookInfo?.metadata.language}
          pendingFragment={pendingFragment}
          pendingHighlightJump={pendingHighlightJump}
          onPendingHighlightConsumed={() => setPendingHighlightJump(null)}
          searchQuery={activeSearchHighlight}
          pendingSearchJump={pendingSearchJump}
          onPendingSearchConsumed={() => setPendingSearchJump(null)}
          highlights={epubHighlights}
          canGoBack={navHistory.back.length > 0}
          canGoForward={navHistory.forward.length > 0}
          startAtEnd={epubStartAtEnd}
          readingDirection={direction}
          navRef={textNavRef}
          onStartAtEndConsumed={handleStartAtEndConsumed}
          onPrev={() => {
            setEpubStartAtEnd(false);
            stepPage(-1);
          }}
          onPrevToEnd={handleEpubPrevToEnd}
          onNext={() => {
            setEpubStartAtEnd(false);
            stepPage(1);
          }}
          onJumpToChapter={jumpEpubWithHistory}
          onHistoryBack={handleEpubHistoryBack}
          onHistoryForward={handleEpubHistoryForward}
          onClearHistory={() => setNavHistory({ back: [], forward: [] })}
          onAddHighlight={handleAddEpubHighlight}
          onAdjustFontSize={(delta) =>
            updateEpubTypography({
              ...epubTypography,
              fontSizePx: Math.max(14, Math.min(32, epubTypography.fontSizePx + delta)),
            })
          }
          onRetry={() => setRetryCounter((n) => n + 1)}
          onToggleHud={() => setHudVisible((v) => !v)}
          onNotify={onNotify}
        />
      ) : layout === "webtoon" ? (
        <div
          ref={webtoonRef}
          className="webtoon-scroller"
          onWheel={(e) => {
            if (!e.ctrlKey) clearWebtoonPendingScroll();
          }}
          onPointerDown={() => clearWebtoonPendingScroll()}
          onTouchStart={() => clearWebtoonPendingScroll()}
          onScroll={() => {
            if (webtoonZoomingRef.current || webtoonPendingScrollRef.current) return;
            const el = webtoonRef.current;
            if (!el) return;
            const containerTop = el.getBoundingClientRect().top;
            const readingY = containerTop + el.clientHeight * 0.35;
            const slots: { pageIndex: number; top: number; bottom: number }[] = [];
            el.querySelectorAll<HTMLElement>("[data-webtoon-page]").forEach((slot) => {
              const p = Number(slot.getAttribute("data-webtoon-page"));
              if (!Number.isFinite(p)) return;
              const r = slot.getBoundingClientRect();
              slots.push({ pageIndex: p, top: r.top, bottom: r.bottom });
            });
            const bestPage = computeWebtoonActivePage({
              slots,
              readingY,
              scrollTop: el.scrollTop,
              scrollHeight: el.scrollHeight,
              clientHeight: el.clientHeight,
              totalPages,
              fallbackPage: currentPage,
            });
            if (bestPage !== currentPage) {
              setCurrentPage(bestPage);
            }
          }}
          onClick={() => {
            if (webtoonClickTimerRef.current !== null) {
              window.clearTimeout(webtoonClickTimerRef.current);
            }
            webtoonClickTimerRef.current = window.setTimeout(() => {
              webtoonClickTimerRef.current = null;
              setHudVisible((v) => !v);
            }, 220);
          }}
          onDoubleClick={(e) => {
            if (e.target instanceof Element && e.target.closest("button")) return;
            if (webtoonClickTimerRef.current !== null) {
              window.clearTimeout(webtoonClickTimerRef.current);
              webtoonClickTimerRef.current = null;
            }
            if (wheelStateRef.current.zoom > 1.05) {
              resetTransform(true);
            } else {
              adjustZoom(2.0, true, { x: e.clientX, y: e.clientY });
            }
          }}
        >
          {webtoonPages.map((idx) => {
            const nat = naturalSizes[idx];
            const webtoonImgStyle: CSSProperties | undefined = nat
              ? {
                  ...(imgFilterStyle ?? {}),
                  aspectRatio: `${nat.width} / ${nat.height}`,
                }
              : imgFilterStyle;
            return (
            <div
              key={idx}
              data-webtoon-page={idx}
              className="webtoon-page-slot"
              style={
                zoom > 1.001
                  ? {
                      width: `${Math.round(Math.min(920, webtoonRef.current?.clientWidth || stageSize.width || 920) * zoom)}px`,
                      maxWidth: "none",
                    }
                  : undefined
              }
            >
              <div className={`reader-page-wrap paper-${paperStock}`} style={{ width: "100%" }}>
                <img
                  src={pageImageUrl(
                    comic.id,
                    idx,
                    comic.format === "pdf" ? targetRenderWidth : undefined,
                  )}
                  alt={`Page ${idx + 1}`}
                  style={webtoonImgStyle}
                  decoding="async"
                  onLoad={(e) => handleWebtoonImageLoad(idx, e.currentTarget)}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (webtoonClickTimerRef.current !== null) {
                      window.clearTimeout(webtoonClickTimerRef.current);
                    }
                    webtoonClickTimerRef.current = window.setTimeout(() => {
                      webtoonClickTimerRef.current = null;
                      setHudVisible((v) => !v);
                    }, 220);
                  }}
                  onContextMenu={(e) => {
                    openPageContextMenu(e, idx);
                  }}
                />
                {paperStock !== "raw" && (
                  <div className={`paper-overlay paper-overlay-${paperStock}`} aria-hidden="true" />
                )}
              </div>
            </div>
            );
          })}
          <div style={{ display: "flex", gap: "0.75rem", marginTop: "1rem", marginInline: "auto" }}>
            <button
              type="button"
              className="btn"
              disabled={currentPage <= 0}
              onClick={(e) => {
                e.stopPropagation();
                goToPage(Math.max(0, currentPage - 1));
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
                goToPage(Math.min(totalPages - 1, currentPage + 1));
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
          onContextMenu={(e) => openPageContextMenu(e, currentPage)}
          role="region"
          aria-label={`Reading ${comic.title}, page ${currentPage + 1} of ${totalPages}`}
        >
          {!pageError && (
            <>
              <button
                type="button"
                className="reader-stage-nav reader-stage-nav-left"
                aria-label={translate(lang, "prevPage")}
                disabled={currentPage <= 0}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  stepPage(horizontalActionToStep("left", direction));
                }}
              >
                ‹
              </button>
              <button
                type="button"
                className="reader-stage-nav reader-stage-nav-right"
                aria-label={translate(lang, "nextPage")}
                disabled={currentPage >= totalPages - 1}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  stepPage(horizontalActionToStep("right", direction));
                }}
              >
                ›
              </button>
            </>
          )}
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
              // Commit layout scale directly into <img> pixel dimensions so Chromium/WebView2
              // always rasterizes from the true native source image rather than stretching
              // a low-resolution bitmap texture. Only apply CSS scale() during active pinch.
              const layoutZoom = committedZoom;
              const liveScale = committedZoom > 0 ? zoom / committedZoom : 1;
              const isActivelyTransforming =
                isPinching || Math.abs(swipeOffset) > 0.5 || Math.abs(liveScale - 1) > 0.002;

              let groupTransform: string | undefined;
              if (isActivelyTransforming) {
                groupTransform = `translate3d(${pan.x + swipeOffset}px, ${pan.y}px, 0) scale(${liveScale})`;
              } else if (Math.abs(pan.x) > 0.5 || Math.abs(pan.y) > 0.5) {
                groupTransform = `translate3d(${Math.round(pan.x)}px, ${Math.round(pan.y)}px, 0)`;
              }

              const isDoubleSpread = fittedPages.length === 2;
              const groupStyle: CSSProperties | undefined =
                groupTransform || isDoubleSpread
                  ? {
                      ...(groupTransform ? { transform: groupTransform } : undefined),
                      ...(isDoubleSpread ? { gap: `${(8 * layoutZoom).toFixed(2)}px` } : undefined),
                    }
                  : undefined;

              return (
                <div
                  className={`reader-page-group${isActivelyTransforming ? " is-interacting" : ""}`}
                  style={groupStyle}
                >
                  {fittedPages.map(({ idx, box }, slotIdx) => {
                    const hasExact = box !== null;
                    const isDoubleSlot = fittedPages.length === 2;
                    const fallbackAvailW = Math.max(
                      120,
                      Math.floor(isDoubleSlot ? (stageSize.width - 8) / 2 : stageSize.width),
                    );
                    const fallbackAvailH = Math.max(120, Math.floor(stageSize.height));
                    const fallbackSizeStyle: CSSProperties = hasExact
                      ? {
                          width: `${(box.width * layoutZoom).toFixed(2)}px`,
                          height: `${(box.height * layoutZoom).toFixed(2)}px`,
                        }
                      : fitMode === "fit-width"
                        ? {
                            width: `${fallbackAvailW}px`,
                            height: "auto",
                          }
                        : fitMode === "original"
                          ? {}
                          : {
                              maxWidth: `${fallbackAvailW}px`,
                              maxHeight: `${fallbackAvailH}px`,
                              width: "auto",
                              height: "auto",
                            };
                    const crop = autoCrop ? cropMargins[idx] : undefined;
                    const cropStyle: CSSProperties =
                      crop && (crop.top > 0 || crop.right > 0 || crop.bottom > 0 || crop.left > 0)
                        ? {
                            clipPath: `inset(${(crop.top * 100).toFixed(2)}% ${(crop.right * 100).toFixed(2)}% ${(crop.bottom * 100).toFixed(2)}% ${(crop.left * 100).toFixed(2)}%)`,
                            transform: `scale(${(
                              1 /
                              Math.max(
                                0.76,
                                Math.min(1 - crop.left - crop.right, 1 - crop.top - crop.bottom),
                              )
                            ).toFixed(3)})`,
                          }
                        : {};
                    const imgStyle: CSSProperties = {
                      ...(imgFilterStyle ?? {}),
                      ...fallbackSizeStyle,
                      ...cropStyle,
                    };
                    const slotKey = `${comic.id}-slot-${slotIdx}-${retryCounter}`;
                    return (
                      <div
                        key={slotKey}
                        className={`reader-page-wrap paper-${paperStock}`}
                      >
                        <img
                          className={`${pageFitClass}${hasExact ? " has-exact-size" : ""}`}
                          style={imgStyle}
                          src={pageImageUrl(comic.id, idx, effectiveRenderWidth)}
                          alt={`Page ${idx + 1} of ${totalPages}`}
                          decoding="sync"
                          draggable={false}
                          onLoad={(e) => {
                            handleImageLoad(idx, e.currentTarget);
                            // Only a full-resolution render retires the preview.
                            if (comic.format === "pdf" && !progressive.isPreview) {
                              progressive.markLoaded();
                            }
                          }}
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
                      </div>
                    );
                  })}
                </div>
              );
            })()
          )}
        </div>
      )}

      {/* Circular reading progress indicator (shown only when HUD is hidden) */}
      {showProgressRing && !hudVisible && totalPages > 1 && (() => {
        const progressPct = Math.min(100, Math.max(0, ((currentPage + 1) / totalPages) * 100));
        const radius = 16;
        const circumference = 2 * Math.PI * radius;
        const dashOffset = circumference * (1 - progressPct / 100);
        return (
          <div
            className="reader-progress-ring"
            role="progressbar"
            aria-label={`Reading progress: ${Math.round(progressPct)}%`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progressPct)}
          >
            <svg className="reader-progress-ring-svg" viewBox="0 0 40 40" aria-hidden="true">
              <circle className="reader-progress-ring-track" cx="20" cy="20" r={radius} />
              <circle
                className="reader-progress-ring-arc"
                cx="20"
                cy="20"
                r={radius}
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
              />
            </svg>
          </div>
        );
      })()}

      {/* Corner thumb-arc menu for one-handed touchscreen ergonomics (comics/PDFs) */}
      {!isTextDoc && (
        <ThumbArcMenu
          lang={lang}
          hudVisible={hudVisible}
          layout={layout}
          isBookmarked={isCurrentBookmarked}
          isFullscreen={isFullscreen}
          onCycleLayout={cycleLayout}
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
          scanCleanup={scanCleanup}
          showCleanupOriginal={showCleanupOriginal}
          autoCrop={autoCrop}
          onChangePaperStock={setPaperStock}
          onChangeAdjustments={setAdjustments}
          onChangeScanCleanup={handleChangeScanCleanup}
          onToggleCleanupOriginal={() => setShowCleanupOriginal((v) => !v)}
          onToggleAutoCrop={() => setAutoCrop((v) => !v)}
          onClose={() => setShowEffects(false)}
        />
      )}

      {showSearch && (
        <SearchDrawer
          comicId={comic.id}
          totalPages={totalPages}
          lang={lang}
          isTextDocument={isTextDoc}
          chapterTitles={epubBookInfo?.chapterTitles}
          onJumpToPage={(idx, q, matchIndex) => {
            if (q !== undefined) setActiveSearchHighlight(q);
            if (isTextDoc) {
              setPendingSearchJump({
                chapterIndex: idx,
                matchIndex: matchIndex ?? 0,
                nonce: Date.now(),
              });
            }
            if (idx !== currentPage) {
              goToPage(idx);
            }
          }}
          onClose={() => setShowSearch(false)}
        />
      )}

      {isTextDoc && showEpubToc && (
        <EpubTocDrawer
          toc={epubBookInfo?.toc ?? []}
          chapterTitles={
            epubBookInfo?.chapterTitles ??
            Array.from({ length: totalPages }, (_, i) => `Chapter ${i + 1}`)
          }
          currentChapter={currentPage}
          onJump={jumpEpubWithHistory}
          onClose={() => setShowEpubToc(false)}
        />
      )}

      {isTextDoc && showEpubTypography && (
        <EpubTypographyDrawer
          typography={epubTypography}
          onChange={updateEpubTypography}
          onClose={() => setShowEpubTypography(false)}
        />
      )}

      {isTextDoc && showEpubNotes && (
        <EpubAnnotationsDrawer
          bookTitle={comic.title}
          comicId={comic.id}
          highlights={epubHighlights}
          initialTab={epubNotesTab}
          onJump={(idx, highlightId) => {
            if (idx !== currentPage) {
              jumpEpubWithHistory(idx);
            }
            if (highlightId) {
              setPendingHighlightJump({ id: highlightId, chapterIndex: idx, nonce: Date.now() });
            }
          }}
          onEditNote={handleEditEpubHighlightNote}
          onDelete={handleDeleteEpubHighlight}
          onNotify={onNotify}
          onClose={() => setShowEpubNotes(false)}
        />
      )}

      {nextIssue && onOpenNextIssue && totalPages > 1 && lastVisiblePage >= totalPages - 1 && (
        <div
          className={`next-issue-card${hudVisible ? " hud-visible" : ""}`}
          role="region"
          aria-label={translate(lang, "nextIssueTitle")}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className="comic-submeta">
            {translate(lang, "nextIssueTitle")} · {nextIssue.label}
          </span>
          <strong>{nextIssue.comic.title}</strong>
          <button
            type="button"
            className="btn btn-accent"
            onClick={() => onOpenNextIssue(nextIssue.comic)}
          >
            {translate(lang, "nextIssueBtn")}
          </button>
        </div>
      )}

      {pageMenu && !isTextDoc && (
        <div
          className="reader-context-menu"
          role="menu"
          aria-label="Page actions"
          style={{ left: `${pageMenu.x}px`, top: `${pageMenu.y}px` }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className="reader-context-item"
            onClick={() => {
              const target = pageMenu.pageIndex;
              setPageMenu(null);
              void handleSaveCurrentPage(target);
            }}
          >
            {translate(lang, "savePage")}…
          </button>
          <button
            type="button"
            role="menuitem"
            className="reader-context-item"
            onClick={() => {
              const target = pageMenu.pageIndex;
              setPageMenu(null);
              void handleSetCoverPage(target);
            }}
          >
            {translate(lang, "setAsCover")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="reader-context-item"
            onClick={() => {
              setPageMenu(null);
              void toggleBookmark();
            }}
          >
            {isCurrentBookmarked
              ? translate(lang, "bookmarkRemove")
              : translate(lang, "bookmarkAdd")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="reader-context-item"
            onClick={() => {
              setPageMenu(null);
              setHudVisible((v) => !v);
            }}
          >
            {hudVisible ? "Hide Controls" : "Show Controls"}
          </button>
        </div>
      )}

      {showShortcuts && (
        <ShortcutsModal
          lang={lang}
          isTextDoc={isTextDoc}
          customKeymap={settings.customKeymap}
          onClose={() => setShowShortcuts(false)}
        />
      )}
      {cleanupMatrix && (
        <svg
          width="0"
          height="0"
          aria-hidden="true"
          focusable="false"
          style={{ position: "absolute", width: 0, height: 0, overflow: "hidden", pointerEvents: "none" }}
        >
          <defs>
            <filter id="panel-scan-cleanup" colorInterpolationFilters="sRGB">
              <feColorMatrix type="matrix" values={cleanupMatrix} />
            </filter>
          </defs>
        </svg>
      )}
    </div>
  );
}
