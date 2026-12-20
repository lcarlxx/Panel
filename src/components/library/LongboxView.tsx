import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import type { ComicRecord } from "../../types/panel";
import { coverThumbUrl } from "../../lib/tauri";
import { formatComicSubmeta } from "../../lib/formatMeta";
import { translate } from "../../i18n";

interface LongboxViewProps {
  comics: ComicRecord[];
  lang: string;
  thumbVersions: Record<number, number>;
  showFormatBadge?: boolean;
  onOpenComic: (comic: ComicRecord) => void;
  onPeekComic: (comic: ComicRecord) => void;
}

/**
 * Computes visual spine thickness (px) from page count (or file size fallback)
 * so trades (120p+) and omnibuses (350p+) display a visibly thicker spine on hover.
 */
export function computeSpineThicknessPx(comic: ComicRecord): number {
  const pages = comic.pageCount > 0 ? comic.pageCount : Math.round(comic.fileSize / (380 * 1024));
  if (pages <= 36) return 7;
  if (pages <= 100) return 14;
  if (pages <= 220) return 22;
  if (pages <= 400) return 30;
  return 38;
}

export function LongboxView({
  comics,
  lang,
  thumbVersions,
  showFormatBadge = true,
  onOpenComic,
  onPeekComic,
}: LongboxViewProps) {
  const [frontIndex, setFrontIndex] = useState(0);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const wheelCooldownRef = useRef(0);

  useEffect(() => {
    setFrontIndex((prev) => Math.max(0, Math.min(Math.max(0, comics.length - 1), prev)));
  }, [comics.length]);

  if (comics.length === 0) {
    return (
      <section className="empty-state">
        <p style={{ margin: 0 }}>{translate(lang, "longboxEmpty")}</p>
      </section>
    );
  }

  const clampedFront = Math.max(0, Math.min(comics.length - 1, frontIndex));
  const frontComic = comics[clampedFront];
  const visibleSlice = comics.slice(clampedFront, clampedFront + 9);

  const step = (delta: number) => {
    setFrontIndex((prev) => Math.max(0, Math.min(comics.length - 1, prev + delta)));
  };

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    const now = performance.now();
    if (now - wheelCooldownRef.current < 90) return;
    if (Math.abs(e.deltaY) < 10 && Math.abs(e.deltaX) < 10) return;
    wheelCooldownRef.current = now;
    const dominant = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    step(dominant > 0 ? 1 : -1);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    swipeStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start) return;
    const dy = e.clientY - start.y;
    const dx = e.clientX - start.x;
    if (Math.abs(dy) > 36 || Math.abs(dx) > 42) {
      const forward = Math.abs(dy) >= Math.abs(dx) ? dy < 0 : dx < 0;
      step(forward ? 1 : -1);
    }
  };

  return (
    <section
      className="longbox-shell"
      aria-label="Longbox perspective view"
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          step(1);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          step(-1);
        } else if (e.key === "Enter") {
          e.preventDefault();
          onOpenComic(frontComic);
        }
      }}
    >
      <div className="longbox-stage">
        {visibleSlice
          .map((comic, depth) => ({ comic, depth }))
          .reverse()
          .map(({ comic, depth }) => {
            const spinePx = computeSpineThicknessPx(comic);
            const isFront = depth === 0;
            const translateY = -depth * 24;
            const translateZ = -depth * 54;
            const scale = Math.max(0.7, 1 - depth * 0.045);
            const opacity = Math.max(0.28, 1 - depth * 0.09);

            const style = {
              "--spine-w": `${spinePx}px`,
              "--card-accent": comic.coverAccent || "var(--accent)",
              transform: `translate3d(0, ${translateY}px, ${translateZ}px) scale(${scale})`,
              opacity,
              zIndex: 30 - depth,
            } as CSSProperties;

            return (
              <div
                key={comic.id}
                className={`longbox-slab${isFront ? " is-front" : ""}`}
                style={style}
                onClick={() => {
                  if (isFront) onOpenComic(comic);
                  else setFrontIndex(clampedFront + depth);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onPeekComic(comic);
                }}
                role="button"
                tabIndex={isFront ? 0 : -1}
                aria-label={`${comic.title} (${translate(lang, "longboxSpineThickness", { pages: comic.pageCount })})`}
              >
                <div className="longbox-spine" aria-hidden="true">
                  <span>{comic.series || comic.title}</span>
                </div>
                <div className="longbox-cover">
                  {comic.format === "epub" || comic.format === "txt" || comic.errorMessage ? (
                    <div className="cover-text-poster">
                      {showFormatBadge && (
                        <span className="format-tag">{comic.format.toUpperCase()}</span>
                      )}
                      <div className="cover-text-poster-title">{comic.title}</div>
                    </div>
                  ) : (
                    <img
                      src={coverThumbUrl(comic.id, thumbVersions[comic.id] ?? 0)}
                      alt=""
                      draggable={false}
                    />
                  )}
                </div>
              </div>
            );
          })}
      </div>

      <div className="longbox-hud">
        <div className="longbox-info">
          <h2 className="comic-title" style={{ fontSize: "1.2rem" }}>
            {frontComic.title}
          </h2>
          <p className="comic-submeta">
            {formatComicSubmeta(frontComic)} ·{" "}
            {translate(lang, "longboxSpineThickness", { pages: frontComic.pageCount })} · #
            {clampedFront + 1}/{comics.length}
          </p>
        </div>

        <div className="longbox-controls">
          <button
            type="button"
            className="btn"
            disabled={clampedFront <= 0}
            onClick={() => step(-1)}
          >
            ← {translate(lang, "longboxPrev")}
          </button>
          <input
            type="range"
            min={0}
            max={Math.max(0, comics.length - 1)}
            value={clampedFront}
            onChange={(e) => setFrontIndex(Number(e.target.value))}
            aria-label="Flick through longbox"
            style={{ flex: 1, minWidth: "140px", accentColor: frontComic.coverAccent || "var(--accent)" }}
          />
          <button
            type="button"
            className="btn"
            disabled={clampedFront >= comics.length - 1}
            onClick={() => step(1)}
          >
            {translate(lang, "longboxNext")} →
          </button>
          <button
            type="button"
            className="btn btn-accent"
            onClick={() => onOpenComic(frontComic)}
          >
            {translate(lang, "peekReadNow")}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onPeekComic(frontComic)}
          >
            {translate(lang, "instantPeekTitle")}
          </button>
        </div>
      </div>
    </section>
  );
}
