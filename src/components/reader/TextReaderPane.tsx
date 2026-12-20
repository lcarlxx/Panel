import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { TextChapterDto } from "../../types/panel";
import { epubAssetUrl, isTauriRuntime, openExternalUrl } from "../../lib/tauri";
import { translate } from "../../i18n";
import {
  estimateMinutesLeft,
  fontFamilyCss,
  getBookWpm,
  loadEpubAnchor,
  recordBookReadingSample,
  saveEpubAnchor,
  type EpubHighlightColor,
  type EpubTypography,
} from "../../lib/epubStore";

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
  searchQuery?: string;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onPrev: () => void;
  onNext: () => void;
  onJumpToChapter?: (chapterIndex: number, fragment?: string | null) => void;
  onHistoryBack?: () => void;
  onHistoryForward?: () => void;
  onAddHighlight?: (text: string, color: EpubHighlightColor, note: string) => void;
  onAdjustFontSize?: (deltaPx: number) => void;
  onRetry: () => void;
  onToggleHud: () => void;
  onNotify?: (msg: string) => void;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function injectAssetUrlsAndSearch(
  html: string,
  comicId: number,
  searchQuery?: string,
): string {
  let out = html.replace(/data-epub-src="([^"]+)"/g, (_m, p1: string) => {
    const url = epubAssetUrl(comicId, p1);
    return `src="${url}" data-epub-src="${p1}" loading="lazy" decoding="async"`;
  });
  const q = searchQuery?.trim();
  if (q && q.length >= 2) {
    const re = new RegExp(`(${escapeRegExp(q)})(?![^<]*>)`, "gi");
    out = out.replace(re, '<mark class="epub-search-hit">$1</mark>');
  }
  return out;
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
  searchQuery,
  canGoBack = false,
  canGoForward = false,
  onPrev,
  onNext,
  onJumpToChapter,
  onHistoryBack,
  onHistoryForward,
  onAddHighlight,
  onAdjustFontSize,
  onRetry,
  onToggleHud,
  onNotify,
}: TextReaderPaneProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const [scrollRatio, setScrollRatio] = useState(0);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [footnoteText, setFootnoteText] = useState<string | null>(null);
  const [externalUrlPrompt, setExternalUrlPrompt] = useState<string | null>(null);
  const [selectedText, setSelectedText] = useState<string>("");
  const [noteDraft, setNoteDraft] = useState<string>("");
  const [showNoteInput, setShowNoteInput] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const chapterStartTimeRef = useRef<number>(Date.now());
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartDistRef = useRef<number | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const wordCount = useMemo(() => {
    if (!chapter) return 0;
    return chapter.paragraphs.join(" ").split(/\s+/).filter(Boolean).length;
  }, [chapter]);

  const renderedHtml = useMemo(() => {
    if (!chapter?.html) return null;
    return injectAssetUrlsAndSearch(chapter.html, comicId, searchQuery);
  }, [chapter?.html, comicId, searchQuery]);

  // Restore saved intra-chapter anchor or target fragment on chapter load
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !chapter) return;
    chapterStartTimeRef.current = Date.now();

    if (pendingFragment) {
      const target = sheetRef.current?.querySelector<HTMLElement>(
        `#${CSS.escape ? CSS.escape(pendingFragment) : pendingFragment}`,
      );
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "auto", block: "start" });
        return;
      }
    }

    const anchor = loadEpubAnchor(comicId);
    if (anchor && anchor.chapterIndex === chapter.chapterIndex) {
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      el.scrollTop = Math.round(anchor.scrollRatio * maxScroll);
      setScrollRatio(anchor.scrollRatio);
    } else {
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
  }, [comicId, chapter, pendingFragment, searchQuery]);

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

  // Save anchor on scroll
  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el || !chapter) return;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    const ratio = Math.max(0, Math.min(1, el.scrollTop / maxScroll));
    setScrollRatio(ratio);
    saveEpubAnchor(comicId, {
      chapterIndex: chapter.chapterIndex,
      scrollRatio: ratio,
      updatedAt: Date.now(),
    });
  };

  // Track text selection for highlight/note/TTS/dictionary bar
  useEffect(() => {
    const onSelectionChange = () => {
      const sel = window.getSelection?.()?.toString().trim() ?? "";
      if (sel.length >= 2 && sel.length <= 1200) {
        setSelectedText(sel);
      } else if (sel.length === 0 && !showNoteInput) {
        setSelectedText("");
      }
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, [showNoteInput]);

  const handleSpeak = (text: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      onNotify?.("Text-to-speech is not available in this WebView.");
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    if (bookLanguage) utter.lang = bookLanguage;
    utter.onend = () => setIsSpeaking(false);
    utter.onerror = () => setIsSpeaking(false);
    setIsSpeaking(true);
    window.speechSynthesis.speak(utter);
  };

  const handleStopSpeech = () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  };

  const handleContentClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest("button, input, textarea, .epub-selection-bar, .epub-footnote-popup")) {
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

    // Never toggle HUD or turn page while selecting text
    const sel = window.getSelection?.()?.toString().trim() ?? "";
    if (sel.length > 0) return;

    // Edge taps (left 22% = prev, right 22% = next, center = toggle HUD)
    const rect = scrollRef.current?.getBoundingClientRect();
    if (rect && rect.width > 0) {
      const relX = (e.clientX - rect.left) / rect.width;
      if (typography.layout !== "scroll") {
        if (relX < 0.22) {
          if (scrollRef.current && scrollRef.current.scrollLeft > 10) {
            scrollRef.current.scrollBy({ left: -scrollRef.current.clientWidth, behavior: "smooth" });
          } else {
            onPrev();
          }
          return;
        }
        if (relX > 0.78) {
          const el = scrollRef.current;
          if (el && el.scrollLeft + el.clientWidth < el.scrollWidth - 10) {
            el.scrollBy({ left: el.clientWidth, behavior: "smooth" });
          } else {
            onNext();
          }
          return;
        }
      }
    }

    onToggleHud();
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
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
    if (elapsed < 600 && Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.4) {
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

  const sheetStyle = {
    "--epub-font-family": fontFamilyCss(typography.fontFamily),
    "--epub-font-size": `${typography.fontSizePx}px`,
    "--epub-line-height": String(typography.lineHeight),
    "--epub-max-width": `${typography.marginCh}ch`,
    "--epub-para-gap": `${typography.paragraphSpacingEm}em`,
    "--epub-align": typography.align,
  } as CSSProperties;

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

  return (
    <div
      ref={scrollRef}
      className={`text-reader-scroll${layoutClass}${writingClass}${overrideClass}${dimClass}`}
      onScroll={handleScroll}
      onClick={handleContentClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {typography.customCss.trim() && (
        <style>{`.text-reader-sheet { ${typography.customCss} }`}</style>
      )}

      {/* Back/Forward history bar after following links */}
      {(canGoBack || canGoForward) && (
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
        </div>
      )}

      {/* Active TTS mini-bar */}
      {isSpeaking && (
        <div className="epub-tts-bar" role="status" onClick={(e) => e.stopPropagation()}>
          <span>Reading aloud…</span>
          <button type="button" className="chip" onClick={handleStopSpeech}>
            Stop
          </button>
        </div>
      )}

      <article
        ref={sheetRef}
        className="text-reader-sheet"
        style={sheetStyle}
        lang={bookLanguage || undefined}
        role="document"
        aria-label={chapter.title}
      >
        <h1 className="text-reader-chapter">{chapter.title}</h1>
        {renderedHtml ? (
          <div
            className="epub-rich-body"
            dangerouslySetInnerHTML={{ __html: renderedHtml }}
          />
        ) : (
          chapter.paragraphs.map((para, i) => (
            <p key={i} className="text-reader-para">
              {para}
            </p>
          ))
        )}

        <nav className="text-reader-nav" aria-label="Chapter navigation">
          <button
            type="button"
            className="btn"
            disabled={chapter.chapterIndex <= 0}
            onClick={onPrev}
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
            className="btn"
            disabled={chapter.chapterIndex >= chapter.totalChapters - 1}
            onClick={onNext}
          >
            {translate(lang, "nextPage")} →
          </button>
        </nav>
      </article>

      {/* Optional serene light footer when HUD is hidden */}
      {!hudVisible && typography.showLightFooter && (
        <div className="epub-light-footer" aria-hidden="true">
          <span className="epub-footer-title">{chapter.title}</span>
          <span>
            {bookPct}% · ~{minsLeft} min left in chapter
          </span>
        </div>
      )}

      {/* Text selection popover: Highlights, Note, TTS, Dictionary lookup */}
      {selectedText && (
        <div
          className="epub-selection-bar"
          role="toolbar"
          aria-label="Selection actions"
          onClick={(e) => e.stopPropagation()}
        >
          {(["yellow", "green", "blue", "pink"] as EpubHighlightColor[]).map((color) => (
            <button
              key={color}
              type="button"
              className="chip"
              aria-label={`Highlight ${color}`}
              onClick={() => {
                onAddHighlight?.(selectedText, color, noteDraft);
                setSelectedText("");
                setNoteDraft("");
                setShowNoteInput(false);
                window.getSelection?.()?.removeAllRanges();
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
          <button
            type="button"
            className="chip"
            onClick={() => {
              const q = encodeURIComponent(selectedText.slice(0, 80));
              setExternalUrlPrompt(`https://en.wiktionary.org/wiki/${q}`);
            }}
          >
            Define ↗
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
                  setSelectedText("");
                  setNoteDraft("");
                  setShowNoteInput(false);
                  window.getSelection?.()?.removeAllRanges();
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
                  void openExternalUrl(url);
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
