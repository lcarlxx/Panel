import { useState } from "react";
import type { ComicRecord, ReadingArcRecord } from "../../types/panel";
import { coverThumbUrl } from "../../lib/tauri";
import { translate } from "../../i18n";

interface ArcStripProps {
  arcs: ReadingArcRecord[];
  allComics: ComicRecord[];
  lang: string;
  thumbVersions?: Record<number, number>;
  onCreateArc: (name: string) => void;
  onImportCbl?: () => void;
  onDeleteArc: (arcId: number) => void;
  onUpdateArcComics: (arcId: number, comicIds: number[]) => void;
  onOpenComic: (comic: ComicRecord) => void;
}

export function ArcStrip({
  arcs,
  allComics,
  lang,
  thumbVersions,
  onCreateArc,
  onImportCbl,
  onDeleteArc,
  onUpdateArcComics,
  onOpenComic,
}: ArcStripProps) {
  const [expanded, setExpanded] = useState(arcs.length > 0);
  const [newArcName, setNewArcName] = useState("");
  const [editingArcId, setEditingArcId] = useState<number | null>(null);
  const [addComicSelection, setAddComicSelection] = useState<Record<number, string>>({});
  const [failedCovers, setFailedCovers] = useState<Set<number>>(() => new Set());

  const submitArc = () => {
    const trimmed = newArcName.trim();
    if (!trimmed) return;
    onCreateArc(trimmed);
    setNewArcName("");
    setExpanded(true);
  };

  const moveItem = (arc: ReadingArcRecord, idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= arc.comics.length) return;
    const ids = arc.comics.map((c) => c.id);
    [ids[idx], ids[target]] = [ids[target], ids[idx]];
    onUpdateArcComics(arc.id, ids);
  };

  const removeItem = (arc: ReadingArcRecord, comicId: number) => {
    const ids = arc.comics.map((c) => c.id).filter((id) => id !== comicId);
    onUpdateArcComics(arc.id, ids);
  };

  const addItem = (arc: ReadingArcRecord) => {
    const selectedId = Number(addComicSelection[arc.id]);
    if (!selectedId) return;
    const ids = arc.comics.map((c) => c.id);
    if (!ids.includes(selectedId)) {
      onUpdateArcComics(arc.id, [...ids, selectedId]);
    }
    setAddComicSelection((prev) => ({ ...prev, [arc.id]: "" }));
  };

  return (
    <section className="arc-strip-panel" aria-label={translate(lang, "arcsTitle")}>
      <div className="arc-strip-header">
        <button
          type="button"
          className="chip"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "▾" : "▸"} {translate(lang, "arcsTitle")} ({arcs.length})
        </button>

        <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
          <input
            type="text"
            className="inline-create-input"
            value={newArcName}
            onChange={(e) => setNewArcName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submitArc();
              }
            }}
            placeholder={translate(lang, "arcCreatePlaceholder")}
            aria-label={translate(lang, "arcCreatePlaceholder")}
          />
          <button type="button" className="chip" onClick={submitArc}>
            + {translate(lang, "createAction")}
          </button>
          {onImportCbl && (
            <button type="button" className="chip" onClick={onImportCbl}>
              {translate(lang, "cblImportBtn")}
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="arc-list">
          {arcs.length === 0 ? (
            <p className="comic-submeta" style={{ margin: "0.25rem 0 0" }}>
              {translate(lang, "arcEmpty")}
            </p>
          ) : (
            arcs.map((arc) => {
              const pct =
                arc.totalCount > 0
                  ? Math.round((arc.completedCount / arc.totalCount) * 100)
                  : 0;
              const nextIssue =
                arc.comics.find((c) => c.readStatus !== "completed" && !c.isMissing) ??
                arc.comics[0];
              const isEditing = editingArcId === arc.id;
              const availableToAdd = allComics.filter(
                (c) => !arc.comics.some((existing) => existing.id === c.id),
              );

              return (
                <div key={arc.id} className="arc-card">
                  <div className="arc-card-top">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <strong className="arc-card-title">{arc.name}</strong>
                      <span className="comic-submeta" style={{ marginLeft: "0.65rem" }}>
                        {translate(lang, "arcProgress", {
                          done: arc.completedCount,
                          total: arc.totalCount,
                        })}{" "}
                        ({pct}%)
                      </span>
                    </div>

                    <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                      {nextIssue && (
                        <button
                          type="button"
                          className="chip active"
                          onClick={() => onOpenComic(nextIssue)}
                        >
                          ▶ {translate(lang, "arcContinue")}
                        </button>
                      )}
                      <button
                        type="button"
                        className="chip"
                        aria-pressed={isEditing}
                        onClick={() => setEditingArcId(isEditing ? null : arc.id)}
                      >
                        {translate(lang, "arcEditIssues")}
                      </button>
                      <button
                        type="button"
                        className="chip"
                        aria-label={`Delete arc ${arc.name}`}
                        onClick={() => {
                        if (window.confirm(`Delete reading arc "${arc.name}"? Your comics remain on disk.`)) {
                          onDeleteArc(arc.id);
                        }
                      }}
                      >
                        ×
                      </button>
                    </div>
                  </div>

                  <div className="arc-progress-track" aria-hidden="true">
                    <div className="arc-progress-fill" style={{ width: `${pct}%` }} />
                  </div>

                  <div className="arc-timeline">
                    {arc.comics.map((comic, idx) => (
                      <div key={comic.id} className="arc-node-wrap">
                        {idx > 0 && <span className="arc-connector" aria-hidden="true" />}
                        <div
                          className={`arc-node${comic.readStatus === "completed" ? " completed" : ""}`}
                        >
                          <button
                            type="button"
                            className="arc-node-btn"
                            onClick={() => onOpenComic(comic)}
                            title={comic.title}
                          >
                            <span className="arc-step-badge">{idx + 1}</span>
                            {comic.format !== "txt" &&
                            !comic.errorMessage &&
                            !comic.isMissing &&
                            !failedCovers.has(comic.id) ? (
                              <img
                                src={coverThumbUrl(
                                  comic.id,
                                  thumbVersions?.[comic.id] ?? 0,
                                  comic.coverPageIndex,
                                )}
                                alt=""
                                loading="lazy"
                                onError={() =>
                                  setFailedCovers((prev) => {
                                    if (prev.has(comic.id)) return prev;
                                    const next = new Set(prev);
                                    next.add(comic.id);
                                    return next;
                                  })
                                }
                              />
                            ) : (
                              <span className="arc-node-text">{comic.title}</span>
                            )}
                          </button>
                          <div className="arc-node-label">{comic.title}</div>
                          {isEditing && (
                            <div className="arc-node-edit-row">
                              <button
                                type="button"
                                className="chip-x"
                                disabled={idx === 0}
                                aria-label="Move issue left"
                                onClick={() => moveItem(arc, idx, -1)}
                              >
                                ←
                              </button>
                              <button
                                type="button"
                                className="chip-x"
                                disabled={idx === arc.comics.length - 1}
                                aria-label="Move issue right"
                                onClick={() => moveItem(arc, idx, 1)}
                              >
                                →
                              </button>
                              <button
                                type="button"
                                className="chip-x"
                                aria-label={`Remove ${comic.title} from arc`}
                                onClick={() => removeItem(arc, comic.id)}
                              >
                                ×
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {isEditing && availableToAdd.length > 0 && (
                    <div style={{ display: "flex", gap: "0.45rem", marginTop: "0.5rem" }}>
                      <select
                        className="select-input"
                        style={{ flex: 1 }}
                        value={addComicSelection[arc.id] ?? ""}
                        onChange={(e) =>
                          setAddComicSelection((prev) => ({
                            ...prev,
                            [arc.id]: e.target.value,
                          }))
                        }
                        aria-label={translate(lang, "arcAddIssue")}
                      >
                        <option value="">{translate(lang, "arcAddIssue")}</option>
                        {availableToAdd.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="chip active"
                        onClick={() => addItem(arc)}
                      >
                        + {translate(lang, "addAction")}
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
