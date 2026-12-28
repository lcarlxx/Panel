import {
  memo,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { ComicRecord } from "../../types/panel";
import { coverThumbUrl } from "../../lib/tauri";
import { formatComicSubmeta, readingProgressPercent } from "../../lib/formatMeta";
import { translate } from "../../i18n";

interface ComicCardProps {
  comic: ComicRecord;
  lang: string;
  thumbVersion: number;
  onOpen: (comic: ComicRecord) => void;
  onPeek?: (comic: ComicRecord) => void;
  showFormatBadge?: boolean;
}

export const ComicCard = memo(function ComicCard({
  comic,
  lang,
  thumbVersion,
  onOpen,
  onPeek,
  showFormatBadge = true,
}: ComicCardProps) {
  const hasError = Boolean(comic.errorMessage);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const holdTimerRef = useRef<number | null>(null);
  const suppressMenuCleanupRef = useRef<(() => void) | null>(null);
  const heldRef = useRef(false);

  useEffect(() => {
    setImgFailed(false);
  }, [thumbVersion, comic.id, comic.coverPageIndex]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
      suppressMenuCleanupRef.current?.();
      suppressMenuCleanupRef.current = null;
    };
  }, []);

  const clearHold = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    heldRef.current = false;
    if (!onPeek) return;
    clearHold();
    holdTimerRef.current = window.setTimeout(() => {
      heldRef.current = true;
      // Swallow the delayed OS/WebView2 touch or pen long-press contextmenu event
      // that otherwise lands on top of the newly opened InstantPeekModal.
      suppressMenuCleanupRef.current?.();
      const swallow = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
        cleanup();
      };
      const timer = window.setTimeout(() => cleanup(), 900);
      const cleanup = () => {
        window.clearTimeout(timer);
        window.removeEventListener("contextmenu", swallow, true);
        if (suppressMenuCleanupRef.current === cleanup) {
          suppressMenuCleanupRef.current = null;
        }
      };
      suppressMenuCleanupRef.current = cleanup;
      window.addEventListener("contextmenu", swallow, true);
      onPeek(comic);
    }, 420);
  };

  const handleContextMenu = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (!onPeek) return;
    e.preventDefault();
    e.stopPropagation();
    clearHold();
    onPeek(comic);
  };

  const handleClick = () => {
    if (heldRef.current) {
      heldRef.current = false;
      return;
    }
    onOpen(comic);
  };

  const progress = readingProgressPercent(comic);
  const submeta = formatComicSubmeta(comic);

  const cardStyle = comic.coverAccent
    ? ({ "--card-accent": comic.coverAccent } as CSSProperties)
    : undefined;

  const handleDragStart = (e: ReactDragEvent<HTMLButtonElement>) => {
    clearHold();
    e.dataTransfer.setData("text/panel-comic-id", String(comic.id));
    e.dataTransfer.effectAllowed = "copy";
  };

  return (
    <div
      draggable
      className={`comic-card${hasError ? " has-error" : ""}${comic.isMissing ? " is-missing" : ""}`}
      style={cardStyle}
      onDragStart={handleDragStart as unknown as (e: ReactDragEvent<HTMLDivElement>) => void}
    >
      <button
        type="button"
        className="comic-card-main-btn"
        onClick={handleClick}
        onContextMenu={handleContextMenu}
        onPointerDown={handlePointerDown}
        onPointerUp={clearHold}
        onPointerCancel={clearHold}
        onPointerLeave={clearHold}
        title={translate(lang, "peekHint")}
        aria-label={translate(lang, "openComicLabel", { title: comic.title })}
      >
        <div className="cover-frame">
          {comic.format === "txt" || hasError || comic.isMissing || imgFailed ? (
            <div className="cover-text-poster">
              <div className="cover-text-poster-title">{comic.title}</div>
              <div className="comic-submeta">{submeta}</div>
            </div>
          ) : (
            <>
              {!imgLoaded && <div className="cover-shimmer" aria-hidden="true" />}
              <img
                className={`cover-img${imgLoaded ? " loaded" : ""}`}
                src={coverThumbUrl(comic.id, thumbVersion, comic.coverPageIndex)}
                alt=""
                loading="lazy"
                decoding="async"
                onLoad={() => setImgLoaded(true)}
                onError={() => setImgFailed(true)}
              />
            </>
          )}

          <div className="cover-badge-row">
            {showFormatBadge && <span className="format-tag">{comic.format.toUpperCase()}</span>}
            {comic.isMissing && (
              <span className="status-tag error">{translate(lang, "missingBadge")}</span>
            )}
            {!comic.isMissing && hasError && (
              <span className="status-tag error">{translate(lang, "errorBadge")}</span>
            )}
            {!comic.isMissing && !hasError && comic.readStatus === "completed" && (
              <span className="status-tag done">{translate(lang, "completedBadge")}</span>
            )}
          </div>

          {progress > 0 && !hasError && (
            <div className="progress-strip" aria-hidden="true">
              <div className="progress-strip-fill" style={{ width: `${progress}%` }} />
            </div>
          )}
        </div>

        <div className="comic-meta">
          <h3 className="comic-title">{comic.title}</h3>
          <p className="comic-submeta">{submeta}</p>
          {comic.errorMessage && (
            <p className="comic-error-text" role="alert">
              {comic.errorMessage}
            </p>
          )}
        </div>
      </button>

      {onPeek && (
        <button
          type="button"
          className="card-quick-action"
          title={translate(lang, "collectionsLabel")}
          aria-label={`${translate(lang, "collectionsLabel")}: ${comic.title}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            clearHold();
            onPeek(comic);
          }}
        >
          +
        </button>
      )}
    </div>
  );
});
