import type {
  ComicRecord,
  FolderRecord,
  LibraryFilterStatus,
  LibrarySortBy,
} from "../../types/panel";
import { translate, type TranslationKey } from "../../i18n";
import { ComicCard } from "./ComicCard";

interface LibraryViewProps {
  comics: ComicRecord[];
  folders: FolderRecord[];
  lang: string;
  isScanning: boolean;
  search: string;
  filterStatus: LibraryFilterStatus;
  sortBy: LibrarySortBy;
  sortDir: "asc" | "desc";
  selectedFolderId: number | null;
  duplicateCount: number;
  thumbVersions: Record<number, number>;
  onSearchChange: (value: string) => void;
  onFilterChange: (status: LibraryFilterStatus) => void;
  onSortByChange: (sortBy: LibrarySortBy) => void;
  onToggleSortDir: () => void;
  onSelectFolder: (folderId: number | null) => void;
  onAddFolder: () => void;
  onRescan: () => void;
  onOpenDuplicates: () => void;
  onOpenSettings: () => void;
  onOpenComic: (comic: ComicRecord) => void;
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
  lang,
  isScanning,
  search,
  filterStatus,
  sortBy,
  sortDir,
  selectedFolderId,
  duplicateCount,
  thumbVersions,
  onSearchChange,
  onFilterChange,
  onSortByChange,
  onToggleSortDir,
  onSelectFolder,
  onAddFolder,
  onRescan,
  onOpenDuplicates,
  onOpenSettings,
  onOpenComic,
}: LibraryViewProps) {
  return (
    <div className="app-root">
      <header className="library-header">
        <div className="brand-lockup">
          <h1 className="brand-title">{translate(lang, "appName")}</h1>
          <span className="brand-count">
            {translate(lang, "comicCount", { count: comics.length })}
          </span>
        </div>

        <input
          type="search"
          className="search-input"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={translate(lang, "searchPlaceholder")}
          aria-label={translate(lang, "searchLabel")}
        />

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

        <button type="button" className="btn" onClick={onOpenSettings}>
          {translate(lang, "settings")}
        </button>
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

      <main className="library-main">
        {comics.length === 0 ? (
          folders.length === 0 && filterStatus === "all" && !search.trim() ? (
            <section className="empty-state">
              <h2>{translate(lang, "emptyTitle")}</h2>
              <p>{translate(lang, "emptySubtitle")}</p>
              <button type="button" className="btn btn-accent" onClick={onAddFolder}>
                + {translate(lang, "addFolder")}
              </button>
            </section>
          ) : (
            <section className="empty-state">
              <p style={{ marginBottom: 0 }}>{translate(lang, "emptyFiltered")}</p>
            </section>
          )
        ) : (
          <div className="cover-grid">
            {comics.map((comic) => (
              <ComicCard
                key={comic.id}
                comic={comic}
                lang={lang}
                thumbVersion={thumbVersions[comic.id] ?? 0}
                onOpen={onOpenComic}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
