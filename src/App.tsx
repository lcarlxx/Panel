import { useCallback, useEffect, useState } from "react";
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type CblImportPreviewDto,
  type CollectionRecord,
  type ComicRecord,
  type DuplicateGroup,
  type FolderRecord,
  type LibraryFilterStatus,
  type LibrarySortBy,
  type LibraryViewMode,
  type ReadingArcRecord,
  type TagRecord,
} from "./types/panel";
import {
  addComicToCollection,
  addFolder,
  commitCblImport,
  createArc,
  createCollection,
  deleteArc,
  deleteCollection,
  findDuplicates,
  getSettings,
  isTauriRuntime,
  listArcs,
  listCollections,
  listComics,
  listFolders,
  listTags,
  listenDragDrop,
  listenLibraryUpdated,
  listenOpenPaths,
  listenThumbnailReady,
  openExternalPath,
  pickFolderDialog,
  pickOpenCblPath,
  previewCblImport,
  queueThumbnails,
  removeComicFromCollection,
  removeComicEntry,
  removeFolder,
  saveSettings,
  scanAllFolders,
  setArcComics,
  takeLaunchFiles,
} from "./lib/tauri";
import { translate } from "./i18n";
import { findNextIssue } from "./lib/seriesGroup";
import { LibraryView } from "./components/library/LibraryView";
import { TitleBar } from "./components/TitleBar";
import { LongboxView } from "./components/library/LongboxView";
import { ArcStrip } from "./components/library/ArcStrip";
import { CblImportModal } from "./components/library/CblImportModal";
import { DuplicatesModal } from "./components/library/DuplicatesModal";
import { InstantPeekModal } from "./components/library/InstantPeekModal";
import { ReaderView } from "./components/reader/ReaderView";
import { SettingsModal } from "./components/settings/SettingsModal";

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [folders, setFolders] = useState<FolderRecord[]>([]);
  const [comics, setComics] = useState<ComicRecord[]>([]);
  const [tags, setTags] = useState<TagRecord[]>([]);
  const [collections, setCollections] = useState<CollectionRecord[]>([]);
  const [arcs, setArcs] = useState<ReadingArcRecord[]>([]);
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([]);
  const [thumbVersions, setThumbVersions] = useState<Record<number, number>>({});

  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState<LibraryFilterStatus>("all");
  const [sortBy, setSortBy] = useState<LibrarySortBy>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [viewMode, setViewMode] = useState<LibraryViewMode>("grid");
  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
  const [selectedTagId, setSelectedTagId] = useState<number | null>(null);
  const [selectedCollectionId, setSelectedCollectionId] = useState<number | null>(null);

  const [activeComic, setActiveComic] = useState<ComicRecord | null>(null);
  const [peekComic, setPeekComic] = useState<ComicRecord | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [cblPreview, setCblPreview] = useState<CblImportPreviewDto | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const lang = settings.language;

  const notify = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Apply theme, accessible text scaling, and document language to root
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", settings.theme);
    document.documentElement.setAttribute("lang", settings.language);
    document.documentElement.style.setProperty(
      "--text-scale",
      String(settings.textScale),
    );
  }, [settings.language, settings.theme, settings.textScale]);

  // Keep WebView2 native pinch/zoom enabled (so Windows Precision Touchpad DirectManipulation
  // always delivers wheel+ctrlKey pinch events to the reader), while preventing WebView2 from
  // zooming the app UI chrome itself.
  useEffect(() => {
    const preventBrowserZoomWheel = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
      }
    };
    const preventBrowserZoomKeys = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        (["+", "=", "-", "_", "0"].includes(e.key) ||
          ["NumpadAdd", "NumpadSubtract", "Numpad0"].includes(e.code))
      ) {
        e.preventDefault();
      }
    };
    window.addEventListener("wheel", preventBrowserZoomWheel, { passive: false, capture: true });
    window.addEventListener("keydown", preventBrowserZoomKeys, { capture: true });
    return () => {
      window.removeEventListener("wheel", preventBrowserZoomWheel, { capture: true });
      window.removeEventListener("keydown", preventBrowserZoomKeys, { capture: true });
    };
  }, []);

  const refreshLibrary = useCallback(async () => {
    if (!isTauriRuntime()) return;
    try {
      const [folderList, comicList, dupGroups, tagList, collectionList, arcList] =
        await Promise.all([
          listFolders(),
          listComics({
            sortBy,
            sortDir,
            filterStatus,
            folderId: selectedFolderId,
            tagId: selectedTagId,
            collectionId: selectedCollectionId,
            search,
          }),
          findDuplicates(),
          listTags(),
          listCollections(),
          listArcs(),
        ]);
      setFolders(folderList);
      setComics(comicList);
      setDuplicates(dupGroups);
      setTags(tagList);
      setCollections(collectionList);
      setArcs(arcList);

      const pendingThumbIds = comicList
        .filter((c) => !c.isMissing && !c.errorMessage && c.format !== "txt")
        .slice(0, 80)
        .map((c) => c.id);
      if (pendingThumbIds.length > 0) {
        void queueThumbnails(pendingThumbIds);
      }
    } catch (err) {
      notify(String(err));
    }
  }, [
    filterStatus,
    notify,
    search,
    selectedCollectionId,
    selectedFolderId,
    selectedTagId,
    sortBy,
    sortDir,
  ]);

  const handleOpenExternalPaths = useCallback(
    async (paths: string[]) => {
      if (!isTauriRuntime() || paths.length === 0) return;
      for (const p of paths) {
        try {
          const opened = await openExternalPath(p);
          if (opened) {
            if (opened.errorMessage) {
              notify(`${opened.title}: ${opened.errorMessage}`);
            } else {
              setActiveComic(opened);
            }
          }
        } catch (err) {
          notify(String(err));
        }
      }
      await refreshLibrary();
    },
    [notify, refreshLibrary],
  );

  // Initial load: settings, library, and any Windows file-association launch paths
  useEffect(() => {
    if (!isTauriRuntime()) return;

    getSettings()
      .then(setSettings)
      .catch(() => {});

    takeLaunchFiles()
      .then((paths) => {
        if (paths.length > 0) {
          void handleOpenExternalPaths(paths);
        }
      })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-query library whenever sort/filter/search/folder changes (debounced for snappy typing)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshLibrary();
    }, search ? 100 : 0);
    return () => window.clearTimeout(timer);
  }, [refreshLibrary, search]);

  // Live backend events (watcher updates, progressive thumbnails, single-instance open, drag-drop)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    const unlisteners: (() => void)[] = [];

    Promise.all([
      listenLibraryUpdated(() => {
        void refreshLibrary();
      }),
      listenThumbnailReady(({ comicId, coverAccent }) => {
        setThumbVersions((prev) => ({
          ...prev,
          [comicId]: (prev[comicId] ?? 0) + 1,
        }));
        if (coverAccent) {
          setComics((prev) =>
            prev.map((c) => (c.id === comicId ? { ...c, coverAccent } : c)),
          );
        }
      }),
      listenOpenPaths((paths) => {
        void handleOpenExternalPaths(paths);
      }),
      listenDragDrop((ev) => {
        if (ev.type === "over") {
          setIsDragOver(true);
        } else if (ev.type === "leave") {
          setIsDragOver(false);
        } else if (ev.type === "drop") {
          setIsDragOver(false);
          void handleOpenExternalPaths(ev.paths);
        }
      }),
    ])
      .then((fns) => {
        if (!active) {
          fns.forEach((u) => u());
        } else {
          unlisteners.push(...fns);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisteners.forEach((u) => u());
    };
  }, [handleOpenExternalPaths, refreshLibrary]);

  const handleAddFolder = async () => {
    if (!isTauriRuntime()) {
      notify("Folder picker requires the Panel desktop app.");
      return;
    }
    try {
      const picked = await pickFolderDialog();
      if (!picked) return;
      setIsScanning(true);
      const [, report] = await addFolder(picked);
      notify(
        translate(lang, "scanCompleteNotice", {
          scanned: report.scannedFiles,
          added: report.addedOrUpdated,
          errors: report.errors,
        }),
      );
      await refreshLibrary();
    } catch (err) {
      notify(String(err));
    } finally {
      setIsScanning(false);
    }
  };

  const handleRescan = async () => {
    if (!isTauriRuntime()) return;
    setIsScanning(true);
    try {
      const report = await scanAllFolders();
      notify(
        translate(lang, "scanCompleteNotice", {
          scanned: report.scannedFiles,
          added: report.addedOrUpdated,
          errors: report.errors,
        }),
      );
      await refreshLibrary();
    } catch (err) {
      notify(String(err));
    } finally {
      setIsScanning(false);
    }
  };

  const handleRemoveFolder = async (folderId: number) => {
    if (!isTauriRuntime()) return;
    try {
      await removeFolder(folderId);
      if (selectedFolderId === folderId) {
        setSelectedFolderId(null);
      }
      await refreshLibrary();
    } catch (err) {
      notify(String(err));
    }
  };

  const handleRemoveDuplicateEntry = async (comicId: number) => {
    if (!isTauriRuntime()) return;
    try {
      await removeComicEntry(comicId);
      await refreshLibrary();
    } catch (err) {
      notify(String(err));
    }
  };

  const handleChangeSettings = (next: AppSettings) => {
    setSettings(next);
    if ((next.showCollectionsBar ?? true) === false && selectedCollectionId !== null) {
      setSelectedCollectionId(null);
    }
    if (isTauriRuntime()) {
      void saveSettings(next).catch((err) => notify(String(err)));
    }
  };

  const handleOpenComic = (comic: ComicRecord, startPage?: number) => {
    if (comic.isMissing) {
      notify(
        `"${comic.title}" is currently missing on disk (${comic.path}). Reconnect the drive or rescan to re-link without losing reading progress.`,
      );
      return;
    }
    if (comic.errorMessage) {
      notify(`${comic.title}: ${comic.errorMessage}`);
      return;
    }
    if (typeof startPage === "number") {
      setActiveComic({ ...comic, currentPage: startPage });
    } else {
      setActiveComic(comic);
    }
  };

  const handleCreateCollection = async (
    name: string,
    comicIds?: number[],
  ): Promise<CollectionRecord | null> => {
    const ids = comicIds ?? [];
    if (!isTauriRuntime()) {
      const created: CollectionRecord = {
        id: Date.now(),
        name,
        description: null,
        comicCount: ids.length,
        createdAt: Date.now(),
      };
      setCollections((prev) => [...prev, created]);
      return created;
    }
    try {
      const created = await createCollection(name);
      for (const comicId of ids) {
        await addComicToCollection(created.id, comicId);
      }
      await refreshLibrary();
      return created;
    } catch (err) {
      notify(String(err));
      return null;
    }
  };

  const handleAddComicToCollection = async (collectionId: number, comicId: number) => {
    const col = collections.find((c) => c.id === collectionId);
    if (!isTauriRuntime()) {
      setCollections((prev) =>
        prev.map((c) => (c.id === collectionId ? { ...c, comicCount: c.comicCount + 1 } : c)),
      );
      if (col) notify(`Added to "${col.name}"`);
      return;
    }
    try {
      await addComicToCollection(collectionId, comicId);
      await refreshLibrary();
      if (col) notify(`Added to "${col.name}"`);
    } catch (err) {
      notify(String(err));
    }
  };

  const handleRemoveComicFromCollection = async (collectionId: number, comicId: number) => {
    if (!isTauriRuntime()) {
      setCollections((prev) =>
        prev.map((c) =>
          c.id === collectionId ? { ...c, comicCount: Math.max(0, c.comicCount - 1) } : c,
        ),
      );
      return;
    }
    try {
      await removeComicFromCollection(collectionId, comicId);
      await refreshLibrary();
    } catch (err) {
      notify(String(err));
    }
  };

  const handleDeleteCollection = async (collectionId: number) => {
    if (!isTauriRuntime()) {
      if (selectedCollectionId === collectionId) {
        setSelectedCollectionId(null);
      }
      setCollections((prev) => prev.filter((c) => c.id !== collectionId));
      return;
    }
    try {
      await deleteCollection(collectionId);
      if (selectedCollectionId === collectionId) {
        setSelectedCollectionId(null);
      } else {
        await refreshLibrary();
      }
    } catch (err) {
      notify(String(err));
    }
  };

  const handleCreateArc = async (name: string) => {
    if (!isTauriRuntime()) {
      setArcs((prev) => [
        {
          id: Date.now(),
          name,
          description: null,
          createdAt: Date.now(),
          comics: [],
          completedCount: 0,
          totalCount: 0,
        },
        ...prev,
      ]);
      return;
    }
    try {
      await createArc(name);
      await refreshLibrary();
    } catch (err) {
      notify(String(err));
    }
  };

  const handleDeleteArc = async (arcId: number) => {
    if (!isTauriRuntime()) {
      setArcs((prev) => prev.filter((a) => a.id !== arcId));
      return;
    }
    try {
      await deleteArc(arcId);
      await refreshLibrary();
    } catch (err) {
      notify(String(err));
    }
  };

  const handleUpdateArcComics = async (arcId: number, comicIds: number[]) => {
    if (!isTauriRuntime()) {
      setArcs((prev) =>
        prev.map((a) => {
          if (a.id !== arcId) return a;
          const ordered = comicIds
            .map((id) => comics.find((c) => c.id === id))
            .filter((c): c is ComicRecord => Boolean(c));
          return {
            ...a,
            comics: ordered,
            totalCount: ordered.length,
            completedCount: ordered.filter((c) => c.readStatus === "completed").length,
          };
        }),
      );
      return;
    }
    try {
      await setArcComics(arcId, comicIds);
      await refreshLibrary();
    } catch (err) {
      notify(String(err));
    }
  };

  const handleImportCblClick = async () => {
    try {
      if (!isTauriRuntime()) {
        const preview = await previewCblImport("mock.cbl");
        setCblPreview(preview);
        return;
      }
      const path = await pickOpenCblPath();
      if (!path) return;
      const preview = await previewCblImport(path);
      setCblPreview(preview);
    } catch (err) {
      notify(String(err));
    }
  };

  const handleConfirmCblImport = async (arcName: string, orderedComicIds: number[]) => {
    if (orderedComicIds.length === 0) {
      notify(translate(lang, "cblNoSelection"));
      return;
    }
    try {
      await commitCblImport(arcName, orderedComicIds);
      setCblPreview(null);
      await refreshLibrary();
      notify(translate(lang, "cblImportSuccess", { name: arcName, count: orderedComicIds.length }));
    } catch (err) {
      notify(String(err));
    }
  };

  const handleProgressUpdated = useCallback((updated: ComicRecord) => {
    setComics((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    setActiveComic((prev) => (prev && prev.id === updated.id ? updated : prev));
  }, []);

  const handleVisibleComicIds = useCallback((ids: number[]) => {
    if (!isTauriRuntime() || ids.length === 0) return;
    void queueThumbnails(ids);
  }, []);

  const nextIssue = activeComic ? findNextIssue(activeComic, comics, arcs) : null;

  return (
    <div className="app-shell">
      <TitleBar lang={lang} showFullscreen={Boolean(activeComic)} />
      <div className="app-shell-body">
        {activeComic ? (
        <ReaderView
          key={activeComic.id}
          comic={activeComic}
          settings={settings}
          nextIssue={nextIssue}
          onOpenNextIssue={(next) => handleOpenComic(next)}
          onExit={() => {
            setActiveComic(null);
            void refreshLibrary();
          }}
          onProgressUpdated={handleProgressUpdated}
          onChangeSettings={handleChangeSettings}
          onNotify={notify}
        />
      ) : (
        <LibraryView
          comics={comics}
          folders={folders}
          tags={tags}
          collections={collections}
          lang={lang}
          isScanning={isScanning}
          search={search}
          filterStatus={filterStatus}
          sortBy={sortBy}
          sortDir={sortDir}
          viewMode={viewMode}
          selectedFolderId={selectedFolderId}
          selectedTagId={selectedTagId}
          selectedCollectionId={selectedCollectionId}
          duplicateCount={duplicates.length}
          thumbVersions={thumbVersions}
          showFormatBadge={settings.showFormatBadge ?? true}
          showGetComicsButton={settings.showGetComicsButton ?? false}
          showCollectionsBar={settings.showCollectionsBar ?? true}
          longboxContent={
            <LongboxView
              comics={comics}
              lang={lang}
              thumbVersions={thumbVersions}
              showFormatBadge={settings.showFormatBadge ?? true}
              onOpenComic={(c) => handleOpenComic(c)}
              onPeekComic={(c) => setPeekComic(c)}
            />
          }
          arcStripContent={
            (settings.showReadingArcs ?? false) && (comics.length > 0 || arcs.length > 0) ? (
              <ArcStrip
                arcs={arcs}
                allComics={comics}
                lang={lang}
                thumbVersions={thumbVersions}
                onCreateArc={(name) => void handleCreateArc(name)}
                onImportCbl={() => void handleImportCblClick()}
                onDeleteArc={(id) => void handleDeleteArc(id)}
                onUpdateArcComics={(arcId, ids) => void handleUpdateArcComics(arcId, ids)}
                onOpenComic={(c) => handleOpenComic(c)}
              />
            ) : undefined
          }
          onSearchChange={setSearch}
          onFilterChange={setFilterStatus}
          onSortByChange={setSortBy}
          onToggleSortDir={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
          onViewModeChange={setViewMode}
          onSelectFolder={setSelectedFolderId}
          onSelectTag={setSelectedTagId}
          onSelectCollection={setSelectedCollectionId}
          onCreateCollection={(name, comicIds) => void handleCreateCollection(name, comicIds)}
          onDeleteCollection={(id) => void handleDeleteCollection(id)}
          onAddComicToCollection={(colId, comicId) =>
            void handleAddComicToCollection(colId, comicId)
          }
          onRemoveComicFromCollection={(colId, comicId) =>
            void handleRemoveComicFromCollection(colId, comicId)
          }
          onAddFolder={() => void handleAddFolder()}
          onRescan={() => void handleRescan()}
          onOpenDuplicates={() => setShowDuplicates(true)}
          onOpenSettings={() => setShowSettings(true)}
          onOpenComic={(c) => handleOpenComic(c)}
          onPeekComic={(c) => setPeekComic(c)}
          onVisibleComicIds={handleVisibleComicIds}
        />
        )}
      </div>

      {peekComic && (
        <InstantPeekModal
          comic={peekComic}
          allCollections={collections}
          thumbVersion={thumbVersions[peekComic.id] ?? 0}
          onCreateCollection={handleCreateCollection}
          lang={lang}
          onOpenAtPage={(c, pageIdx) => handleOpenComic(c, pageIdx)}
          onLibraryMutated={() => void refreshLibrary()}
          onClose={() => setPeekComic(null)}
        />
      )}

      {showDuplicates && (
        <DuplicatesModal
          groups={duplicates}
          lang={lang}
          onRemoveEntry={(id) => void handleRemoveDuplicateEntry(id)}
          onClose={() => setShowDuplicates(false)}
        />
      )}

      {cblPreview && (
        <CblImportModal
          preview={cblPreview}
          allComics={comics}
          lang={lang}
          onConfirm={(name, ids) => void handleConfirmCblImport(name, ids)}
          onClose={() => setCblPreview(null)}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          folders={folders}
          onChangeSettings={handleChangeSettings}
          onAddFolder={() => void handleAddFolder()}
          onRemoveFolder={(id) => void handleRemoveFolder(id)}
          onLibraryMutated={() => void refreshLibrary()}
          onNotify={notify}
          onClose={() => setShowSettings(false)}
        />
      )}

      {isDragOver && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-overlay-box">{translate(lang, "dropHint")}</div>
        </div>
      )}

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {toast ?? ""}
      </div>
      {toast && (
        <div className="toast-banner" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
