import { useEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent, type ReactNode } from "react";
import type {
  CollectionRecord,
  ComicRecord,
  FolderRecord,
  LibraryFilterStatus,
  LibrarySortBy,
  LibraryViewMode,
  TagRecord,
} from "../../types/panel";
import { coverThumbUrl, isTauriRuntime, listComics, openExternalUrl } from "../../lib/tauri";
import { translate, type TranslationKey } from "../../i18n";
import { groupComicsBySeries } from "../../lib/seriesGroup";
import { useFocusTrap } from "../../lib/useFocusTrap";
import { ComicCard } from "./ComicCard";

interface LibraryViewProps {
  comics: ComicRecord[];
  folders: FolderRecord[];
  tags: TagRecord[];
  collections: CollectionRecord[];
  lang: string;
  isScanning: boolean;
  search: string;
  filterStatus: LibraryFilterStatus;
  sortBy: LibrarySortBy;
  sortDir: "asc" | "desc";
  viewMode: LibraryViewMode;
  selectedFolderId: number | null;
  selectedTagId: number | null;
  selectedCollectionId: number | null;
  duplicateCount: number;
  thumbVersions: Record<number, number>;
  showFormatBadge?: boolean;
  showGetComicsButton?: boolean;
  showCollectionsBar?: boolean;
  longboxContent?: ReactNode;
  arcStripContent?: ReactNode;
  onSearchChange: (value: string) => void;
  onFilterChange: (status: LibraryFilterStatus) => void;
  onSortByChange: (sortBy: LibrarySortBy) => void;
  onToggleSortDir: () => void;
  onViewModeChange: (mode: LibraryViewMode) => void;
  onSelectFolder: (folderId: number | null) => void;
  onSelectTag: (tagId: number | null) => void;
  onSelectCollection: (collectionId: number | null) => void;
  onCreateCollection: (name: string, comicIds?: number[]) => void;
  onDeleteCollection: (collectionId: number) => void;
  onAddComicToCollection?: (collectionId: number, comicId: number) => void;
  onRemoveComicFromCollection?: (collectionId: number, comicId: number) => void;
  onAddFolder: () => void;
  onRescan: () => void;
  onOpenDuplicates: () => void;
  onOpenSettings: () => void;
  onOpenComic: (comic: ComicRecord) => void;
  onPeekComic: (comic: ComicRecord) => void;
  onVisibleComicIds?: (ids: number[]) => void;
}

const FILTER_OPTIONS: { value: LibraryFilterStatus; labelKey: TranslationKey }[] = [
  { value: "all", labelKey: "filterAll" },
  { value: "unread", labelKey: "filterUnread" },
  { value: "reading", labelKey: "filterReading" },
  { value: "completed", labelKey: "filterCompleted" },
  { value: "errors", labelKey: "filterErrors" },
  { value: "missing", labelKey: "filterMissing" },
];

export function LibraryView({
  comics,
  folders,
  tags,
  collections,
  lang,
  isScanning,
  search,
  filterStatus,
  sortBy,
  sortDir,
  viewMode,
  selectedFolderId,
  selectedTagId,
  selectedCollectionId,
  duplicateCount,
  thumbVersions,
  showFormatBadge = true,
  showGetComicsButton = false,
  showCollectionsBar = true,
  longboxContent,
  arcStripContent,
  onSearchChange,
  onFilterChange,
  onSortByChange,
  onToggleSortDir,
  onViewModeChange,
  onSelectFolder,
  onSelectTag,
  onSelectCollection,
  onCreateCollection,
  onDeleteCollection,
  onAddComicToCollection,
  onRemoveComicFromCollection,
  onAddFolder,
  onRescan,
  onOpenDuplicates,
  onOpenSettings,
  onOpenComic,
  onPeekComic,
  onVisibleComicIds,
}: LibraryViewProps) {
  const [createColOpen, setCreateColOpen] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [createColComics, setCreateColComics] = useState<ComicRecord[]>([]);
  const [createColSelectedIds, setCreateColSelectedIds] = useState<Set<number>>(() => new Set());
  const [createColSearch, setCreateColSearch] = useState("");
  const [confirmDeleteCol, setConfirmDeleteCol] = useState<CollectionRecord | null>(null);
  const [dragOverColId, setDragOverColId] = useState<number | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerComics, setPickerComics] = useState<ComicRecord[]>([]);
  const [pickerMemberIds, setPickerMemberIds] = useState<Set<number>>(() => new Set());
  const [pickerSearch, setPickerSearch] = useState("");
  const [groupBySeries, setGroupBySeries] = useState(false);
  const [selectedSeriesKey, setSelectedSeriesKey] = useState<string | null>(null);
  const [renderLimit, setRenderLimit] = useState(120);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pickerPanelRef = useRef<HTMLDivElement>(null);
  const createColPanelRef = useRef<HTMLDivElement>(null);
  const deleteColPanelRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  useFocusTrap(pickerPanelRef, pickerOpen);
  useFocusTrap(createColPanelRef, createColOpen);
  useFocusTrap(deleteColPanelRef, confirmDeleteCol !== null);

  const seriesGroups = useMemo(
    () => (groupBySeries ? groupComicsBySeries(comics) : []),
    [comics, groupBySeries],
  );
  const activeSeriesGroup = useMemo(
    () =>
      groupBySeries && selectedSeriesKey
        ? seriesGroups.find((g) => g.key === selectedSeriesKey) ?? null
        : null,
    [groupBySeries, selectedSeriesKey, seriesGroups],
  );
  const visibleIssues = activeSeriesGroup ? activeSeriesGroup.comics : comics;
  const windowedIssues = useMemo(
    () => visibleIssues.slice(0, renderLimit),
    [visibleIssues, renderLimit],
  );

  // Reset pagination window when filters/list change
  useEffect(() => {
    setRenderLimit(120);
  }, [search, filterStatus, selectedFolderId, selectedTagId, selectedCollectionId, groupBySeries, selectedSeriesKey]);

  // Progressive infinite windowing via IntersectionObserver so 5,000+ comic libraries stay snappy
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setRenderLimit((prev) => (prev < visibleIssues.length ? prev + 120 : prev));
        }
      },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visibleIssues.length]);

  // Feed viewport-bounded comic IDs up to App so background thumbnail generation covers scrolled items
  useEffect(() => {
    if (!onVisibleComicIds || viewMode !== "grid") return;
    const ids = groupBySeries && !activeSeriesGroup
      ? seriesGroups.slice(0, renderLimit).map((g) => g.coverComic.id)
      : windowedIssues.map((c) => c.id);
    if (ids.length > 0) {
      onVisibleComicIds(ids);
    }
  }, [activeSeriesGroup, groupBySeries, onVisibleComicIds, renderLimit, seriesGroups, viewMode, windowedIssues]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && confirmDeleteCol) {
        e.preventDefault();
        setConfirmDeleteCol(null);
        return;
      }
      if (e.key === "Escape" && createColOpen) {
        e.preventDefault();
        setCreateColOpen(false);
        return;
      }
      if (e.key === "Escape" && pickerOpen) {
        e.preventDefault();
        setPickerOpen(false);
        return;
      }
      if (pickerOpen || createColOpen || confirmDeleteCol || document.querySelector(".modal-backdrop")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (
        e.key === "/" &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement) &&
        !(e.target instanceof HTMLSelectElement)
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pickerOpen, createColOpen, confirmDeleteCol]);

  const activeCollection =
    selectedCollectionId !== null
      ? collections.find((c) => c.id === selectedCollectionId) ?? null
      : null;

  const openCollectionPicker = async () => {
    if (selectedCollectionId === null) return;
    setPickerSearch("");
    setPickerMemberIds(new Set(comics.map((c) => c.id)));
    setPickerOpen(true);
    if (!isTauriRuntime()) {
      setPickerComics(comics);
      return;
    }
    try {
      const [all, members] = await Promise.all([
        listComics({ filterStatus: "all", sortDir: "asc" }),
        listComics({ collectionId: selectedCollectionId, filterStatus: "all" }),
      ]);
      setPickerComics(all);
      setPickerMemberIds(new Set(members.map((m) => m.id)));
    } catch {
      setPickerComics(comics);
    }
  };

  const togglePickerComic = (comicId: number) => {
    if (selectedCollectionId === null) return;
    const isMember = pickerMemberIds.has(comicId);
    setPickerMemberIds((prev) => {
      const next = new Set(prev);
      if (isMember) next.delete(comicId);
      else next.add(comicId);
      return next;
    });
    if (isMember) {
      onRemoveComicFromCollection?.(selectedCollectionId, comicId);
    } else {
      onAddComicToCollection?.(selectedCollectionId, comicId);
    }
  };

  const handleCollectionDragOver = (e: ReactDragEvent, colId: number) => {
    if (!e.dataTransfer.types.includes("text/panel-comic-id")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (dragOverColId !== colId) setDragOverColId(colId);
  };

  const handleCollectionDrop = (e: ReactDragEvent, colId: number) => {
    e.preventDefault();
    setDragOverColId(null);
    const raw = e.dataTransfer.getData("text/panel-comic-id");
    const comicId = Number.parseInt(raw, 10);
    if (Number.isFinite(comicId)) {
      onAddComicToCollection?.(colId, comicId);
    }
  };

  const openCreateCollectionModal = async () => {
    setNewCollectionName("");
    setCreateColSearch("");
    setCreateColSelectedIds(new Set());
    setCreateColOpen(true);
    if (!isTauriRuntime()) {
      setCreateColComics(comics);
      return;
    }
    try {
      const all = await listComics({ filterStatus: "all", sortDir: "asc" });
      setCreateColComics(all);
    } catch {
      setCreateColComics(comics);
    }
  };

  const toggleCreateColComic = (comicId: number) => {
    setCreateColSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(comicId)) next.delete(comicId);
      else next.add(comicId);
      return next;
    });
  };

  const submitCollection = () => {
    const trimmed = newCollectionName.trim();
    if (!trimmed) return;
    onCreateCollection(trimmed, Array.from(createColSelectedIds));
    setNewCollectionName("");
    setCreateColSelectedIds(new Set());
    setCreateColOpen(false);
  };

  return (
    <div className="app-root">
      <header className="library-header">
        <div className="library-header-left">
          <div className="search-input-wrap">
            <svg
              className="search-input-icon"
              viewBox="0 0 24 24"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <line x1="20" y1="20" x2="16.2" y2="16.2" />
            </svg>
            <input
              ref={searchInputRef}
              type="search"
              className="search-input"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={translate(lang, "searchPlaceholder")}
              aria-label={translate(lang, "searchLabel")}
            />
          </div>
        </div>

        <div className="chip-row library-header-center" role="group" aria-label="Library view mode">
          <button
            type="button"
            className="chip"
            aria-pressed={viewMode === "grid" && !groupBySeries}
            onClick={() => {
              onViewModeChange("grid");
              setGroupBySeries(false);
              setSelectedSeriesKey(null);
            }}
          >
            {translate(lang, "issuesView")}
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={viewMode === "grid" && groupBySeries}
            onClick={() => {
              onViewModeChange("grid");
              setGroupBySeries(true);
            }}
          >
            {translate(lang, "seriesView")}
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={viewMode === "longbox"}
            onClick={() => onViewModeChange("longbox")}
          >
            {translate(lang, "viewLongbox")}
          </button>
        </div>

        <div className="library-header-right">
          <button
            type="button"
            className="btn btn-accent"
            onClick={onAddFolder}
            disabled={isScanning}
          >
            + {translate(lang, "addFolder")}
          </button>

          <button
            type="button"
            className="btn"
            onClick={onRescan}
            disabled={isScanning || folders.length === 0}
          >
            {isScanning ? translate(lang, "scanning") : translate(lang, "rescan")}
          </button>

          {duplicateCount > 0 && (
            <button type="button" className="btn" onClick={onOpenDuplicates}>
              {translate(lang, "duplicates")} ({duplicateCount})
            </button>
          )}

          {showGetComicsButton && (
            <button
              type="button"
              className="btn"
              title="Download comics from getcomics.org"
              onClick={() => {
                const url = "https://getcomics.org";
                if (isTauriRuntime()) {
                  void openExternalUrl(url).catch((err) => {
                    console.error("Failed to open external URL:", err);
                  });
                } else {
                  window.open(url, "_blank", "noopener,noreferrer");
                }
              }}
            >
              GetComics ↗
            </button>
          )}

          <button type="button" className="btn" onClick={onOpenSettings}>
            {translate(lang, "settings")}
          </button>
        </div>
      </header>

      <nav className="library-toolbar" aria-label={translate(lang, "libraryTitle")}>
        <div className="chip-row" role="group" aria-label="Filter by status">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className="chip"
              aria-pressed={filterStatus === opt.value}
              onClick={() => onFilterChange(opt.value)}
            >
              {translate(lang, opt.labelKey)}
            </button>
          ))}
        </div>

        <div className="sort-controls">
          <label htmlFor="library-sort-select" className="sr-only">
            Sort comics
          </label>
          <select
            id="library-sort-select"
            className="select-input"
            value={sortBy}
            onChange={(e) => onSortByChange(e.target.value as LibrarySortBy)}
          >
            <option value="name">{translate(lang, "sortByName")}</option>
            <option value="date_added">{translate(lang, "sortByDateAdded")}</option>
            <option value="last_read">{translate(lang, "sortByLastRead")}</option>
          </select>
          <button
            type="button"
            className="icon-btn"
            onClick={onToggleSortDir}
            aria-label={translate(lang, "sortDirectionToggle")}
            title={translate(lang, "sortDirectionToggle")}
          >
            {sortDir === "asc" ? "A↑" : "Z↓"}
          </button>
        </div>
      </nav>

      {/* Collections & Tags filter bar */}
      {(showCollectionsBar || tags.length > 0) && (
        <div className="meta-filter-bar">
          {showCollectionsBar && (
            <>
              <span className="meta-filter-label">{translate(lang, "collectionsLabel")}:</span>
              <div className="chip-row">
                {collections.map((col) => (
                  <span
                    key={col.id}
                    className={`chip${selectedCollectionId === col.id ? " active" : ""}${dragOverColId === col.id ? " drag-over" : ""}`}
                    style={{ gap: "0.3rem", cursor: "pointer" }}
                    onClick={() =>
                      onSelectCollection(selectedCollectionId === col.id ? null : col.id)
                    }
                    onDragOver={(e) => handleCollectionDragOver(e, col.id)}
                    onDragLeave={() => setDragOverColId((cur) => (cur === col.id ? null : cur))}
                    onDrop={(e) => handleCollectionDrop(e, col.id)}
                    title="Click to filter, or drag a comic here to add it"
                  >
                    <button
                      type="button"
                      className="chip-x"
                      style={{ fontWeight: 700, padding: 0 }}
                      aria-pressed={selectedCollectionId === col.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectCollection(selectedCollectionId === col.id ? null : col.id);
                      }}
                    >
                      {col.name} ({col.comicCount})
                    </button>
                    <button
                      type="button"
                      className="chip-x"
                      aria-label={`Delete collection ${col.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmDeleteCol(col);
                      }}
                    >
                      ×
                    </button>
                  </span>
                ))}
                <button
                  type="button"
                  className="chip"
                  onClick={() => void openCreateCollectionModal()}
                >
                  + {translate(lang, "createAction")}
                </button>
                {activeCollection && onAddComicToCollection && (
                  <button
                    type="button"
                    className="chip active"
                    onClick={() => void openCollectionPicker()}
                  >
                    + Add comics
                  </button>
                )}
              </div>
            </>
          )}

          {tags.length > 0 && (
            <>
              <span
                className="meta-filter-label"
                style={showCollectionsBar ? { marginLeft: "0.5rem" } : undefined}
              >
                {translate(lang, "tagsLabel")}:
              </span>
              <div className="chip-row">
                {tags.map((tag) => (
                  <button
                    key={tag.id}
                    type="button"
                    className="chip"
                    aria-pressed={selectedTagId === tag.id}
                    onClick={() => onSelectTag(selectedTagId === tag.id ? null : tag.id)}
                  >
                    #{tag.name} ({tag.comicCount})
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {folders.length > 1 && (
        <div className="library-toolbar" style={{ paddingTop: "0.4rem", paddingBottom: "0.4rem" }}>
          <div className="chip-row" role="group" aria-label="Filter by folder">
            <button
              type="button"
              className="chip"
              aria-pressed={selectedFolderId === null}
              onClick={() => onSelectFolder(null)}
            >
              {translate(lang, "allFolders")}
            </button>
            {folders.map((folder) => {
              const label = folder.path.split(/[\\/]/).filter(Boolean).pop() ?? folder.path;
              return (
                <button
                  key={folder.id}
                  type="button"
                  className="chip"
                  aria-pressed={selectedFolderId === folder.id}
                  onClick={() => onSelectFolder(folder.id)}
                  title={folder.path}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <main
        className={`library-main${viewMode === "longbox" && comics.length > 0 && longboxContent ? " is-coverflow" : ""}`}
      >
        {viewMode !== "longbox" && arcStripContent}

        {comics.length === 0 ? (
          folders.length === 0 &&
          filterStatus === "all" &&
          !search.trim() &&
          selectedTagId === null &&
          selectedCollectionId === null ? (
            <section className="empty-state">
              <h2>{translate(lang, "emptyTitle")}</h2>
              <p>{translate(lang, "emptySubtitle")}</p>
              <button type="button" className="btn btn-accent" onClick={onAddFolder}>
                + {translate(lang, "addFolder")}
              </button>
            </section>
          ) : (
            <section className="empty-state">
              <p style={{ marginBottom: activeCollection ? "0.9rem" : 0 }}>
                {translate(lang, "emptyFiltered")}
              </p>
              {activeCollection && onAddComicToCollection && (
                <button
                  type="button"
                  className="btn btn-accent"
                  onClick={() => void openCollectionPicker()}
                >
                  + Add comics to {activeCollection.name}
                </button>
              )}
            </section>
          )
        ) : viewMode === "longbox" && longboxContent ? (
          longboxContent
        ) : groupBySeries && !activeSeriesGroup ? (
          <div className="cover-grid">
            {seriesGroups.slice(0, renderLimit).map((group) => (
              <article key={group.key} className="series-stack-card">
                <button
                  type="button"
                  className="comic-card-main-btn"
                  onClick={() => setSelectedSeriesKey(group.key)}
                  aria-label={`${group.name} (${group.totalCount})`}
                >
                  <div className="cover-frame">
                    <img
                      className="cover-img loaded"
                      src={coverThumbUrl(
                        group.coverComic.id,
                        thumbVersions[group.coverComic.id] ?? 0,
                        group.coverComic.coverPageIndex,
                      )}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                    <div className="cover-badge-row">
                      <span className="format-tag">{group.totalCount}</span>
                      {group.unreadCount > 0 && (
                        <span className="status-tag">{group.unreadCount} NEW</span>
                      )}
                    </div>
                    {group.progressPercent > 0 && (
                      <div className="progress-strip" aria-hidden="true">
                        <div className="progress-strip-fill" style={{ width: `${group.progressPercent}%` }} />
                      </div>
                    )}
                  </div>
                  <div className="comic-meta">
                    <h3 className="comic-title">{group.name}</h3>
                    <p className="comic-submeta">
                      {translate(lang, "seriesIssuesCount", {
                        count: group.totalCount,
                        unread: group.unreadCount,
                      })}
                    </p>
                  </div>
                </button>
                {group.nextUnread && (
                  <button
                    type="button"
                    className="chip active series-continue-btn"
                    onClick={() => onOpenComic(group.nextUnread!)}
                  >
                    {translate(lang, "continueSeries")} →
                  </button>
                )}
              </article>
            ))}
            {seriesGroups.length > renderLimit && <div ref={sentinelRef} style={{ height: "1px" }} />}
          </div>
        ) : (
          <>
            {activeSeriesGroup && (
              <div className="series-breadcrumb">
                <button type="button" className="chip" onClick={() => setSelectedSeriesKey(null)}>
                  ← {translate(lang, "allSeries")}
                </button>
                <strong style={{ fontFamily: "var(--font-display)", textTransform: "uppercase" }}>
                  {activeSeriesGroup.name} ({activeSeriesGroup.totalCount})
                </strong>
                {activeSeriesGroup.nextUnread && (
                  <button
                    type="button"
                    className="chip active"
                    onClick={() => onOpenComic(activeSeriesGroup.nextUnread!)}
                  >
                    {translate(lang, "continueSeries")}: {activeSeriesGroup.nextUnread.title} →
                  </button>
                )}
              </div>
            )}
            <div className="cover-grid">
              {windowedIssues.map((comic) => (
                <ComicCard
                  key={comic.id}
                  comic={comic}
                  lang={lang}
                  thumbVersion={thumbVersions[comic.id] ?? 0}
                  showFormatBadge={showFormatBadge}
                  onOpen={onOpenComic}
                  onPeek={onPeekComic}
                />
              ))}
            </div>
            {visibleIssues.length > renderLimit && <div ref={sentinelRef} style={{ height: "1px" }} />}
          </>
        )}
      </main>

      {createColOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-collection-title"
          onClick={() => setCreateColOpen(false)}
        >
          <div
            className="modal-panel"
            ref={createColPanelRef}
            style={{ maxWidth: "560px" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2 id="create-collection-title">New Collection</h2>
              <button
                type="button"
                className="btn"
                onClick={() => setCreateColOpen(false)}
              >
                {translate(lang, "close")}
              </button>
            </div>
            <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                <label htmlFor="create-collection-name" style={{ fontWeight: 700, fontSize: "0.85rem" }}>
                  Collection Name
                </label>
                <input
                  id="create-collection-name"
                  type="text"
                  className="search-input"
                  style={{ width: "100%" }}
                  value={newCollectionName}
                  onChange={(e) => setNewCollectionName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      submitCollection();
                    }
                  }}
                  placeholder={translate(lang, "newCollectionPlaceholder")}
                  autoFocus
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: "0.45rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                  <span style={{ fontWeight: 700, fontSize: "0.85rem" }}>
                    Add Documents ({createColSelectedIds.size} selected)
                  </span>
                  {createColSelectedIds.size > 0 && (
                    <button
                      type="button"
                      className="chip"
                      onClick={() => setCreateColSelectedIds(new Set())}
                    >
                      Clear selection
                    </button>
                  )}
                </div>
                <input
                  type="search"
                  className="search-input"
                  style={{ width: "100%" }}
                  value={createColSearch}
                  onChange={(e) => setCreateColSearch(e.target.value)}
                  placeholder={translate(lang, "searchPlaceholder")}
                  aria-label="Filter documents to add"
                />
                <div className="collection-picker-list">
                  {createColComics
                    .filter((c) => {
                      const q = createColSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        c.title.toLowerCase().includes(q) ||
                        (c.series?.toLowerCase().includes(q) ?? false)
                      );
                    })
                    .map((c) => {
                      const checked = createColSelectedIds.has(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          className={`collection-picker-item${checked ? " is-selected" : ""}`}
                          aria-pressed={checked}
                          onClick={() => toggleCreateColComic(c.id)}
                        >
                          <span className="collection-picker-check">{checked ? "✓" : "+"}</span>
                          <span className="collection-picker-title">{c.title}</span>
                          <span className="format-tag">{c.format.toUpperCase()}</span>
                        </button>
                      );
                    })}
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem", marginTop: "0.25rem" }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setCreateColOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-accent"
                  disabled={!newCollectionName.trim()}
                  onClick={submitCollection}
                >
                  {createColSelectedIds.size > 0
                    ? `Create Collection (${createColSelectedIds.size})`
                    : "Create Collection"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteCol && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Delete collection ${confirmDeleteCol.name}`}
          onClick={() => setConfirmDeleteCol(null)}
        >
          <div
            className="modal-panel"
            ref={deleteColPanelRef}
            style={{ maxWidth: "420px" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2>Delete Collection</h2>
              <button
                type="button"
                className="btn"
                onClick={() => setConfirmDeleteCol(null)}
              >
                {translate(lang, "close")}
              </button>
            </div>
            <div className="modal-body">
              <p style={{ margin: "0 0 1rem", lineHeight: 1.5 }}>
                Delete collection <strong>&ldquo;{confirmDeleteCol.name}&rdquo;</strong>? Your comics
                remain untouched on disk.
              </p>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setConfirmDeleteCol(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => {
                    const id = confirmDeleteCol.id;
                    setConfirmDeleteCol(null);
                    onDeleteCollection(id);
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {pickerOpen && activeCollection && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Add comics to ${activeCollection.name}`}
          onClick={() => setPickerOpen(false)}
        >
          <div
            className="modal-panel"
            ref={pickerPanelRef}
            style={{ maxWidth: "560px" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2>{activeCollection.name}</h2>
              <button
                type="button"
                className="btn"
                onClick={() => setPickerOpen(false)}
              >
                Done
              </button>
            </div>
            <div className="modal-body">
              <input
                type="search"
                className="search-input"
                style={{ width: "100%", marginBottom: "0.75rem" }}
                value={pickerSearch}
                onChange={(e) => setPickerSearch(e.target.value)}
                placeholder={translate(lang, "searchPlaceholder")}
                autoFocus
              />
              <div className="collection-picker-list">
                {pickerComics
                  .filter((c) => {
                    const q = pickerSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      c.title.toLowerCase().includes(q) ||
                      (c.series?.toLowerCase().includes(q) ?? false)
                    );
                  })
                  .map((c) => {
                    const checked = pickerMemberIds.has(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`collection-picker-item${checked ? " is-selected" : ""}`}
                        aria-pressed={checked}
                        onClick={() => togglePickerComic(c.id)}
                      >
                        <span className="collection-picker-check">{checked ? "✓" : "+"}</span>
                        <span className="collection-picker-title">{c.title}</span>
                        <span className="format-tag">{c.format.toUpperCase()}</span>
                      </button>
                    );
                  })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
