import { useEffect, useMemo, useRef } from "react";
import type { BookmarkRecord, PageTickRecord } from "../../types/panel";
import { filmstripThumbUrl } from "../../lib/tauri";

interface FilmstripProps {
  comicId: number;
  totalPages: number;
  currentPage: number;
  isTextDocument: boolean;
  bookmarks: BookmarkRecord[];
  pageTicks?: PageTickRecord[];
  widePages?: ReadonlySet<number>;
  onJumpToPage: (pageIndex: number) => void;
}

/**
 * Windowed filmstrip scrubber displaying thumbnail tiles, bookmark ticks,
 * chapter ticks, and detected wide splash-page ticks.
 */
export function Filmstrip({
  comicId,
  totalPages,
  currentPage,
  isTextDocument,
  bookmarks,
  pageTicks = [],
  widePages,
  onJumpToPage,
}: FilmstripProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const bookmarkSet = useMemo(
    () => new Set(bookmarks.map((b) => b.pageIndex)),
    [bookmarks],
  );

  const chapterMap = useMemo(() => {
    const map = new Map<number, PageTickRecord>();
    for (const t of pageTicks) {
      if (t.kind === "chapter") map.set(t.pageIndex, t);
    }
    return map;
  }, [pageTicks]);

  const splashSet = useMemo(() => {
    const set = new Set<number>(widePages ? Array.from(widePages) : []);
    for (const t of pageTicks) {
      if (t.kind === "splash") set.add(t.pageIndex);
    }
    return set;
  }, [pageTicks, widePages]);

  const windowStart = Math.max(0, currentPage - 20);
  const windowEnd = Math.min(totalPages - 1, currentPage + 20);

  const pages = useMemo(() => {
    const arr: number[] = [];
    for (let i = windowStart; i <= windowEnd; i++) {
      arr.push(i);
    }
    return arr;
  }, [windowStart, windowEnd]);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const active = rail.querySelector<HTMLButtonElement>(".filmstrip-item.active");
    if (active && typeof active.scrollIntoView === "function") {
      active.scrollIntoView({ behavior: "auto", inline: "center", block: "nearest" });
    }
  }, [currentPage]);

  if (totalPages <= 1) return null;

  const progressPct = totalPages > 1 ? ((currentPage + 1) / totalPages) * 100 : 100;

  return (
    <div onPointerDown={(e) => e.stopPropagation()}>
      <div className="reader-progress-bar" aria-hidden="true">
        <div className="reader-progress-fill" style={{ width: `${progressPct}%` }} />
        {Array.from(chapterMap.values()).map((tick) => {
          const leftPct = totalPages > 1 ? (tick.pageIndex / (totalPages - 1)) * 100 : 0;
          return (
            <span
              key={`ch-${tick.id}`}
              className="reader-chapter-tick"
              style={{ left: `${leftPct}%` }}
              title={`Chapter: ${tick.title} (Page ${tick.pageIndex + 1})`}
            />
          );
        })}
        {Array.from(splashSet).map((pageIdx) => {
          const leftPct = totalPages > 1 ? (pageIdx / (totalPages - 1)) * 100 : 0;
          return (
            <span
              key={`sp-${pageIdx}`}
              className="reader-splash-tick"
              style={{ left: `${leftPct}%` }}
              title={`Splash page (Page ${pageIdx + 1})`}
            />
          );
        })}
        {bookmarks.map((bm) => {
          const leftPct = totalPages > 1 ? (bm.pageIndex / (totalPages - 1)) * 100 : 0;
          return (
            <span
              key={`bm-${bm.id}`}
              className="reader-bookmark-tick"
              style={{ left: `${leftPct}%` }}
              title={`Bookmark: Page ${bm.pageIndex + 1}`}
            />
          );
        })}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", marginTop: "0.45rem" }}>
        <input
          type="range"
          min={0}
          max={Math.max(0, totalPages - 1)}
          value={currentPage}
          onChange={(e) => onJumpToPage(Number(e.target.value))}
          aria-label="Scrub pages"
          style={{ flex: 1, accentColor: "var(--spot-color, var(--accent))" }}
        />
        <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.8rem", minWidth: "4.5rem", textAlign: "right" }}>
          {currentPage + 1}/{totalPages}
        </span>
      </div>

      <div ref={railRef} className="filmstrip-rail" role="listbox" aria-label="Page thumbnails">
        {pages.map((idx) => {
          const chTick = chapterMap.get(idx);
          const isSplash = splashSet.has(idx);
          return (
            <button
              key={idx}
              type="button"
              role="option"
              aria-selected={idx === currentPage}
              className={`filmstrip-item${idx === currentPage ? " active" : ""}${isSplash ? " is-splash" : ""}`}
              onClick={() => onJumpToPage(idx)}
              title={
                chTick
                  ? `${chTick.title} · Page ${idx + 1}`
                  : isSplash
                    ? `Splash · Page ${idx + 1}`
                    : `Page ${idx + 1}`
              }
              aria-label={`Jump to page ${idx + 1}`}
            >
              {isTextDocument ? (
                <span>{idx + 1}</span>
              ) : (
                <img
                  src={filmstripThumbUrl(comicId, idx)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                />
              )}
              {bookmarkSet.has(idx) && <span className="filmstrip-bm-dot" aria-hidden="true" />}
              {chTick && <span className="filmstrip-ch-badge">CH</span>}
              {!chTick && isSplash && <span className="filmstrip-sp-badge">SP</span>}
              <span className="filmstrip-page-num">{idx + 1}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
