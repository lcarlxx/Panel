import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { ComicRecord } from "../../types/panel";
import { coverThumbUrl } from "../../lib/tauri";
import { readingProgressPercent } from "../../lib/formatMeta";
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
 * so trades (120p+) and omnibuses (350p+) display a visibly thicker spine.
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
  const [activeIndex, setActiveIndex] = useState(0);
  const [renderPos, setRenderPos] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [failedCovers, setFailedCovers] = useState<Set<number>>(() => new Set());

  const stageRef = useRef<HTMLDivElement>(null);
  const activeIndexRef = useRef(0);
  const renderPosRef = useRef(0);
  const targetPosRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const wheelSnapTimerRef = useRef<number | null>(null);
  const suppressClickUntilRef = useRef(0);
  const comicsRef = useRef(comics);
  comicsRef.current = comics;

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startPos: number;
    lastX: number;
    lastTime: number;
    velocity: number;
    moved: boolean;
  } | null>(null);

  // Reset failed cover tracking when thumbnail versions refresh
  useEffect(() => {
    setFailedCovers(new Set());
  }, [thumbVersions]);

  const stopAnim = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  // Smooth RAF spring glide toward `targetPosRef.current`
  const startGlide = useCallback(() => {
    if (rafRef.current !== null) return;
    const tick = () => {
      const target = targetPosRef.current;
      const cur = renderPosRef.current;
      const diff = target - cur;
      if (Math.abs(diff) < 0.002) {
        renderPosRef.current = target;
        setRenderPos(target);
        rafRef.current = null;
        return;
      }
      const next = cur + diff * 0.22;
      renderPosRef.current = next;
      setRenderPos(next);
      rafRef.current = window.requestAnimationFrame(tick);
    };
    rafRef.current = window.requestAnimationFrame(tick);
  }, []);

  const goToIndex = useCallback(
    (idx: number, immediate = false) => {
      const maxIdx = Math.max(0, comicsRef.current.length - 1);
      const clamped = Math.max(0, Math.min(maxIdx, idx));
      activeIndexRef.current = clamped;
      targetPosRef.current = clamped;
      setActiveIndex(clamped);

      if (immediate || typeof window.requestAnimationFrame !== "function") {
        stopAnim();
        renderPosRef.current = clamped;
        setRenderPos(clamped);
      } else {
        startGlide();
      }
    },
    [startGlide, stopAnim],
  );

  const step = useCallback(
    (delta: number) => {
      goToIndex(activeIndexRef.current + delta);
    },
    [goToIndex],
  );

  // Clamp when comic list shrinks or changes
  useEffect(() => {
    const maxIdx = Math.max(0, comics.length - 1);
    if (activeIndexRef.current > maxIdx) {
      goToIndex(maxIdx, true);
    }
  }, [comics.length, goToIndex]);

  useEffect(() => {
    return () => {
      stopAnim();
      if (wheelSnapTimerRef.current !== null) {
        window.clearTimeout(wheelSnapTimerRef.current);
      }
    };
  }, [stopAnim]);

  // Native non-passive wheel listener: continuous Precision Touchpad horizontal gliding + mouse wheel
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      const maxIdx = Math.max(0, comicsRef.current.length - 1);
      if (maxIdx === 0) return;

      const scaleMult = e.deltaMode === 1 ? 28 : e.deltaMode === 2 ? 320 : 1;
      const dx = e.deltaX * scaleMult;
      const dy = e.deltaY * scaleMult;
      const dominant = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
      if (Math.abs(dominant) < 0.5) return;

      e.preventDefault();

      // Continuous fractional advance: ~145px trackpad scroll = 1 cover
      const nextTarget = Math.max(
        0,
        Math.min(maxIdx, targetPosRef.current + dominant / 145),
      );
      targetPosRef.current = nextTarget;
      const nearest = Math.round(nextTarget);
      if (nearest !== activeIndexRef.current) {
        activeIndexRef.current = nearest;
        setActiveIndex(nearest);
      }
      startGlide();

      // Settle smoothly onto the nearest cover once scrolling pauses
      if (wheelSnapTimerRef.current !== null) {
        window.clearTimeout(wheelSnapTimerRef.current);
      }
      wheelSnapTimerRef.current = window.setTimeout(() => {
        wheelSnapTimerRef.current = null;
        const snapIdx = Math.max(0, Math.min(maxIdx, Math.round(targetPosRef.current)));
        targetPosRef.current = snapIdx;
        activeIndexRef.current = snapIdx;
        setActiveIndex(snapIdx);
        startGlide();
      }, 110);
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [startGlide]);

  // Global keyboard navigation (works immediately without having to click inside Cover Flow first)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector(".modal-backdrop")) return;
      if (comicsRef.current.length === 0) return;

      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        step(1);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        step(-1);
      } else if (e.key === "Home") {
        e.preventDefault();
        goToIndex(0);
      } else if (e.key === "End") {
        e.preventDefault();
        goToIndex(comicsRef.current.length - 1);
      } else if (e.key === "Enter") {
        // Don't hijack Enter if user focused an explicit button
        if (e.target instanceof HTMLButtonElement) return;
        const active = comicsRef.current[activeIndexRef.current];
        if (active) {
          e.preventDefault();
          onOpenComic(active);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goToIndex, onOpenComic, step]);

  if (comics.length === 0) {
    return (
      <section className="empty-state">
        <p style={{ margin: 0 }}>{translate(lang, "longboxEmpty")}</p>
      </section>
    );
  }

  const clampedIndex = Math.max(0, Math.min(comics.length - 1, activeIndex));
  const activeComic = comics[clampedIndex];
  const virtualPos = Math.max(-0.35, Math.min(comics.length - 0.65, renderPos));

  const windowStart = Math.max(0, Math.floor(virtualPos) - 6);
  const windowEnd = Math.min(comics.length - 1, Math.ceil(virtualPos) + 6);
  const visibleIndices: number[] = [];
  for (let i = windowStart; i <= windowEnd; i++) {
    visibleIndices.push(i);
  }

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if ((e.target as HTMLElement).closest(".coverflow-nav-arrow")) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore in tests
    }
    stopAnim();
    if (wheelSnapTimerRef.current !== null) {
      window.clearTimeout(wheelSnapTimerRef.current);
      wheelSnapTimerRef.current = null;
    }
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startPos: renderPosRef.current,
      lastX: e.clientX,
      lastTime: performance.now(),
      velocity: 0,
      moved: false,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    if (Math.abs(dx) > 6) d.moved = true;

    const now = performance.now();
    const dt = Math.max(1, now - d.lastTime);
    const instantVel = (e.clientX - d.lastX) / dt; // px/ms
    d.velocity = d.velocity * 0.55 + instantVel * 0.45;
    d.lastX = e.clientX;
    d.lastTime = now;

    const maxIdx = Math.max(0, comics.length - 1);
    const rawPos = d.startPos - dx / 170;
    // Soft rubber-band resistance past ends
    const clampedPos =
      rawPos < 0
        ? rawPos * 0.25
        : rawPos > maxIdx
          ? maxIdx + (rawPos - maxIdx) * 0.25
          : rawPos;

    renderPosRef.current = clampedPos;
    targetPosRef.current = clampedPos;
    setRenderPos(clampedPos);

    const nearest = Math.max(0, Math.min(maxIdx, Math.round(clampedPos)));
    if (nearest !== activeIndexRef.current) {
      activeIndexRef.current = nearest;
      setActiveIndex(nearest);
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);

    if (d.moved) {
      suppressClickUntilRef.current = performance.now() + 260;
      const maxIdx = Math.max(0, comics.length - 1);
      // Inertial throw proportional to flick speed
      const momentumCards = Math.max(-4, Math.min(4, -d.velocity * 1.4));
      const projected = Math.round(renderPosRef.current + momentumCards);
      goToIndex(Math.max(0, Math.min(maxIdx, projected)));
    } else {
      goToIndex(activeIndexRef.current);
    }
  };

  return (
    <section className="coverflow-shell" aria-label="Cover flow library view">
      {/* Top 3D Cover Flow stage */}
      <div
        ref={stageRef}
        className={`coverflow-stage${isDragging ? " is-dragging" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div className="coverflow-counter" aria-live="polite">
          {clampedIndex + 1}/{comics.length}
        </div>

        <button
          type="button"
          className="coverflow-nav-arrow coverflow-nav-prev"
          disabled={clampedIndex <= 0}
          onClick={(e) => {
            e.stopPropagation();
            step(-1);
          }}
          aria-label="Previous cover"
          title="Previous cover (←)"
        >
          ‹
        </button>

        <div className="coverflow-track">
          {visibleIndices.map((idx) => {
            const comic = comics[idx];
            const rel = idx - virtualPos;
            const absRel = Math.abs(rel);
            const sign = Math.sign(rel);
            const isCenter = idx === clampedIndex && Math.abs(rel) < 0.2;

            const tx =
              absRel <= 1
                ? rel * 195
                : sign * (195 + (absRel - 1) * 78);
            const tz = -Math.min(1, absRel) * 140 - Math.max(0, absRel - 1) * 32;
            const rotY = -sign * Math.min(1, absRel) * 52;
            const scale = Math.max(
              0.68,
              1 - Math.min(1, absRel) * 0.12 - Math.max(0, absRel - 1) * 0.03,
            );
            const opacity = Math.max(0, 1 - Math.max(0, absRel - 0.4) * 0.16);
            const brightness = Math.max(
              0.35,
              1 - Math.min(1, absRel) * 0.36 - Math.max(0, absRel - 1) * 0.08,
            );
            const zIndex = 50 - Math.round(absRel * 10);

            const style: CSSProperties = {
              transform: `translate3d(${tx.toFixed(1)}px, 0, ${tz.toFixed(1)}px) rotateY(${rotY.toFixed(1)}deg) scale(${scale.toFixed(3)})`,
              opacity,
              filter: `brightness(${brightness.toFixed(2)})`,
              zIndex,
            };

            const showTextPoster =
              comic.format === "txt" ||
              comic.isMissing ||
              Boolean(comic.errorMessage) ||
              failedCovers.has(comic.id);
            const thumbSrc = coverThumbUrl(
              comic.id,
              thumbVersions[comic.id] ?? 0,
              comic.coverPageIndex,
            );
            const progress = readingProgressPercent(comic);

            return (
              <div
                key={comic.id}
                className={`coverflow-item${isCenter ? " is-center" : ""}`}
                style={style}
                onClick={() => {
                  if (performance.now() < suppressClickUntilRef.current) return;
                  if (idx === clampedIndex) onOpenComic(comic);
                  else goToIndex(idx);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onPeekComic(comic);
                }}
                role="button"
                tabIndex={idx === clampedIndex ? 0 : -1}
                aria-label={comic.title}
              >
                <div className="coverflow-card">
                  {showTextPoster ? (
                    <div className="cover-text-poster">
                      {showFormatBadge && (
                        <span className="format-tag">{comic.format.toUpperCase()}</span>
                      )}
                      <div className="cover-text-poster-title">{comic.title}</div>
                    </div>
                  ) : (
                    <img
                      src={thumbSrc}
                      alt=""
                      draggable={false}
                      onError={() =>
                        setFailedCovers((prev) => {
                          if (prev.has(comic.id)) return prev;
                          const next = new Set(prev);
                          next.add(comic.id);
                          return next;
                        })
                      }
                    />
                  )}
                  {showFormatBadge && !showTextPoster && (
                    <span className="format-tag coverflow-format-badge">
                      {comic.format.toUpperCase()}
                    </span>
                  )}
                  {progress > 0 && !comic.errorMessage && (
                    <div className="progress-strip" aria-hidden="true">
                      <div className="progress-strip-fill" style={{ width: `${progress}%` }} />
                    </div>
                  )}
                </div>
                {!showTextPoster && (
                  <div className="coverflow-reflection" aria-hidden="true">
                    <img src={thumbSrc} alt="" draggable={false} />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <button
          type="button"
          className="coverflow-nav-arrow coverflow-nav-next"
          disabled={clampedIndex >= comics.length - 1}
          onClick={(e) => {
            e.stopPropagation();
            step(1);
          }}
          aria-label="Next cover"
          title="Next cover (→)"
        >
          ›
        </button>
      </div>

      {/* Compact action & scrubber bar */}
      <div className="coverflow-bar">
        <h2 className="comic-title coverflow-active-title">{activeComic.title}</h2>
        {comics.length > 1 && (
          <input
            type="range"
            className="coverflow-scrubber"
            min={0}
            max={comics.length - 1}
            value={clampedIndex}
            onChange={(e) => goToIndex(Number(e.target.value))}
            aria-label="Scrub covers"
            style={{ accentColor: activeComic.coverAccent || "var(--accent)" }}
          />
        )}
        <div className="coverflow-bar-actions">
          <button
            type="button"
            className="chip"
            disabled={clampedIndex <= 0}
            onClick={() => step(-1)}
          >
            ← {translate(lang, "longboxPrev")}
          </button>
          <button
            type="button"
            className="chip"
            disabled={clampedIndex >= comics.length - 1}
            onClick={() => step(1)}
          >
            {translate(lang, "longboxNext")} →
          </button>
          <button
            type="button"
            className="chip active"
            onClick={() => onOpenComic(activeComic)}
          >
            {translate(lang, "peekReadNow")}
          </button>
          <button
            type="button"
            className="chip"
            onClick={() => onPeekComic(activeComic)}
          >
            {translate(lang, "instantPeekTitle")}
          </button>
        </div>
      </div>
    </section>
  );
}
