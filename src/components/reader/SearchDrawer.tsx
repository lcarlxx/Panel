import { useEffect, useState } from "react";
import type { OcrJobStatus, TextSearchHit } from "../../types/panel";
import {
  getTextIndexStatus,
  isTauriRuntime,
  listenOcrProgress,
  pauseTextIndexJob,
  searchComicText,
  startTextIndexJob,
} from "../../lib/tauri";
import { translate } from "../../i18n";

interface SearchDrawerProps {
  comicId: number;
  totalPages: number;
  lang: string;
  isTextDocument?: boolean;
  chapterTitles?: string[];
  onJumpToPage: (pageIndex: number, query?: string, matchIndex?: number) => void;
  onClose: () => void;
}

export function SearchDrawer({
  comicId,
  totalPages,
  lang,
  isTextDocument = false,
  chapterTitles,
  onJumpToPage,
  onClose,
}: SearchDrawerProps) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<TextSearchHit[]>([]);
  const [jobStatus, setJobStatus] = useState<OcrJobStatus>({
    comicId,
    running: false,
    paused: false,
    indexedPages: 0,
    totalPages,
    lastError: null,
  });

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: (() => void) | null = null;

    getTextIndexStatus(comicId)
      .then((st) => {
        if (active) setJobStatus(st);
      })
      .catch(() => {});

    listenOcrProgress((st) => {
      if (active && st.comicId === comicId) {
        setJobStatus(st);
      }
    })
      .then((fn) => {
        if (!active) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, [comicId]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setHits([]);
      return;
    }
    if (!isTauriRuntime()) return;

    const id = window.setTimeout(() => {
      searchComicText(comicId, trimmed)
        .then(setHits)
        .catch(() => setHits([]));
    }, 150);
    return () => window.clearTimeout(id);
  }, [comicId, query, jobStatus.indexedPages]);

  const handleStartOrResume = async () => {
    if (!isTauriRuntime()) {
      setJobStatus((prev) => ({ ...prev, running: true, paused: false }));
      return;
    }
    const next = await startTextIndexJob(comicId).catch(() => null);
    if (next) setJobStatus(next);
  };

  const handlePause = async () => {
    if (!isTauriRuntime()) {
      setJobStatus((prev) => ({ ...prev, running: false, paused: true }));
      return;
    }
    const next = await pauseTextIndexJob(comicId).catch(() => null);
    if (next) setJobStatus(next);
  };

  const pct =
    jobStatus.totalPages > 0
      ? Math.min(100, Math.round((jobStatus.indexedPages / jobStatus.totalPages) * 100))
      : 0;
  const allIndexed =
    jobStatus.totalPages > 0 && jobStatus.indexedPages >= jobStatus.totalPages;

  return (
    <aside
      className="search-drawer"
      aria-label={translate(lang, "searchInComic")}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <strong style={{ fontFamily: "var(--font-display)", textTransform: "uppercase" }}>
          {translate(lang, "searchInComic")}
        </strong>
        <button type="button" className="chip" onClick={onClose}>
          {translate(lang, "close")}
        </button>
      </div>

      <input
        type="search"
        className="search-input"
        style={{ width: "100%" }}
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={
          isTextDocument
            ? "Search text inside chapters…"
            : translate(lang, "searchTextPlaceholder")
        }
        aria-label={
          isTextDocument
            ? "Search text inside chapters…"
            : translate(lang, "searchTextPlaceholder")
        }
      />

      {/* Pausable OCR / Text Indexing progress bar */}
      <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
        <div className="field-row">
          <span className="comic-submeta">
            {isTextDocument
              ? allIndexed
                ? `All ${jobStatus.totalPages} chapters indexed`
                : `Indexed ${jobStatus.indexedPages} / ${jobStatus.totalPages} chapters`
              : allIndexed
                ? translate(lang, "ocrComplete", { total: jobStatus.totalPages })
                : translate(lang, "ocrProgress", {
                    done: jobStatus.indexedPages,
                    total: jobStatus.totalPages,
                  })}
          </span>
          {!allIndexed && (
            jobStatus.running ? (
              <button type="button" className="chip" onClick={() => void handlePause()}>
                ⏸ {translate(lang, "ocrPause")}
              </button>
            ) : (
              <button
                type="button"
                className="chip active"
                onClick={() => void handleStartOrResume()}
              >
                ▶ {jobStatus.paused ? translate(lang, "ocrResume") : translate(lang, "ocrStart")}
              </button>
            )
          )}
        </div>

        <div className="arc-progress-track" style={{ margin: 0 }} aria-hidden="true">
          <div className="arc-progress-fill" style={{ width: `${pct}%` }} />
        </div>

        {jobStatus.lastError && (
          <p className="comic-error-text" role="alert">
            {jobStatus.lastError}
          </p>
        )}
      </div>

      {/* Results list */}
      <div className="search-results-list" role="region" aria-live="polite">
        {query.trim().length > 0 && hits.length === 0 ? (
          <p className="comic-submeta" style={{ margin: "0.25rem 0" }}>
            {isTextDocument
              ? "No matches in indexed chapters yet."
              : translate(lang, "searchNoResults")}
          </p>
        ) : (
          (() => {
            const perPageCounts = new Map<number, number>();
            for (const h of hits) {
              perPageCounts.set(h.pageIndex, (perPageCounts.get(h.pageIndex) ?? 0) + 1);
            }
            return hits.map((hit, idx) => {
              const chLabel = `Chapter ${hit.pageIndex + 1}`;
              const chTitle = isTextDocument ? chapterTitles?.[hit.pageIndex]?.trim() : undefined;
              const heading = isTextDocument
                ? chTitle && chTitle.toLowerCase() !== chLabel.toLowerCase()
                  ? `${chLabel} · ${chTitle}`
                  : chLabel
                : `Page ${hit.pageIndex + 1}`;
              const countOnPage = perPageCounts.get(hit.pageIndex) ?? 1;
              const matchNum = (hit.matchIndex ?? 0) + 1;
              return (
                <button
                  key={`${hit.comicId}-${hit.pageIndex}-${hit.matchIndex ?? idx}`}
                  type="button"
                  className="search-hit-btn"
                  onClick={() => onJumpToPage(hit.pageIndex, query.trim(), hit.matchIndex ?? 0)}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%", gap: "0.4rem" }}>
                    <strong style={{ fontFamily: "var(--font-mono)", fontSize: "0.8rem" }}>
                      {heading}
                      {countOnPage > 1 ? ` · #${matchNum}` : ""}
                    </strong>
                    <span className="format-tag">{hit.source.toUpperCase()}</span>
                  </div>
                  <span className="search-hit-snippet">{hit.snippet}</span>
                </button>
              );
            });
          })()
        )}
      </div>
    </aside>
  );
}
