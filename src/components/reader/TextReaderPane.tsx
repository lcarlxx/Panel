import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { ReadingDirection, TextChapterDto } from "../../types/panel";
import { epubAssetUrl, isTauriRuntime, openExternalUrl } from "../../lib/tauri";
import { translate } from "../../i18n";
import {
  computeEpubPaginationMetrics,
  computeEpubSpreadCount,
  estimateMinutesLeft,
  fontFamilyCss,
  formatEpubSpreadLabel,
  getBookWpm,
  loadEpubAnchor,
  recordBookReadingSample,
  saveEpubAnchor,
  type EpubHighlight,
  type EpubHighlightColor,
  type EpubTypography,
} from "../../lib/epubStore";

export interface TextReaderNavHandle {
  /** Steps 1 page/spread forward or backward inside the current chapter. Returns false if at chapter boundary. */
  stepPage: (delta: 1 | -1) => boolean;
  /** Jumps to first page/spread of current chapter. Returns false if already there or not paginated. */
  goFirst: () => boolean;
  /** Jumps to last page/spread of current chapter. Returns false if already there or not paginated. */
  goLast: () => boolean;
}

interface TextReaderPaneProps {
  comicId: number;
  chapter: TextChapterDto | null;
  loading: boolean;
  error: string | null;
  lang: string;
  typography: EpubTypography;
  hudVisible: boolean;
  bookLanguage?: string | null;
  pendingFragment?: string | null;
  pendingHighlightJump?: { id: string; chapterIndex: number; nonce: number } | null;
  pendingSearchJump?: { chapterIndex: number; matchIndex: number; nonce: number } | null;
  searchQuery?: string;
  highlights?: EpubHighlight[];
  canGoBack?: boolean;
  canGoForward?: boolean;
  startAtEnd?: boolean;
  readingDirection?: ReadingDirection;
  navRef?: MutableRefObject<TextReaderNavHandle | null>;
  onStartAtEndConsumed?: () => void;
  onPendingHighlightConsumed?: () => void;
  onPendingSearchConsumed?: () => void;
  onPrev: () => void;
  onPrevToEnd?: () => void;
  onNext: () => void;
  onJumpToChapter?: (chapterIndex: number, fragment?: string | null) => void;
  onHistoryBack?: () => void;
  onHistoryForward?: () => void;
  onClearHistory?: () => void;
  onAddHighlight?: (text: string, color: EpubHighlightColor, note: string) => void;
  onAdjustFontSize?: (deltaPx: number) => void;
  onRetry: () => void;
  onToggleHud: () => void;
  onNotify?: (msg: string) => void;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeCustomCss(raw: string): string {
  // Reject dangerous constructs and prevent breaking out of `.text-reader-sheet { ... }`
  const stripped = raw
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/@import\b[^;]*;?/gi, "")
    .replace(/url\s*\([^)]*\)/gi, "")
    .replace(/expression\s*\([^)]*\)/gi, "");
  let depth = 0;
  for (const ch of stripped) {
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth < 0) return "";
    }
  }
  return depth === 0 ? stripped : "";
}

function normalizeWithMap(text: string): { norm: string; origIndices: number[] } {
  let norm = "";
  const origIndices: number[] = [];
  let inSpace = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (!inSpace && norm.length > 0) {
        norm += " ";
        origIndices.push(i);
      }
      inSpace = true;
    } else {
      norm += ch;
      origIndices.push(i);
      inSpace = false;
    }
  }
  if (norm.endsWith(" ")) {
    norm = norm.slice(0, -1);
    origIndices.pop();
  }
  return { norm, origIndices };
}

function applyUserHighlightsToDom(
  doc: Document,
  root: Element,
  highlights: EpubHighlight[],
): void {
  for (const h of highlights) {
    const needle = h.text.replace(/\s+/g, " ").trim();
    if (needle.length < 2) continue;

    // Collect fresh text nodes so each highlight sees any prior <mark> splits safely
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: { node: Text; start: number; end: number }[] = [];
    let full = "";
    let n = walker.nextNode();
    while (n) {
      const parentTag = n.parentElement?.tagName.toLowerCase();
      const val = n.nodeValue ?? "";
      if (parentTag !== "script" && parentTag !== "style" && parentTag !== "mark" && val.length > 0) {
        const start = full.length;
        full += val;
        nodes.push({ node: n as Text, start, end: full.length });
      }
      n = walker.nextNode();
    }
    if (nodes.length === 0) continue;

    const { norm, origIndices } = normalizeWithMap(full);
    const matchStartNorm = norm.indexOf(needle);
    if (matchStartNorm === -1) continue;
    const matchEndNorm = matchStartNorm + needle.length;
    const matchStartOrig = origIndices[matchStartNorm];
    // For exclusive end, walk to the character just past the last matched normalized char
    const lastOrigIdx = origIndices[matchEndNorm - 1];
    const matchEndOrig = lastOrigIdx + 1;

    // Wrap each overlapping slice inside its own <mark> (works across inline tags like <em>, <strong>)
    const slices: { node: Text; localStart: number; localEnd: number }[] = [];
    for (const seg of nodes) {
      if (seg.end <= matchStartOrig || seg.start >= matchEndOrig) continue;
      slices.push({
        node: seg.node,
        localStart: Math.max(0, matchStartOrig - seg.start),
        localEnd: Math.min(seg.node.nodeValue?.length ?? 0, matchEndOrig - seg.start),
      });
    }

    for (const s of slices) {
      const text = s.node.nodeValue ?? "";
      if (s.localEnd <= s.localStart) continue;
      const frag = doc.createDocumentFragment();
      if (s.localStart > 0) {
        frag.appendChild(doc.createTextNode(text.slice(0, s.localStart)));
      }
      const mark = doc.createElement("mark");
      mark.className = `epub-user-hl epub-user-hl-${h.color}`;
      mark.setAttribute("data-hl-id", h.id);
      if (h.note.trim()) {
        mark.setAttribute("title", h.note.trim());
      }
      mark.textContent = text.slice(s.localStart, s.localEnd);
      frag.appendChild(mark);
      if (s.localEnd < text.length) {
        frag.appendChild(doc.createTextNode(text.slice(s.localEnd)));
      }
      s.node.parentNode?.replaceChild(frag, s.node);
    }
  }
}

function unescapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function injectAssetUrlsAndSearch(
  html: string,
  comicId: number,
  searchQuery?: string,
  chapterHighlights: EpubHighlight[] = [],
): string {
  const withUrls = html.replace(/data-epub-src="([^"]+)"/g, (_m, p1: string) => {
    const decoded = unescapeHtmlAttr(p1);
    const url = epubAssetUrl(comicId, decoded);
    return `src="${url}" data-epub-src="${p1}" loading="lazy" decoding="async"`;
  });
  const q = searchQuery?.trim();
  const hasSearch = Boolean(q && q.length >= 2);
  const hasHighlights = chapterHighlights.length > 0;
  if ((!hasSearch && !hasHighlights) || typeof DOMParser === "undefined") {
    return withUrls;
  }
  // Highlight only inside text nodes so HTML attributes, tags, and entities can never be corrupted.
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${withUrls}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return withUrls;
  if (hasHighlights) {
    applyUserHighlightsToDom(doc, root, chapterHighlights);
  }
  if (hasSearch && q) {
    const re = new RegExp(escapeRegExp(q), "gi");
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    let node = walker.nextNode();
    while (node) {
      const parentTag = node.parentElement?.tagName.toLowerCase();
      if (
        parentTag !== "script" &&
        parentTag !== "style" &&
        parentTag !== "mark" &&
        node.nodeValue &&
        re.test(node.nodeValue)
      ) {
        re.lastIndex = 0;
        textNodes.push(node as Text);
      }
      node = walker.nextNode();
    }
    for (const tn of textNodes) {
      const text = tn.nodeValue ?? "";
      const frag = doc.createDocumentFragment();
      let lastIdx = 0;
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) !== null) {
        if (m.index > lastIdx) {
          frag.appendChild(doc.createTextNode(text.slice(lastIdx, m.index)));
        }
        const mark = doc.createElement("mark");
        mark.className = "epub-search-hit";
        mark.textContent = m[0];
        frag.appendChild(mark);
        lastIdx = m.index + m[0].length;
      }
      if (lastIdx < text.length) {
        frag.appendChild(doc.createTextNode(text.slice(lastIdx)));
      }
      tn.parentNode?.replaceChild(frag, tn);
    }
  }
  return root.innerHTML;
}

export function TextReaderPane({
  comicId,
  chapter,
  loading,
  error,
  lang,
  typography,
  hudVisible,
  bookLanguage,
  pendingFragment,
  pendingHighlightJump,
  pendingSearchJump,
  searchQuery,
  highlights = [],
  canGoBack = false,
  canGoForward = false,
  startAtEnd = false,
  readingDirection = "ltr",
  navRef,
  onStartAtEndConsumed,
  onPendingHighlightConsumed,
  onPendingSearchConsumed,
  onPrev,
  onPrevToEnd,
  onNext,
  onJumpToChapter,
  onHistoryBack,
  onHistoryForward,
  onClearHistory,
  onAddHighlight,
  onAdjustFontSize,
  onRetry,
  onToggleHud,
  onNotify,
}: TextReaderPaneProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);
  const [scrollRatio, setScrollRatio] = useState(0);
  const [spreadIndex, setSpreadIndex] = useState(0);
  const [totalSpreads, setTotalSpreads] = useState(1);
  const [totalColumns, setTotalColumns] = useState(1);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== "undefined" ? Math.max(320, window.innerWidth - 200) : 960,
    height: typeof window !== "undefined" ? Math.max(240, window.innerHeight - 150) : 600,
  }));
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [footnoteText, setFootnoteText] = useState<string | null>(null);
  const [externalUrlPrompt, setExternalUrlPrompt] = useState<string | null>(null);
  const [selectedText, setSelectedText] = useState<string>("");
  const [selectionAnchor, setSelectionAnchor] = useState<{
    left: number;
    right: number;
    top: number;
    bottom: number;
  } | null>(null);
  const [selectionBarPos, setSelectionBarPos] = useState<{ left: number; top: number } | null>(null);
  const [isDraggingSelectionBar, setIsDraggingSelectionBar] = useState(false);
  const selectionBarRef = useRef<HTMLDivElement>(null);
  const selectionBarDraggedRef = useRef(false);
  const selectionDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
  } | null>(null);
  const selectedTextRef = useRef<string>("");
  selectedTextRef.current = selectedText;
  const hadSelectionOnPointerDownRef = useRef<boolean>(false);
  const [noteDraft, setNoteDraft] = useState<string>("");
  const [showNoteInput, setShowNoteInput] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isSpeechPaused, setIsSpeechPaused] = useState(false);

  useEffect(() => {
    if (!lightboxSrc && !footnoteText && !externalUrlPrompt) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        if (lightboxSrc) setLightboxSrc(null);
        else if (externalUrlPrompt) setExternalUrlPrompt(null);
        else if (footnoteText) setFootnoteText(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [lightboxSrc, footnoteText, externalUrlPrompt]);

  const isPaginated = typography.layout !== "scroll" && typography.writingMode !== "vertical";

  const chapterStartTimeRef = useRef<number>(Date.now());
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartDistRef = useRef<number | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const spreadIndexRef = useRef(0);
  const totalSpreadsRef = useRef(1);
  const scrollRatioRef = useRef(0);
  const lastChapterKeyRef = useRef<string | null>(null);
  const pendingRestoreRef = useRef<{
    type: "ratio" | "end" | "start" | "fragment" | "search";
    ratio?: number;
    fragment?: string;
  } | null>(null);
  const wheelAccumRef = useRef(0);
  const wheelCooldownRef = useRef(0);
  const lastWheelTimeRef = useRef(0);
  const programmaticScrollUntilRef = useRef(0);

  spreadIndexRef.current = spreadIndex;
  totalSpreadsRef.current = totalSpreads;
  scrollRatioRef.current = scrollRatio;

  const metrics = useMemo(
    () =>
      computeEpubPaginationMetrics(
        viewportSize.width,
        viewportSize.height,
        typography.layout,
      ),
    [viewportSize.width, viewportSize.height, typography.layout],
  );
  const metricsRef = useRef(metrics);
  metricsRef.current = metrics;

  const wordCount = useMemo(() => {
    if (!chapter) return 0;
    return chapter.paragraphs.join(" ").split(/\s+/).filter(Boolean).length;
  }, [chapter]);

  const chapterHighlights = useMemo(
    () =>
      chapter
        ? highlights.filter((h) => h.chapterIndex === chapter.chapterIndex)
        : [],
    [chapter, highlights],
  );

  const renderedHtml = useMemo(() => {
    if (!chapter?.html) return null;
    return injectAssetUrlsAndSearch(chapter.html, comicId, searchQuery, chapterHighlights);
  }, [chapter?.html, comicId, searchQuery, chapterHighlights]);

  const applyHorizontalScroll = useCallback(
    (targetSpread: number, behavior: ScrollBehavior, persist = true) => {
      const vp = viewportRef.current;
      const total = Math.max(1, totalSpreadsRef.current);
      const clamped = Math.max(0, Math.min(total - 1, targetSpread));
      const targetLeft = clamped * metricsRef.current.pageStride;

      spreadIndexRef.current = clamped;
      setSpreadIndex(clamped);

      const ratio = total > 1 ? clamped / (total - 1) : 0;
      scrollRatioRef.current = ratio;
      setScrollRatio(ratio);

      if (persist && chapter) {
        saveEpubAnchor(comicId, {
          chapterIndex: chapter.chapterIndex,
          scrollRatio: ratio,
          updatedAt: Date.now(),
        });
      }

      if (vp) {
        programmaticScrollUntilRef.current =
          performance.now() + (behavior === "smooth" ? 450 : 200);
        if (typeof vp.scrollTo === "function") {
          vp.scrollTo({ left: targetLeft, behavior });
        } else {
          vp.scrollLeft = targetLeft;
        }
      }
    },
    [chapter, comicId],
  );

  const measurePagination = useCallback(() => {
    if (!isPaginated) return { spreads: 1, cols: 1 };
    const colsEl = columnsRef.current;
    if (!colsEl) return { spreads: 1, cols: 1 };

    const m = metricsRef.current;
    const rawScrollW = colsEl.scrollWidth;
    const spreads = computeEpubSpreadCount(rawScrollW, m.pageStride);

    let cols = spreads * m.columnsPerSpread;
    if (m.columnsPerSpread === 2 && typeof document.createRange === "function") {
      try {
        const range = document.createRange();
        range.selectNodeContents(colsEl);
        const originLeft = colsEl.getBoundingClientRect().left;
        const rects = range.getClientRects();
        if (rects && rects.length > 0 && Number.isFinite(originLeft)) {
          let maxRight = originLeft;
          for (let i = 0; i < rects.length; i++) {
            const r = rects[i];
            if (r.width > 0 || r.height > 0) {
              if (r.right > maxRight) maxRight = r.right;
            }
          }
          const relRight = maxRight - originLeft - m.padX;
          if (relRight > 0) {
            cols = Math.max(1, Math.min(spreads * 2, Math.ceil((relRight - 2) / m.columnStride)));
          }
        }
      } catch {
        // Fallback to spreads * 2 when Range measurement is unavailable (e.g., jsdom)
      }
    }

    totalSpreadsRef.current = spreads;
    setTotalSpreads(spreads);
    setTotalColumns(cols);
    return { spreads, cols };
  }, [isPaginated]);

  const scrollElementIntoSpread = useCallback(
    (target: HTMLElement | null, behavior: ScrollBehavior): boolean => {
      if (!target || !columnsRef.current) return false;
      const originLeft = columnsRef.current.getBoundingClientRect().left;
      const targetLeft = target.getBoundingClientRect().left;
      const relLeft = Math.max(0, targetLeft - originLeft);
      const spread = Math.floor(relLeft / Math.max(1, metricsRef.current.pageStride));
      applyHorizontalScroll(spread, behavior);
      return true;
    },
    [applyHorizontalScroll],
  );

  // Preserve vertical scroll reading position across window resizes / fullscreen toggles
  useEffect(() => {
    if (isPaginated || !chapter) return;
    const onResize = () => {
      const el = scrollRef.current;
      if (!el) return;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (maxScroll > 0) {
        el.scrollTop = Math.round(scrollRatioRef.current * maxScroll);
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [isPaginated, chapter]);

  // Measure viewport size dynamically via ResizeObserver in paginated modes
  useLayoutEffect(() => {
    if (!isPaginated) return;
    const vp = viewportRef.current;
    if (!vp) return;

    const syncSize = () => {
      const cs = typeof window.getComputedStyle === "function" ? window.getComputedStyle(vp) : null;
      const padV = cs
        ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
        : 0;
      const w = Math.floor(vp.clientWidth);
      const h = Math.floor(vp.clientHeight - padV);
      if (w >= 200 && h >= 120) {
        setViewportSize((prev) => {
          if (prev.width === w && prev.height === h) return prev;
          // Guard against browser scroll events fired during resize/fullscreen
          // corrupting spreadIndex & scrollRatio with the stale scrollLeft offset.
          programmaticScrollUntilRef.current = performance.now() + 300;
          if (!pendingRestoreRef.current) {
            pendingRestoreRef.current = { type: "ratio", ratio: scrollRatioRef.current };
          }
          return { width: w, height: h };
        });
      }
    };

    syncSize();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(syncSize);
      ro.observe(vp);
    }
    window.addEventListener("resize", syncSize);
    return () => {
      window.removeEventListener("resize", syncSize);
      ro?.disconnect();
    };
  }, [isPaginated, chapter?.chapterIndex, loading]);

  // Restore saved intra-chapter anchor or target fragment on chapter/mode load
  useEffect(() => {
    if (!chapter) return;
    const chapterKey = `${comicId}:${chapter.chapterIndex}`;
    const isNewChapter = lastChapterKeyRef.current !== chapterKey;
    lastChapterKeyRef.current = chapterKey;
    if (isNewChapter) {
      chapterStartTimeRef.current = Date.now();
    }

    if (isPaginated) {
      if (pendingFragment) {
        pendingRestoreRef.current = { type: "fragment", fragment: pendingFragment };
      } else if (searchQuery?.trim()) {
        pendingRestoreRef.current = { type: "search" };
      } else if (startAtEnd) {
        pendingRestoreRef.current = { type: "end" };
      } else if (isNewChapter) {
        const anchor = loadEpubAnchor(comicId);
        if (anchor && anchor.chapterIndex === chapter.chapterIndex) {
          pendingRestoreRef.current = { type: "ratio", ratio: anchor.scrollRatio };
        } else {
          pendingRestoreRef.current = { type: "start" };
        }
      } else {
        // Same chapter, layout/typography changed: preserve reading progress ratio
        pendingRestoreRef.current = { type: "ratio", ratio: scrollRatioRef.current };
      }
      return;
    }

    const el = scrollRef.current;
    if (!el) return;

    if (pendingFragment) {
      const target = sheetRef.current?.querySelector<HTMLElement>(
        `#${CSS.escape ? CSS.escape(pendingFragment) : pendingFragment}`,
      );
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "auto", block: "start" });
        return;
      }
    }

    if (startAtEnd) {
      el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
      setScrollRatio(1);
      onStartAtEndConsumed?.();
      return;
    }

    const anchor = loadEpubAnchor(comicId);
    if (anchor && anchor.chapterIndex === chapter.chapterIndex) {
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      el.scrollTop = Math.round(anchor.scrollRatio * maxScroll);
      setScrollRatio(anchor.scrollRatio);
    } else if (isNewChapter) {
      el.scrollTop = 0;
      setScrollRatio(0);
    }

    // Scroll to first search hit if active
    if (searchQuery?.trim()) {
      const hit = sheetRef.current?.querySelector<HTMLElement>(".epub-search-hit");
      if (hit && typeof hit.scrollIntoView === "function") {
        hit.scrollIntoView({ behavior: "auto", block: "center" });
      }
    }
  }, [comicId, chapter, isPaginated, pendingFragment, searchQuery, startAtEnd, onStartAtEndConsumed]);

  // Jump directly to a specific highlighted passage when tapped in Highlights/Notes drawer
  useEffect(() => {
    if (!pendingHighlightJump || loading || !chapter) return;
    if (chapter.chapterIndex !== pendingHighlightJump.chapterIndex) return;

    const hlId = pendingHighlightJump.id;
    const escapedId = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(hlId) : hlId;
    let flashTimer: number | null = null;
    let cancelled = false;

    const performJump = () => {
      if (cancelled) return;
      const sheet = sheetRef.current;
      if (!sheet) return;
      const matches = Array.from(
        sheet.querySelectorAll<HTMLElement>(`[data-hl-id="${escapedId}"]`),
      );
      const target = matches[0];
      if (!target) {
        onPendingHighlightConsumed?.();
        return;
      }

      pendingRestoreRef.current = null;
      if (isPaginated) {
        scrollElementIntoSpread(target, "smooth");
      } else if (typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }

      matches.forEach((m) => m.classList.add("epub-user-hl-flash"));
      flashTimer = window.setTimeout(() => {
        matches.forEach((m) => m.classList.remove("epub-user-hl-flash"));
      }, 1400);
      onPendingHighlightConsumed?.();
    };

    const rafId =
      typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame(performJump)
        : null;
    if (rafId === null) {
      performJump();
    }

    return () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (flashTimer !== null) window.clearTimeout(flashTimer);
    };
  }, [
    pendingHighlightJump,
    loading,
    chapter,
    renderedHtml,
    isPaginated,
    scrollElementIntoSpread,
    onPendingHighlightConsumed,
  ]);

  // Jump directly to a specific search hit occurrence within a chapter
  useEffect(() => {
    if (!pendingSearchJump || loading || !chapter) return;
    if (chapter.chapterIndex !== pendingSearchJump.chapterIndex) return;

    let flashTimer: number | null = null;
    let cancelled = false;

    const performJump = () => {
      if (cancelled) return;
      const sheet = sheetRef.current;
      if (!sheet) return;
      const hits = Array.from(sheet.querySelectorAll<HTMLElement>(".epub-search-hit"));
      const target = hits[pendingSearchJump.matchIndex] ?? hits[0];
      if (!target) {
        onPendingSearchConsumed?.();
        return;
      }

      pendingRestoreRef.current = null;
      if (isPaginated) {
        scrollElementIntoSpread(target, "smooth");
      } else if (typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }

      hits.forEach((h) => h.classList.remove("epub-search-hit-active", "epub-user-hl-flash"));
      target.classList.add("epub-search-hit-active", "epub-user-hl-flash");
      flashTimer = window.setTimeout(() => {
        target.classList.remove("epub-user-hl-flash");
      }, 1400);
      onPendingSearchConsumed?.();
    };

    const rafId =
      typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame(performJump)
        : null;
    if (rafId === null) {
      performJump();
    }

    return () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (flashTimer !== null) window.clearTimeout(flashTimer);
    };
  }, [
    pendingSearchJump,
    loading,
    chapter,
    renderedHtml,
    isPaginated,
    scrollElementIntoSpread,
    onPendingSearchConsumed,
  ]);

  // Re-measure columns and apply any pending anchor/fragment/end restore in paginated mode
  useEffect(() => {
    if (!isPaginated || !chapter) return;

    const runMeasureAndRestore = () => {
      const { spreads } = measurePagination();
      const pending = pendingRestoreRef.current;
      if (pending) {
        pendingRestoreRef.current = null;
        if (pending.type === "end") {
          applyHorizontalScroll(Math.max(0, spreads - 1), "auto");
          onStartAtEndConsumed?.();
        } else if (pending.type === "fragment" && pending.fragment) {
          const dest = sheetRef.current?.querySelector<HTMLElement>(
            `#${CSS.escape ? CSS.escape(pending.fragment) : pending.fragment}`,
          );
          if (!scrollElementIntoSpread(dest ?? null, "auto")) {
            applyHorizontalScroll(0, "auto");
          }
        } else if (pending.type === "search") {
          const hit = sheetRef.current?.querySelector<HTMLElement>(".epub-search-hit");
          if (!scrollElementIntoSpread(hit ?? null, "auto")) {
            applyHorizontalScroll(0, "auto");
          }
        } else if (pending.type === "ratio") {
          const targetIdx = Math.round((pending.ratio ?? 0) * Math.max(0, spreads - 1));
          applyHorizontalScroll(targetIdx, "auto", false);
        } else {
          applyHorizontalScroll(0, "auto", false);
        }
      } else {
        const clamped = Math.max(0, Math.min(spreads - 1, spreadIndexRef.current));
        const vp = viewportRef.current;
        const expectedLeft = clamped * metricsRef.current.pageStride;
        if (
          clamped !== spreadIndexRef.current ||
          (vp && Math.abs(vp.scrollLeft - expectedLeft) > 2)
        ) {
          applyHorizontalScroll(clamped, "auto", false);
        }
      }
    };

    runMeasureAndRestore();
    const rafId =
      typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame(runMeasureAndRestore)
        : null;

    // Re-measure once embedded images finish loading since they shift column count
    const colsEl = columnsRef.current;
    const imgs = colsEl ? Array.from(colsEl.querySelectorAll("img")) : [];
    const onImgLoad = () => measurePagination();
    imgs.forEach((img) => {
      if (!img.complete) img.addEventListener("load", onImgLoad, { once: true });
    });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      imgs.forEach((img) => img.removeEventListener("load", onImgLoad));
    };
  }, [
    isPaginated,
    chapter,
    renderedHtml,
    metrics,
    typography.fontFamily,
    typography.fontSizePx,
    typography.lineHeight,
    typography.screenWidthPct,
    typography.paragraphSpacingEm,
    typography.align,
    typography.customCss,
    measurePagination,
    applyHorizontalScroll,
    scrollElementIntoSpread,
    onStartAtEndConsumed,
  ]);

  const stepIntraPage = useCallback(
    (delta: 1 | -1): boolean => {
      if (!isPaginated) return false;
      const total = Math.max(1, totalSpreadsRef.current);
      const next = spreadIndexRef.current + delta;
      if (next >= 0 && next < total) {
        applyHorizontalScroll(next, "smooth");
        return true;
      }
      return false;
    },
    [applyHorizontalScroll, isPaginated],
  );

  const stepOrChangeChapter = useCallback(
    (delta: 1 | -1) => {
      if (stepIntraPage(delta)) return;
      if (!chapter) return;
      if (delta === 1 && chapter.chapterIndex < chapter.totalChapters - 1) {
        onNext();
      } else if (delta === -1 && chapter.chapterIndex > 0) {
        if (onPrevToEnd) onPrevToEnd();
        else onPrev();
      }
    },
    [chapter, onNext, onPrev, onPrevToEnd, stepIntraPage],
  );

  // Expose imperative page-turn handle so ReaderView keyboard navigation turns pages first
  useEffect(() => {
    if (!navRef) return;
    navRef.current = {
      stepPage: stepIntraPage,
      goFirst: () => {
        if (!isPaginated || spreadIndexRef.current <= 0) return false;
        applyHorizontalScroll(0, "smooth");
        return true;
      },
      goLast: () => {
        if (!isPaginated) return false;
        const last = Math.max(0, totalSpreadsRef.current - 1);
        if (spreadIndexRef.current >= last) return false;
        applyHorizontalScroll(last, "smooth");
        return true;
      },
    };
    return () => {
      navRef.current = null;
    };
  }, [applyHorizontalScroll, isPaginated, navRef, stepIntraPage]);

  // Convert vertical mouse wheel into smooth horizontal page turns in paginated modes
  useEffect(() => {
    if (!isPaginated) return;
    const vp = viewportRef.current;
    if (!vp) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      const scaleMult = e.deltaMode === 1 ? 28 : e.deltaMode === 2 ? 400 : 1;
      const dx = e.deltaX * scaleMult;
      const dy = e.deltaY * scaleMult;

      // Let trackpad horizontal gestures scroll & snap natively
      if (Math.abs(dx) >= Math.abs(dy)) return;
      if (Math.abs(dy) < 4) return;

      e.preventDefault();
      const now = performance.now();
      if (now - lastWheelTimeRef.current > 180) {
        wheelAccumRef.current = 0;
      }
      lastWheelTimeRef.current = now;
      if (now - wheelCooldownRef.current < 220) {
        wheelAccumRef.current = 0;
        return;
      }

      wheelAccumRef.current += dy;
      if (Math.abs(wheelAccumRef.current) >= 36) {
        const dir: 1 | -1 = wheelAccumRef.current > 0 ? 1 : -1;
        wheelAccumRef.current = 0;
        wheelCooldownRef.current = now;
        stepOrChangeChapter(dir);
      }
    };

    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, [isPaginated, chapter?.chapterIndex, loading, stepOrChangeChapter]);

  // Record reading pace when leaving a chapter
  useEffect(() => {
    return () => {
      if (wordCount > 50) {
        recordBookReadingSample(comicId, wordCount, Date.now() - chapterStartTimeRef.current);
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [comicId, wordCount]);

  // Save anchor on vertical scroll (scroll mode)
  const handleScroll = () => {
    if (isPaginated) return;
    const el = scrollRef.current;
    if (!el || !chapter) return;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    const ratio = Math.max(0, Math.min(1, el.scrollTop / maxScroll));
    scrollRatioRef.current = ratio;
    setScrollRatio(ratio);
    saveEpubAnchor(comicId, {
      chapterIndex: chapter.chapterIndex,
      scrollRatio: ratio,
      updatedAt: Date.now(),
    });
  };

  // Sync spread index & save anchor on horizontal scroll / touch drag (paginated modes)
  const handlePaginatedScroll = () => {
    if (!isPaginated || !chapter) return;
    if (performance.now() < programmaticScrollUntilRef.current) return;
    const vp = viewportRef.current;
    if (!vp) return;
    const stride = Math.max(1, metricsRef.current.pageStride);
    const total = Math.max(1, totalSpreadsRef.current);
    const idx = Math.max(0, Math.min(total - 1, Math.round(vp.scrollLeft / stride)));
    if (idx !== spreadIndexRef.current) {
      spreadIndexRef.current = idx;
      setSpreadIndex(idx);
    }
    const ratio = total > 1 ? idx / (total - 1) : 0;
    scrollRatioRef.current = ratio;
    setScrollRatio(ratio);
    saveEpubAnchor(comicId, {
      chapterIndex: chapter.chapterIndex,
      scrollRatio: ratio,
      updatedAt: Date.now(),
    });
  };

  const clearSelectionToolbar = useCallback(() => {
    setSelectedText("");
    setSelectionAnchor(null);
    setSelectionBarPos(null);
    setNoteDraft("");
    setShowNoteInput(false);
    setIsDraggingSelectionBar(false);
    selectionBarDraggedRef.current = false;
    selectionDragRef.current = null;
    window.getSelection?.()?.removeAllRanges();
  }, []);

  // Track text selection for highlight/note/TTS/dictionary bar
  useEffect(() => {
    const onSelectionChange = () => {
      const selObj = window.getSelection?.();
      const sel = selObj?.toString().trim() ?? "";
      if (sel.length >= 2 && sel.length <= 1200) {
        if (sel !== selectedTextRef.current) {
          selectionBarDraggedRef.current = false;
        }
        setSelectedText(sel);
        if (!selectionBarDraggedRef.current && selObj && selObj.rangeCount > 0) {
          try {
            const rect = selObj.getRangeAt(0).getBoundingClientRect();
            if (rect.width > 0 || rect.height > 0) {
              setSelectionAnchor({
                left: rect.left,
                right: rect.right,
                top: rect.top,
                bottom: rect.bottom,
              });
            }
          } catch {
            // Ignore detached range errors
          }
        }
      } else if (sel.length === 0 && !showNoteInput) {
        setSelectedText("");
        setSelectionAnchor(null);
        setSelectionBarPos(null);
        setIsDraggingSelectionBar(false);
        selectionBarDraggedRef.current = false;
        selectionDragRef.current = null;
      }
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, [showNoteInput]);

  // Always position the selection toolbar directly above the highlighted text initially
  useLayoutEffect(() => {
    if (!selectedText || selectionBarDraggedRef.current) return;
    const bar = selectionBarRef.current;
    if (!bar) return;
    const winW = typeof window !== "undefined" ? window.innerWidth : 1024;
    const winH = typeof window !== "undefined" ? window.innerHeight : 768;
    const margin = 12;
    const gap = 10;
    const barRect = bar.getBoundingClientRect();
    const barW = barRect.width || 320;
    const barH = barRect.height || 44;

    if (!selectionAnchor) {
      setSelectionBarPos({
        left: Math.max(margin, Math.round((winW - barW) / 2)),
        top: Math.max(margin, Math.round(winH * 0.2)),
      });
      return;
    }

    const centerX = (selectionAnchor.left + selectionAnchor.right) / 2;
    const left = Math.max(
      margin,
      Math.min(winW - barW - margin, Math.round(centerX - barW / 2)),
    );
    const preferredTop = Math.round(selectionAnchor.top - barH - gap);
    let top = preferredTop;
    if (preferredTop < margin) {
      const belowTop = Math.round(selectionAnchor.bottom + gap);
      top =
        belowTop + barH <= winH - margin
          ? belowTop
          : Math.max(margin, Math.min(winH - barH - margin, preferredTop));
    }
    setSelectionBarPos({ left, top });
  }, [selectedText, selectionAnchor, showNoteInput]);

  const handleSelectionBarPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const target = e.target as HTMLElement;
    if (target.closest("button, input, textarea")) return;
    const bar = selectionBarRef.current;
    if (!bar) return;
    e.preventDefault();
    const rect = bar.getBoundingClientRect();
    selectionDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origLeft: selectionBarPos?.left ?? rect.left,
      origTop: selectionBarPos?.top ?? rect.top,
    };
    setIsDraggingSelectionBar(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleSelectionBarPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = selectionDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const bar = selectionBarRef.current;
    const barRect = bar?.getBoundingClientRect();
    const barW = barRect?.width || 320;
    const barH = barRect?.height || 44;
    const winW = typeof window !== "undefined" ? window.innerWidth : 1024;
    const winH = typeof window !== "undefined" ? window.innerHeight : 768;
    const margin = 8;
    const left = Math.max(
      margin,
      Math.min(winW - barW - margin, Math.round(drag.origLeft + (e.clientX - drag.startX))),
    );
    const top = Math.max(
      margin,
      Math.min(winH - barH - margin, Math.round(drag.origTop + (e.clientY - drag.startY))),
    );
    selectionBarDraggedRef.current = true;
    setSelectionBarPos({ left, top });
  };

  const handleSelectionBarPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = selectionDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    selectionDragRef.current = null;
    setIsDraggingSelectionBar(false);
  };

  const handleSpeak = (text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      onNotify?.("Text-to-speech is not available in this WebView.");
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    if (bookLanguage) utter.lang = bookLanguage;
    utter.onend = () => {
      setIsSpeaking(false);
      setIsSpeechPaused(false);
    };
    utter.onerror = () => {
      setIsSpeaking(false);
      setIsSpeechPaused(false);
    };
    setIsSpeaking(true);
    setIsSpeechPaused(false);
    window.speechSynthesis.speak(utter);
  };

  const handleTogglePauseSpeech = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      setIsSpeechPaused(false);
    } else {
      window.speechSynthesis.pause();
      setIsSpeechPaused(true);
    }
  };

  const handleStopSpeech = () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setIsSpeechPaused(false);
  };

  const handleContentClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest("button, input, textarea, .epub-selection-bar, .epub-footnote-popup, .epub-page-footer, .epub-edge-nav")) {
      return;
    }

    // Tap-to-zoom image lightbox
    const img = target.closest("img");
    if (img && img.getAttribute("src")) {
      e.preventDefault();
      e.stopPropagation();
      setLightboxSrc(img.getAttribute("src"));
      return;
    }

    // Internal/external/footnote links
    const link = target.closest("a");
    if (link) {
      e.preventDefault();
      e.stopPropagation();
      const ext = link.getAttribute("data-external-href");
      if (ext) {
        setExternalUrlPrompt(ext);
        return;
      }
      const chAttr = link.getAttribute("data-epub-chapter");
      const frag = link.getAttribute("data-epub-frag");
      const isNoteRef = link.getAttribute("data-epub-noteref") === "1";

      if (frag && chapter && (chAttr === null || Number(chAttr) === chapter.chapterIndex)) {
        const dest = sheetRef.current?.querySelector<HTMLElement>(
          `#${CSS.escape ? CSS.escape(frag) : frag}`,
        );
        if (dest) {
          if (isNoteRef) {
            setFootnoteText(dest.textContent?.trim() || "(Empty note)");
            return;
          }
          if (isPaginated) {
            scrollElementIntoSpread(dest, "smooth");
            return;
          }
          if (typeof dest.scrollIntoView === "function") {
            dest.scrollIntoView({ behavior: "smooth", block: "start" });
            return;
          }
        }
      }
      if (chAttr !== null && onJumpToChapter) {
        const idx = Number(chAttr);
        if (Number.isFinite(idx)) {
          onJumpToChapter(idx, frag);
          return;
        }
      }
      return;
    }

    // Never toggle HUD or turn page when tapping to dismiss an existing text selection/highlight
    if (hadSelectionOnPointerDownRef.current) {
      hadSelectionOnPointerDownRef.current = false;
      return;
    }

    // Never toggle HUD or turn page while selecting text
    const sel = window.getSelection?.()?.toString().trim() ?? "";
    if (sel.length > 0) return;

    // Edge taps (left/right = turn page horizontally in paginated mode, center = toggle HUD)
    const rect = (isPaginated ? viewportRef.current : scrollRef.current)?.getBoundingClientRect();
    if (rect && rect.width > 0) {
      const relX = (e.clientX - rect.left) / rect.width;
      if (isPaginated) {
        const rtl = readingDirection === "rtl";
        if (relX < 0.18) {
          stepOrChangeChapter(rtl ? 1 : -1);
          return;
        }
        if (relX > 0.82) {
          stepOrChangeChapter(rtl ? -1 : 1);
          return;
        }
      }
    }

    onToggleHud();
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const liveSel = window.getSelection?.()?.toString().trim() ?? "";
    hadSelectionOnPointerDownRef.current =
      liveSel.length > 0 || selectedTextRef.current.length > 0;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      pinchStartDistRef.current = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      swipeStartRef.current = null;
    } else if (pointersRef.current.size === 1 && e.pointerType === "touch") {
      swipeStartRef.current = { x: e.clientX, y: e.clientY, time: performance.now() };
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2 && pinchStartDistRef.current && onAdjustFontSize) {
      const [p1, p2] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const delta = dist - pinchStartDistRef.current;
      if (Math.abs(delta) > 36) {
        onAdjustFontSize(delta > 0 ? 1 : -1);
        pinchStartDistRef.current = dist;
      }
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchStartDistRef.current = null;
    }
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || e.pointerType !== "touch") return;
    const sel = window.getSelection?.()?.toString().trim() ?? "";
    if (sel.length > 0) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const elapsed = performance.now() - start.time;
    // In paginated mode, native touch horizontal scrolling + scroll-snap drives page turns.
    if (!isPaginated && elapsed < 600 && Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (dx < 0) onNext();
      else onPrev();
    }
  };

  if (error) {
    return (
      <div className="reader-stage">
        <div className="reader-error-card" role="alert">
          <h3>{translate(lang, "readerErrorTitle")}</h3>
          <p>{error}</p>
          <button type="button" className="btn" onClick={onRetry}>
            {translate(lang, "readerRetry")}
          </button>
        </div>
      </div>
    );
  }

  if (loading || !chapter) {
    return (
      <div className="reader-stage">
        <p style={{ fontFamily: "var(--font-mono)", color: "var(--text-secondary)" }}>
          {translate(lang, "loadingPage")}
        </p>
      </div>
    );
  }

  const clampedScreenWidthPct =
    typography.screenWidthPct !== null &&
    typography.screenWidthPct !== undefined &&
    Number.isFinite(typography.screenWidthPct)
      ? Math.max(35, Math.min(100, Math.round(typography.screenWidthPct)))
      : null;

  const sheetStyle = {
    "--epub-font-family": fontFamilyCss(typography.fontFamily),
    "--epub-font-size": `${typography.fontSizePx}px`,
    "--epub-line-height": String(typography.lineHeight),
    "--epub-max-width": `${typography.marginCh}ch`,
    ...(clampedScreenWidthPct !== null
      ? { "--epub-screen-width": `${clampedScreenWidthPct}%` }
      : undefined),
    "--epub-para-gap": `${typography.paragraphSpacingEm}em`,
    "--epub-align": typography.align,
    "--epub-hyphens": typography.hyphens ? "auto" : "none",
  } as CSSProperties;

  const scrollContainerStyle: CSSProperties | undefined =
    clampedScreenWidthPct !== null
      ? ({ "--epub-screen-width": `${clampedScreenWidthPct}%` } as CSSProperties)
      : undefined;

  const bookPct =
    chapter.totalChapters > 0
      ? Math.round(
          ((chapter.chapterIndex + scrollRatio) / Math.max(1, chapter.totalChapters)) * 100,
        )
      : 0;
  const minsLeft = estimateMinutesLeft(wordCount, scrollRatio, getBookWpm(comicId));

  const layoutClass =
    typography.layout === "paginated-2"
      ? " epub-layout-paginated-2"
      : typography.layout === "paginated-1"
        ? " epub-layout-paginated-1"
        : "";
  const writingClass = typography.writingMode === "vertical" ? " epub-writing-vertical" : "";
  const overrideClass = typography.overridePublisherStyles ? "" : " epub-keep-publisher-colors";
  const dimClass = typography.dimDarkImages ? "" : " epub-no-dim-images";

  const customWidthClass = clampedScreenWidthPct !== null ? " epub-custom-width" : "";
  const isFirstSpread = spreadIndex <= 0;
  const isLastSpread = spreadIndex >= totalSpreads - 1;
  const spreadLabel = formatEpubSpreadLabel(
    spreadIndex,
    totalSpreads,
    metrics.columnsPerSpread,
    totalColumns,
  );
  const canStepPrev = !isFirstSpread || chapter.chapterIndex > 0;
  const canStepNext = !isLastSpread || chapter.chapterIndex < chapter.totalChapters - 1;

  const columnsStyle: CSSProperties = {
    width: `${Math.max(120, metrics.viewportW - metrics.padX * 2)}px`,
    height: `${metrics.viewportH}px`,
    paddingLeft: `${metrics.padX}px`,
    paddingRight: `${metrics.padX}px`,
    columnWidth: `${metrics.columnWidth}px`,
    columnGap: `${metrics.columnGap}px`,
    columnFill: "auto",
    boxSizing: "content-box",
    ["--epub-page-height" as string]: `${metrics.viewportH}px`,
  };

  const chapterBody = (
    <>
      {/* In paginated modes the title lives in the fixed footer, not in the column flow */}
      {!isPaginated && <h1 className="text-reader-chapter">{chapter.title}</h1>}
      {renderedHtml ? (
        <div
          className="epub-rich-body"
          dangerouslySetInnerHTML={{ __html: renderedHtml }}
        />
      ) : (
        chapter.paragraphs.map((para, i) => {
          if (chapterHighlights.length === 0) {
            return (
              <p key={i} className="text-reader-para">
                {para}
              </p>
            );
          }
          const matching = chapterHighlights.find((h) => para.includes(h.text.trim()));
          if (!matching) {
            return (
              <p key={i} className="text-reader-para">
                {para}
              </p>
            );
          }
          const needle = matching.text.trim();
          const idx = para.indexOf(needle);
          return (
            <p key={i} className="text-reader-para">
              {para.slice(0, idx)}
              <mark
                className={`epub-user-hl epub-user-hl-${matching.color}`}
                data-hl-id={matching.id}
                title={matching.note.trim() || undefined}
              >
                {para.slice(idx, idx + needle.length)}
              </mark>
              {para.slice(idx + needle.length)}
            </p>
          );
        })
      )}

      {!isPaginated && (
      <nav className="text-reader-nav" aria-label="Chapter navigation">
        <button
          type="button"
          className="btn"
          disabled={chapter.chapterIndex <= 0}
          onClick={(e) => {
            e.stopPropagation();
            if (onPrevToEnd) onPrevToEnd();
            else onPrev();
          }}
        >
          ← {translate(lang, "prevPage")}
        </button>
        <span style={{ fontFamily: "var(--font-mono)", alignSelf: "center" }}>
          {translate(lang, "chapterIndicator", {
            current: chapter.chapterIndex + 1,
            total: chapter.totalChapters,
          })}
        </span>
        <button
          type="button"
          className={`btn${isPaginated ? " btn-accent" : ""}`}
          disabled={chapter.chapterIndex >= chapter.totalChapters - 1}
          onClick={(e) => {
            e.stopPropagation();
            onNext();
          }}
        >
          {translate(lang, "nextPage")} →
        </button>
      </nav>
      )}
    </>
  );

  return (
    <div
      ref={scrollRef}
      className={`text-reader-scroll${layoutClass}${writingClass}${overrideClass}${dimClass}${customWidthClass}${isPaginated ? " epub-paginated" : ""}`}
      style={scrollContainerStyle}
      onScroll={handleScroll}
      onClick={handleContentClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {typography.customCss.trim() && sanitizeCustomCss(typography.customCss) && (
        <style>{`.text-reader-sheet { ${sanitizeCustomCss(typography.customCss)} }`}</style>
      )}

      {/* Back/Forward history bar (shown with HUD; dismissible) */}
      {hudVisible && (canGoBack || canGoForward) && (
        <div className="epub-history-bar" onClick={(e) => e.stopPropagation()}>
          {canGoBack && (
            <button type="button" className="chip" onClick={onHistoryBack}>
              ← Back
            </button>
          )}
          {canGoForward && (
            <button type="button" className="chip" onClick={onHistoryForward}>
              Forward →
            </button>
          )}
          {onClearHistory && (
            <button
              type="button"
              className="chip"
              aria-label="Dismiss navigation history"
              onClick={onClearHistory}
            >
              ×
            </button>
          )}
        </div>
      )}

      {/* Active TTS mini-bar */}
      {isSpeaking && (
        <div className="epub-tts-bar" role="status" onClick={(e) => e.stopPropagation()}>
          <span>{isSpeechPaused ? "Speech paused" : "Reading aloud…"}</span>
          <button type="button" className="chip" onClick={handleTogglePauseSpeech}>
            {isSpeechPaused ? "Resume" : "Pause"}
          </button>
          <button type="button" className="chip" onClick={handleStopSpeech}>
            Stop
          </button>
        </div>
      )}

      {isPaginated ? (
        <article
          ref={sheetRef}
          className="text-reader-sheet epub-paginated-sheet"
          style={sheetStyle}
          lang={bookLanguage || undefined}
          role="document"
          aria-label={chapter.title}
        >
          <div className="epub-book-stage">
            <button
              type="button"
              className="epub-edge-nav epub-edge-nav-prev"
              aria-label={
                isFirstSpread && chapter.chapterIndex > 0
                  ? "Previous chapter"
                  : "Previous page"
              }
              title={
                isFirstSpread && chapter.chapterIndex > 0
                  ? "Previous chapter"
                  : "Previous page"
              }
              disabled={!canStepPrev}
              onClick={(e) => {
                e.stopPropagation();
                stepOrChangeChapter(-1);
              }}
            >
              ‹
            </button>

            <div className="epub-viewport-shell">
              <div
                ref={viewportRef}
                className="epub-page-viewport"
                onScroll={handlePaginatedScroll}
                role="region"
                aria-label={`${chapter.title} pages`}
              >
                <div
                  className="epub-columns-track"
                  style={{ minWidth: `${totalSpreads * metrics.pageStride}px` }}
                >
                  {Array.from({ length: totalSpreads }, (_, k) => (
                    <span
                      key={k}
                      className="epub-snap-point"
                      aria-hidden="true"
                      style={{ left: `${k * metrics.pageStride}px` }}
                    />
                  ))}
                  {metrics.columnsPerSpread === 2 &&
                    Array.from({ length: totalSpreads }, (_, k) => (
                      <div
                        key={`spine-${k}`}
                        className="epub-spine-rule"
                        aria-hidden="true"
                        style={{ left: `${k * metrics.pageStride + metrics.pageStride / 2}px` }}
                      />
                    ))}
                  <div
                    ref={columnsRef}
                    className={`epub-columns${metrics.columnsPerSpread === 2 ? " is-spread" : ""}`}
                    style={columnsStyle}
                  >
                    {chapterBody}
                  </div>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="epub-edge-nav epub-edge-nav-next"
              aria-label={
                isLastSpread && chapter.chapterIndex < chapter.totalChapters - 1
                  ? "Next chapter"
                  : "Next page"
              }
              title={
                isLastSpread && chapter.chapterIndex < chapter.totalChapters - 1
                  ? "Next chapter"
                  : "Next page"
              }
              disabled={!canStepNext}
              onClick={(e) => {
                e.stopPropagation();
                stepOrChangeChapter(1);
              }}
            >
              ›
            </button>
          </div>

          <footer
            className="epub-page-footer"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="epub-footer-title">{chapter.title}</span>
            <div className="epub-page-footer-controls">
              <button
                type="button"
                className="chip"
                data-testid="epub-prev-page"
                disabled={!canStepPrev}
                onClick={() => stepOrChangeChapter(-1)}
              >
                ← {isFirstSpread && chapter.chapterIndex > 0 ? "Prev ch." : "Prev"}
              </button>
              <span className="epub-page-indicator" data-testid="epub-page-indicator">
                {spreadLabel}
                {typography.showLightFooter && ` · ${bookPct}% · ~${minsLeft}m`}
              </span>
              <button
                type="button"
                className="chip epub-next-btn"
                data-testid="epub-next-page"
                disabled={!canStepNext}
                onClick={() => stepOrChangeChapter(1)}
              >
                {isLastSpread && chapter.chapterIndex < chapter.totalChapters - 1
                  ? "Next ch."
                  : "Next"}{" "}
                →
              </button>
            </div>
            <span className="epub-page-chapter-meta">
              {translate(lang, "chapterIndicator", {
                current: chapter.chapterIndex + 1,
                total: chapter.totalChapters,
              })}
            </span>
          </footer>
        </article>
      ) : (
        <article
          ref={sheetRef}
          className="text-reader-sheet"
          style={sheetStyle}
          lang={bookLanguage || undefined}
          role="document"
          aria-label={chapter.title}
        >
          {chapterBody}
        </article>
      )}

      {/* Optional serene light footer when HUD is hidden (scroll / vertical mode only) */}
      {!isPaginated && !hudVisible && typography.showLightFooter && (
        <div className="epub-light-footer" aria-hidden="true">
          <span className="epub-footer-title">{chapter.title}</span>
          <span>
            {bookPct}% · ~{minsLeft} min left in chapter
          </span>
        </div>
      )}

      {/* Text selection popover: starts above highlighted text, draggable */}
      {selectedText && (
        <div
          ref={selectionBarRef}
          className={`epub-selection-bar${isDraggingSelectionBar ? " is-dragging" : ""}`}
          style={
            selectionBarPos
              ? { left: `${selectionBarPos.left}px`, top: `${selectionBarPos.top}px` }
              : { visibility: "hidden", left: 0, top: 0 }
          }
          role="toolbar"
          aria-label="Selection actions"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={handleSelectionBarPointerDown}
          onPointerMove={handleSelectionBarPointerMove}
          onPointerUp={handleSelectionBarPointerUp}
          onPointerCancel={handleSelectionBarPointerUp}
        >
          <span
            className="epub-selection-drag-handle"
            aria-label="Drag toolbar"
            title="Drag to move"
          >
            ⋮⋮
          </span>
          {(["yellow", "green", "blue", "pink"] as EpubHighlightColor[]).map((color) => (
            <button
              key={color}
              type="button"
              className="chip"
              aria-label={`Highlight ${color}`}
              onClick={() => {
                onAddHighlight?.(selectedText, color, noteDraft);
                clearSelectionToolbar();
              }}
            >
              <span className={`epub-hl-dot epub-hl-${color}`} />
            </button>
          ))}
          <button
            type="button"
            className="chip"
            onClick={() => setShowNoteInput((v) => !v)}
          >
            + Note
          </button>
          <button
            type="button"
            className="chip"
            onClick={() => handleSpeak(selectedText)}
          >
            Speak
          </button>
          {showNoteInput && (
            <div style={{ display: "flex", gap: "0.35rem", width: "100%", marginTop: "0.35rem" }}>
              <input
                type="text"
                className="inline-create-input"
                style={{ flex: 1 }}
                placeholder="Add a note for this passage…"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
              />
              <button
                type="button"
                className="chip active"
                onClick={() => {
                  onAddHighlight?.(selectedText, "yellow", noteDraft);
                  clearSelectionToolbar();
                }}
              >
                Save
              </button>
            </div>
          )}
        </div>
      )}

      {/* Inline footnote popup */}
      {footnoteText && (
        <div
          className="epub-footnote-popup"
          role="dialog"
          aria-label="Footnote"
          onClick={(e) => e.stopPropagation()}
        >
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.4rem" }}>
            <strong style={{ fontFamily: "var(--font-mono)", fontSize: "0.78rem" }}>NOTE</strong>
            <button type="button" className="chip" onClick={() => setFootnoteText(null)}>
              Close
            </button>
          </div>
          <p style={{ margin: 0, lineHeight: 1.55 }}>{footnoteText}</p>
        </div>
      )}

      {/* External link confirmation */}
      {externalUrlPrompt && (
        <div
          className="epub-footnote-popup"
          role="dialog"
          aria-label="Open external link"
          onClick={(e) => e.stopPropagation()}
        >
          <p style={{ margin: "0 0 0.5rem", fontSize: "0.85rem", wordBreak: "break-all" }}>
            Open external link in your browser?
            <br />
            <code>{externalUrlPrompt}</code>
          </p>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button
              type="button"
              className="btn btn-accent"
              onClick={() => {
                const url = externalUrlPrompt;
                setExternalUrlPrompt(null);
                if (isTauriRuntime()) {
                  void openExternalUrl(url).catch((err) => {
                    onNotify?.(String(err));
                  });
                } else {
                  window.open(url, "_blank", "noopener,noreferrer");
                }
              }}
            >
              Open ↗
            </button>
            <button type="button" className="btn" onClick={() => setExternalUrlPrompt(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Image tap-to-zoom lightbox */}
      {lightboxSrc && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          onClick={() => setLightboxSrc(null)}
        >
          <img
            src={lightboxSrc}
            alt="Zoomed illustration"
            style={{
              maxWidth: "94vw",
              maxHeight: "92vh",
              objectFit: "contain",
              border: "var(--border-width) solid var(--ink-border)",
              boxShadow: "var(--shadow-offset)",
            }}
          />
        </div>
      )}
    </div>
  );
}
