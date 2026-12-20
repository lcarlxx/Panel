import type { TextChapterDto } from "../../types/panel";
import { translate } from "../../i18n";

interface TextReaderPaneProps {
  chapter: TextChapterDto | null;
  loading: boolean;
  error: string | null;
  lang: string;
  onPrev: () => void;
  onNext: () => void;
  onRetry: () => void;
  onToggleHud: () => void;
}

export function TextReaderPane({
  chapter,
  loading,
  error,
  lang,
  onPrev,
  onNext,
  onRetry,
  onToggleHud,
}: TextReaderPaneProps) {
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

  return (
    <div
      className="text-reader-scroll"
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button, a")) return;
        const selection = window.getSelection?.()?.toString().trim() ?? "";
        if (selection.length > 0) return;
        onToggleHud();
      }}
    >
      <article className="text-reader-sheet" role="document" aria-label={chapter.title}>
        <h1 className="text-reader-chapter">{chapter.title}</h1>
        {chapter.paragraphs.map((para, i) => (
          <p key={i} className="text-reader-para">
            {para}
          </p>
        ))}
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
    </div>
  );
}
