import { useEffect, useMemo, useRef, useState } from "react";
import type { CollectionRecord, ComicRecord, TagRecord } from "../../types/panel";
import {
  addComicToCollection,
  addTagToComic,
  applySeriesMetadata,
  coverThumbUrl,
  deleteTag,
  fetchOnlineMetadata,
  filmstripThumbUrl,
  getComicCollectionIds,
  getComicTags,
  isTauriRuntime,
  removeComicEntry,
  removeComicFromCollection,
  removeTagFromComic,
  renameComic,
} from "../../lib/tauri";
import { formatComicSubmeta } from "../../lib/formatMeta";
import { translate } from "../../i18n";
import { useFocusTrap } from "../../lib/useFocusTrap";

interface InstantPeekModalProps {
  comic: ComicRecord;
  allCollections: CollectionRecord[];
  onCreateCollection?: (name: string) => Promise<CollectionRecord | null>;
  lang: string;
  onOpenAtPage: (comic: ComicRecord, pageIndex?: number) => void;
  onLibraryMutated: () => void;
  onClose: () => void;
}

export function InstantPeekModal({
  comic,
  allCollections,
  onCreateCollection,
  lang,
  onOpenAtPage,
  onLibraryMutated,
  onClose,
}: InstantPeekModalProps) {
  const isTextDoc = comic.format === "epub" || comic.format === "txt";
  const [tags, setTags] = useState<TagRecord[]>([]);
  const [newTag, setNewTag] = useState("");
  const [newColInput, setNewColInput] = useState("");
  const [liveComic, setLiveComic] = useState<ComicRecord>(comic);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameInput, setRenameInput] = useState(comic.title);
  const [fetchingMeta, setFetchingMeta] = useState(false);
  const [metaMessage, setMetaMessage] = useState<string | null>(null);
  const [memberCols, setMemberCols] = useState<Set<number>>(() => new Set());
  const [scrubIndex, setScrubIndex] = useState<number>(Math.max(0, comic.currentPage));
  const [coverFailed, setCoverFailed] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);

  useEffect(() => {
    setLiveComic(comic);
    setRenameInput(comic.title);
    setIsRenaming(false);
    setMetaMessage(null);
    setCoverFailed(false);
  }, [comic]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isRenaming) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isRenaming, onClose]);

  const handleSaveRename = async () => {
    const trimmed = renameInput.trim();
    if (!trimmed || trimmed === liveComic.title) {
      setIsRenaming(false);
      setRenameInput(liveComic.title);
      return;
    }
    if (!isTauriRuntime()) {
      setLiveComic((prev) => ({ ...prev, title: trimmed }));
      setIsRenaming(false);
      onLibraryMutated();
      return;
    }
    try {
      const updated = await renameComic(liveComic.id, trimmed);
      setLiveComic(updated);
      setIsRenaming(false);
      onLibraryMutated();
    } catch (err) {
      setMetaMessage(String(err));
    }
  };

  const handleFetchOnlineMeta = async () => {
    if (!isTauriRuntime() || fetchingMeta) return;
    setFetchingMeta(true);
    setMetaMessage(null);
    try {
      const updated = await fetchOnlineMetadata(liveComic.id);
      setLiveComic(updated);
      setMetaMessage("Metadata updated from ComicVine.");
      onLibraryMutated();
    } catch (err) {
      setMetaMessage(String(err));
    } finally {
      setFetchingMeta(false);
    }
  };

  useEffect(() => {
    if (!isTauriRuntime()) return;
    getComicTags(comic.id).then(setTags).catch(() => {});
    getComicCollectionIds(comic.id)
      .then((ids) => setMemberCols(new Set(ids)))
      .catch(() => {});
  }, [comic.id]);

  // Sample up to 16 evenly-spaced interior pages once per comic so scrubbing never
  // shifts the strip or spams archive extractions for intermediate pages.
  const previewPages = useMemo(() => {
    const count = Math.max(0, comic.pageCount);
    if (count === 0) return [];
    const maxTiles = Math.min(count, 16);
    const set = new Set<number>();
    for (let i = 0; i < maxTiles; i++) {
      const idx = Math.min(count - 1, Math.round((i * (count - 1)) / Math.max(1, maxTiles - 1)));
      set.add(idx);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [comic.pageCount]);

  // Closest sampled thumbnail index for visual highlight while scrubbing
  const nearestPreviewIdx = useMemo(() => {
    if (previewPages.length === 0) return -1;
    let best = previewPages[0];
    let bestDist = Math.abs(best - scrubIndex);
    for (const idx of previewPages) {
      const d = Math.abs(idx - scrubIndex);
      if (d < bestDist) {
        best = idx;
        bestDist = d;
      }
    }
    return best;
  }, [previewPages, scrubIndex]);

  // Keep the thumbnail strip scrolled proportionally to the scrubber position
  useEffect(() => {
    const el = stripRef.current;
    if (!el || comic.pageCount <= 1) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 0) return;
    const ratio = Math.min(1, Math.max(0, scrubIndex / (comic.pageCount - 1)));
    el.scrollLeft = ratio * maxScroll;
  }, [comic.pageCount, scrubIndex]);

  const handleAddTag = async () => {
    const trimmed = newTag.trim();
    if (!trimmed) return;
    setNewTag("");
    if (!isTauriRuntime()) {
      setTags((prev) => [
        ...prev,
        { id: Date.now(), name: trimmed, comicCount: 1 },
      ]);
      return;
    }
    try {
      const created = await addTagToComic(comic.id, trimmed);
      setTags((prev) =>
        prev.some((t) => t.id === created.id) ? prev : [...prev, created],
      );
      onLibraryMutated();
    } catch (err) {
      setMetaMessage(String(err));
    }
  };

  const handleDeleteTagGlobally = async (tag: TagRecord) => {
    if (!window.confirm(`Delete tag "#${tag.name}" from all comics in the library?`)) return;
    setTags((prev) => prev.filter((t) => t.id !== tag.id));
    if (isTauriRuntime()) {
      await deleteTag(tag.id).catch((err) => setMetaMessage(String(err)));
      onLibraryMutated();
    }
  };

  const handleRemoveTag = async (tagId: number) => {
    setTags((prev) => prev.filter((t) => t.id !== tagId));
    if (isTauriRuntime()) {
      await removeTagFromComic(comic.id, tagId).catch(() => {});
      onLibraryMutated();
    }
  };

  const handleCreateAndAddCollection = async () => {
    const trimmed = newColInput.trim();
    if (!trimmed || !onCreateCollection) return;
    setNewColInput("");
    const created = await onCreateCollection(trimmed);
    if (created) {
      await handleToggleCollection(created.id);
    }
  };

  const handleToggleCollection = async (collectionId: number) => {
    const wasMember = memberCols.has(collectionId);
    setMemberCols((prev) => {
      const next = new Set(prev);
      if (wasMember) next.delete(collectionId);
      else next.add(collectionId);
      return next;
    });
    if (isTauriRuntime()) {
      if (wasMember) {
        await removeComicFromCollection(collectionId, comic.id).catch(() => {});
      } else {
        await addComicToCollection(collectionId, comic.id).catch(() => {});
      }
      onLibraryMutated();
    }
  };

  const sizeMb = (comic.fileSize / (1024 * 1024)).toFixed(1);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="instant-peek-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel peek-modal" ref={panelRef}>
        <div className="modal-header" style={{ gap: "0.75rem" }}>
          <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: "0.5rem" }}>
            {isRenaming ? (
              <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                <input
                  type="text"
                  className="search-input"
                  style={{ flex: 1, minWidth: 0 }}
                  value={renameInput}
                  onChange={(e) => setRenameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSaveRename();
                    } else if (e.key === "Escape") {
                      e.stopPropagation();
                      setIsRenaming(false);
                      setRenameInput(liveComic.title);
                    }
                  }}
                  aria-label="Rename comic"
                  autoFocus
                />
                <button
                  type="button"
                  className="btn btn-accent"
                  onClick={() => void handleSaveRename()}
                >
                  Save
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setIsRenaming(false);
                    setRenameInput(liveComic.title);
                  }}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                <h2 id="instant-peek-title" style={{ overflowWrap: "anywhere", margin: 0 }}>
                  {liveComic.title}
                </h2>
                <button
                  type="button"
                  className="chip"
                  onClick={() => {
                    setRenameInput(liveComic.title);
                    setIsRenaming(true);
                  }}
                  title="Rename book"
                >
                  Rename
                </button>
              </div>
            )}
            <div className="comic-submeta">
              {formatComicSubmeta(liveComic)} · {liveComic.format.toUpperCase()} · {sizeMb} MB
            </div>
          </div>
          <div style={{ display: "flex", gap: "0.5rem", flexShrink: 0 }}>
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => {
                if (
                  !window.confirm(
                    `Remove "${liveComic.title}" from the library? The file on disk will not be deleted.`,
                  )
                ) {
                  return;
                }
                if (isTauriRuntime()) {
                  void removeComicEntry(comic.id).then(() => {
                    onLibraryMutated();
                    onClose();
                  });
                } else {
                  onLibraryMutated();
                  onClose();
                }
              }}
            >
              Remove from library
            </button>
            <button
              type="button"
              className="btn btn-accent"
              disabled={comic.isMissing || Boolean(comic.errorMessage)}
              onClick={() => {
                onClose();
                onOpenAtPage(liveComic);
              }}
            >
              {translate(lang, "peekReadNow")}
            </button>
            <button type="button" className="btn" onClick={onClose}>
              {translate(lang, "close")}
            </button>
          </div>
        </div>

        <div className="modal-body">
          <div className="peek-hero">
            {comic.format !== "txt" && !comic.isMissing && !comic.errorMessage && !coverFailed && (
              <img
                className="peek-cover"
                src={coverThumbUrl(comic.id)}
                alt=""
                onError={() => setCoverFailed(true)}
              />
            )}
            <div className="peek-details">
              <div className="modal-section" style={{ paddingBottom: "0.75rem" }}>
                <h3>{translate(lang, "peekCredits")}</h3>
                <div className="peek-credit-line">
                  <strong>{translate(lang, "peekWriter")}:</strong>{" "}
                  <span>{liveComic.writer || "—"}</span>
                </div>
                <div className="peek-credit-line">
                  <strong>{translate(lang, "peekPenciller")}:</strong>{" "}
                  <span>{liveComic.penciller || "—"}</span>
                </div>
              </div>

              <div className="modal-section" style={{ paddingBottom: 0, borderBottom: "none" }}>
                <h3>{translate(lang, "peekSynopsis")}</h3>
                <p className="peek-synopsis">
                  {liveComic.summary || translate(lang, "peekNoSynopsis")}
                </p>
                <div style={{ marginTop: "0.5rem", display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
                  <button
                    type="button"
                    className="btn"
                    disabled={fetchingMeta}
                    onClick={() => void handleFetchOnlineMeta()}
                  >
                    {fetchingMeta
                      ? translate(lang, "searchingComicVine")
                      : translate(lang, "fetchOnlineMetadataBtn")}
                  </button>
                  {liveComic.series && (liveComic.writer || liveComic.penciller || liveComic.summary) && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        if (!isTauriRuntime() || !liveComic.series) return;
                        void applySeriesMetadata(liveComic.series, {
                          writer: liveComic.writer,
                          penciller: liveComic.penciller,
                          summary: liveComic.summary,
                          year: liveComic.year,
                        })
                          .then((count) => {
                            setMetaMessage(`Applied credits to ${count} issue(s) in "${liveComic.series}".`);
                            onLibraryMutated();
                          })
                          .catch((err) => setMetaMessage(String(err)));
                      }}
                    >
                      {translate(lang, "applyToSeriesBtn")}
                    </button>
                  )}
                </div>
                {metaMessage && (
                  <p style={{ margin: "0.35rem 0 0", fontSize: "0.82rem", color: "var(--text-secondary)" }}>
                    {metaMessage}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Scrubbable interior page strip */}
          {!isTextDoc && comic.pageCount > 0 && !comic.isMissing && !comic.errorMessage && (
            <section className="modal-section">
              <div className="field-row">
                <h3>{translate(lang, "peekInteriorPages")}</h3>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <span className="comic-submeta">
                    Page {scrubIndex + 1} / {comic.pageCount}
                  </span>
                  <button
                    type="button"
                    className="chip"
                    onClick={() => {
                      onClose();
                      onOpenAtPage(liveComic, scrubIndex);
                    }}
                    aria-label={`Open page ${scrubIndex + 1}`}
                  >
                    Open p. {scrubIndex + 1} →
                  </button>
                </div>
              </div>
              <input
                type="range"
                className="peek-scrubber"
                min={0}
                max={Math.max(0, comic.pageCount - 1)}
                value={scrubIndex}
                onChange={(e) => setScrubIndex(Number(e.target.value))}
                aria-label="Scrub interior pages"
              />
              <div className="peek-strip" ref={stripRef}>
                {previewPages.map((idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`peek-strip-tile${idx === nearestPreviewIdx ? " active" : ""}`}
                    onClick={() => {
                      onClose();
                      onOpenAtPage(liveComic, idx);
                    }}
                    aria-label={`Jump to page ${idx + 1}`}
                  >
                    <img
                      src={filmstripThumbUrl(comic.id, idx)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                    <span className="filmstrip-page-num">{idx + 1}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Tags editor */}
          <section className="modal-section">
            <h3>{translate(lang, "tagsLabel")}</h3>
            <div className="chip-row">
              {tags.map((tag) => (
                <span key={tag.id} className="chip active" style={{ gap: "0.35rem" }}>
                  #{tag.name}
                  <button
                    type="button"
                    className="chip-x"
                    aria-label={`Remove tag ${tag.name}`}
                    title={`Remove #${tag.name} from this issue`}
                    onClick={() => void handleRemoveTag(tag.id)}
                  >
                    ×
                  </button>
                  <button
                    type="button"
                    className="chip-x"
                    aria-label={`Delete tag ${tag.name} from library`}
                    title={`Delete #${tag.name} from library`}
                    onClick={() => void handleDeleteTagGlobally(tag)}
                  >
                    🗑
                  </button>
                </span>
              ))}
            </div>
            <div style={{ display: "flex", gap: "0.45rem" }}>
              <input
                type="text"
                className="search-input"
                style={{ flex: 1 }}
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleAddTag();
                  }
                }}
                placeholder={translate(lang, "addTagPlaceholder")}
                aria-label={translate(lang, "addTagPlaceholder")}
              />
              <button
                type="button"
                className="btn"
                onClick={() => void handleAddTag()}
              >
                {translate(lang, "addAction")}
              </button>
            </div>
          </section>

          {/* Collections quick-membership (always visible, with inline create & add) */}
          <section className="modal-section">
            <h3>{translate(lang, "collectionsLabel")}</h3>
            {allCollections.length > 0 && (
              <div className="chip-row" style={{ marginBottom: "0.45rem" }}>
                {allCollections.map((col) => {
                  const active = memberCols.has(col.id);
                  return (
                    <button
                      key={col.id}
                      type="button"
                      className="chip"
                      aria-pressed={active}
                      onClick={() => void handleToggleCollection(col.id)}
                    >
                      {active ? "✓ " : "+ "}
                      {col.name}
                    </button>
                  );
                })}
              </div>
            )}
            {onCreateCollection && (
              <div className="peek-tag-input-row">
                <input
                  type="text"
                  className="search-input"
                  value={newColInput}
                  onChange={(e) => setNewColInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleCreateAndAddCollection();
                    }
                  }}
                  placeholder={translate(lang, "newCollectionPlaceholder")}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => void handleCreateAndAddCollection()}
                >
                  + {translate(lang, "createAction")}
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
