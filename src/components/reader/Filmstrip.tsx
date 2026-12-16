import { useEffect, useMemo, useRef } from "react";
import type { BookmarkRecord } from "../../types/panel";
import { filmstripThumbUrl } from "../../lib/tauri";

interface FilmstripProps {
  comicId: number;
  totalPages: number;
  currentPage: number;
  isTextDocument: boolean;
  bookmarks: BookmarkRecord[];
  onJumpToPage: (pageIndex: number) => void;
}

/**
 * Windowed filmstrip scrubber displaying thumbnail tiles and bookmark ticks.
 * Renders a generous 40-page sliding window around the active page so even
 * 300-page PDFs scrub smoothly without flooding the DOM with hundreds of images.
 */
export function Filmstrip({
  comicId,
  totalPages,
  currentPage,
  isTextDocument,
  bookmarks,
  onJumpToPage,
}: FilmstripProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const bookmarkSet = useMemo(
    () => new Set(bookmarks.map((b) => b.pageIndex)),
    [bookmarks],
  );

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
        {bookmarks.map((bm) => {
          const leftPct = totalPages > 1 ? (bm.pageIndex / (totalPages - 1)) * 100 : 0;
          return (
            <span
              key={bm.id}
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
        {pages.map((idx) => (
          <button
            key={idx}
            type="button"
            role="option"
            aria-selected={idx === currentPage}
            className={`filmstrip-item${idx === currentPage ? " active" : ""}`}
            onClick={() => onJumpToPage(idx)}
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
            <span className="filmstrip-page-num">{idx + 1}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
