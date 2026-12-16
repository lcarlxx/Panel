import { useEffect, useState, type CSSProperties } from "react";
import type { ComicRecord } from "../../types/panel";
import { coverThumbUrl } from "../../lib/tauri";
import { formatComicSubmeta, readingProgressPercent } from "../../lib/formatMeta";
import { translate } from "../../i18n";

interface ComicCardProps {
  comic: ComicRecord;
  lang: string;
  thumbVersion: number;
  onOpen: (comic: ComicRecord) => void;
}

export function ComicCard({ comic, lang, thumbVersion, onOpen }: ComicCardProps) {
  const isTextDoc = comic.format === "epub" || comic.format === "txt";
  const hasError = Boolean(comic.errorMessage);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [thumbVersion, comic.id]);

  const progress = readingProgressPercent(comic);
  const submeta = formatComicSubmeta(comic);

  const cardStyle = comic.coverAccent
    ? ({ "--card-accent": comic.coverAccent } as CSSProperties)
    : undefined;

  return (
    <button
      type="button"
      className={`comic-card${hasError ? " has-error" : ""}${comic.isMissing ? " is-missing" : ""}`}
      style={cardStyle}
      onClick={() => onOpen(comic)}
      aria-label={translate(lang, "openComicLabel", { title: comic.title })}
    >
      <div className="cover-frame">
        {isTextDoc || hasError || comic.isMissing || imgFailed ? (
          <div className="cover-text-poster">
            <span className="format-tag" style={{ alignSelf: "flex-start" }}>
              {comic.format.toUpperCase()}
            </span>
            <div className="cover-text-poster-title">{comic.title}</div>
            <div className="comic-submeta">{submeta}</div>
          </div>
        ) : (
          <>
            {!imgLoaded && <div className="cover-shimmer" aria-hidden="true" />}
            <img
              className={`cover-img${imgLoaded ? " loaded" : ""}`}
              src={coverThumbUrl(comic.id, thumbVersion)}
              alt=""
              loading="lazy"
              decoding="async"
              onLoad={() => setImgLoaded(true)}
              onError={() => setImgFailed(true)}
            />
          </>
        )}

        <div className="cover-badge-row">
          <span className="format-tag">{comic.format.toUpperCase()}</span>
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
  );
}
