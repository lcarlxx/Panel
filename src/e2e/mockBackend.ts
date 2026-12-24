/**
 * In-browser fake of Panel's Rust backend, used only by the Playwright UI smoke suite.
 *
 * Playwright drives the real React app in Chromium, where no Tauri IPC exists. When
 * `PANEL_E2E=1` (see `scripts/e2e-dev-server.mjs`), `vite.config.ts` aliases the
 * `@tauri-apps/*` packages to the thin mocks in this directory, which route every
 * `invoke(...)` through {@link handleCommand}. The app therefore exercises its real
 * components, state, i18n, and keyboard handling against deterministic data.
 */
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type BookmarkRecord,
  type CollectionRecord,
  type ComicRecord,
  type FolderRecord,
  type LibraryFilterStatus,
  type LibraryQuery,
  type OcrJobStatus,
  type PageTickRecord,
  type PanelRectInput,
  type PanelRectRecord,
  type ReadingArcRecord,
  type TagRecord,
} from "../types/panel";

export interface MockBackendState {
  settings: AppSettings;
  folders: FolderRecord[];
  comics: ComicRecord[];
  bookmarks: BookmarkRecord[];
  tags: TagRecord[];
  collections: CollectionRecord[];
  arcs: ReadingArcRecord[];
  panelGuides: Record<string, PanelRectRecord[]>;
  pageTicks: PageTickRecord[];
  commands: string[];
}

export interface PanelE2EHooks {
  state: MockBackendState;
  commands: string[];
  /** Resets the backend to its fixture data (called from Playwright `beforeEach`). */
  reset: () => void;
}

const FOLDER_ID = 1;

function makeComic(overrides: Partial<ComicRecord> & Pick<ComicRecord, "id" | "title">): ComicRecord {
  const { id, title, ...rest } = overrides;
  const fileName = `${title.replace(/[^A-Za-z0-9]+/g, "_")}.cbz`;
  return {
    id,
    folderId: FOLDER_ID,
    path: `C:\\Comics\\${fileName}`,
    fileName,
    format: "cbz",
    fileSize: 48_234_567,
    modifiedTime: 1_767_000_000_000,
    contentHash: `hash-${id}`,
    title,
    series: null,
    issueNumber: null,
    year: 2026,
    writer: "Ada Synthetic",
    penciller: "Kel Synthetic",
    summary: "A synthetic issue generated for the automated UI smoke suite.",
    pageCount: 12,
    currentPage: 0,
    readStatus: "unread",
    readingDirection: "ltr",
    isMissing: false,
    errorMessage: null,
    coverAccent: "#d94f4f",
    addedAt: 1_767_000_000_000,
    lastReadAt: null,
    ...rest,
  };
}

function buildFixtureState(): MockBackendState {
  return {
    settings: { ...DEFAULT_SETTINGS },
    folders: [
      {
        id: FOLDER_ID,
        path: "C:\\Comics",
        addedAt: 1_767_000_000_000,
        lastScannedAt: 1_767_000_100_000,
      },
    ],
    comics: [
      makeComic({
        id: 1,
        title: "Synthetic Hero 1",
        series: "Synthetic Hero",
        issueNumber: "1",
        pageCount: 12,
        currentPage: 4,
        readStatus: "reading",
        lastReadAt: 1_767_000_500_000,
      }),
      makeComic({ id: 2, title: "Synthetic Hero 2", series: "Synthetic Hero", issueNumber: "2" }),
      makeComic({
        id: 3,
        title: "Night Shift",
        pageCount: 8,
        currentPage: 7,
        readStatus: "completed",
        format: "pdf",
      }),
      makeComic({
        id: 4,
        title: "Paper Moon",
        format: "epub",
        pageCount: 4,
        fileName: "Paper_Moon.epub",
        coverAccent: null,
      }),
      makeComic({ id: 5, title: "Zeta Files", format: "cbt", pageCount: 30 }),
      makeComic({
        id: 6,
        title: "Missing Tim",
        isMissing: true,
        fileName: "Missing_Tim.cbr",
        format: "cbr",
      }),
    ],
    bookmarks: [
      { id: 11, comicId: 1, pageIndex: 2, label: null, createdAt: 1_767_000_200_000 },
    ],
    tags: [{ id: 21, name: "noir", comicCount: 2 }],
    collections: [
      { id: 31, name: "Weekend Reading", description: null, comicCount: 2, createdAt: 1_767_000_000_000 },
    ],
    arcs: [],
    panelGuides: {},
    pageTicks: [],
    commands: [],
  };
}

export const mockState: MockBackendState = buildFixtureState();

export function resetMockBackend(): void {
  Object.assign(mockState, buildFixtureState());
  mockState.commands.length = 0;
}

function comicById(comicId: number): ComicRecord {
  const comic = mockState.comics.find((c) => c.id === comicId);
  if (!comic) throw new Error(`Unknown comic ${comicId}`);
  return comic;
}

function filterComics(query: LibraryQuery | null | undefined): ComicRecord[] {
  const q = query ?? {};
  const search = (q.search ?? "").trim().toLowerCase();
  let rows = mockState.comics.filter((comic) => {
    if (q.folderId != null && comic.folderId !== q.folderId) return false;
    if (q.filterStatus && q.filterStatus !== "all") {
      const status: LibraryFilterStatus = q.filterStatus;
      if (status === "errors" && !comic.errorMessage) return false;
      if (status === "missing" && !comic.isMissing) return false;
      if (status !== "errors" && status !== "missing" && comic.readStatus !== status) return false;
    }
    if (search && !comic.title.toLowerCase().includes(search)) return false;
    return true;
  });

  const dir = q.sortDir === "desc" ? -1 : 1;
  const sortBy = q.sortBy ?? "name";
  rows = [...rows].sort((a, b) => {
    if (sortBy === "last_read") {
      return dir * ((a.lastReadAt ?? 0) - (b.lastReadAt ?? 0));
    }
    if (sortBy === "date_added") {
      return dir * (a.addedAt - b.addedAt);
    }
    return dir * a.title.localeCompare(b.title);
  });
  return rows;
}

const ocrStatus = (comicId: number): OcrJobStatus => ({
  comicId,
  running: false,
  paused: false,
  indexedPages: 3,
  totalPages: 8,
  lastError: null,
});

/**
 * Handles one `invoke(command, args)` call from the frontend.
 * Unknown commands throw, exactly like Tauri does, so a missing mock is loud rather than silent.
 */
export async function handleCommand(
  command: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  mockState.commands.push(command);
  const num = (key: string): number => Number(args[key]);
  const str = (key: string): string => String(args[key] ?? "");

  switch (command) {
    // ── App / window shell ────────────────────────────────────────────────
    case "get_app_info":
      return { name: "Panel", version: "0.3.0-e2e" };
    case "get_recent_logs":
      return "[e2e] Panel smoke-test log";
    case "take_launch_files":
      return [];

    // ── Folders & library ─────────────────────────────────────────────────
    case "list_folders":
      return [...mockState.folders];
    case "add_folder": {
      const folder: FolderRecord = {
        id: mockState.folders.length + 1,
        path: str("path"),
        addedAt: Date.now(),
        lastScannedAt: Date.now(),
      };
      mockState.folders = [...mockState.folders, folder];
      return [
        folder,
        { scannedFiles: 3, addedOrUpdated: 3, skippedUnchanged: 0, markedMissing: 0, errors: 0 },
      ];
    }
    case "remove_folder":
      mockState.folders = mockState.folders.filter((f) => f.id !== num("folderId"));
      return null;
    case "scan_all_folders":
      return { scannedFiles: 6, addedOrUpdated: 0, skippedUnchanged: 6, markedMissing: 0, errors: 0 };
    case "open_external_path": {
      const path = str("path");
      return mockState.comics.find((c) => c.path === path) ?? null;
    }
    case "list_comics":
      return filterComics(args.query as LibraryQuery | null);
    case "get_comic":
      return mockState.comics.find((c) => c.id === num("comicId")) ?? null;
    case "remove_comic_entry":
      mockState.comics = mockState.comics.filter((c) => c.id !== num("comicId"));
      return null;
    case "find_duplicates":
      return [];
    case "queue_thumbnails":
      return null;
    case "update_reading_progress": {
      const comic = comicById(num("comicId"));
      const page = num("currentPage");
      comic.currentPage = page;
      comic.lastReadAt = Date.now();
      comic.readStatus = page >= comic.pageCount - 1 ? "completed" : "reading";
      return { ...comic };
    }

    // ── Pages & media ─────────────────────────────────────────────────────
    case "get_page_metadata":
      return {
        pageIndex: num("pageIndex"),
        width: 1000,
        height: 1500,
        isSpread: false,
        isText: false,
      };
    case "preload_pages":
      return null;
    case "get_text_chapter": {
      const comic = comicById(num("comicId"));
      return {
        title: `${comic.title} — Chapter ${num("chapterIndex") + 1}`,
        paragraphs: [
          "The synthetic chapter opens on an empty street.",
          "Panel is rendering this text through the mocked IPC bridge.",
        ],
        html: `<p>The synthetic chapter opens on an <em>empty</em> street.</p><p>Panel is rendering this text through the mocked IPC bridge.</p>`,
        chapterIndex: num("chapterIndex"),
        totalChapters: comic.pageCount,
      };
    }
    case "get_epub_book_info": {
      const comic = comicById(num("comicId"));
      return {
        metadata: {
          title: comic.title,
          creator: comic.writer,
          language: "en",
          description: comic.summary,
          series: comic.series,
          year: comic.year,
          readingDirection: comic.readingDirection,
          coverPath: null,
        },
        toc: Array.from({ length: comic.pageCount }, (_, i) => ({
          title: `Chapter ${i + 1}`,
          href: `ch${i + 1}.xhtml`,
          chapterIndex: i,
          fragment: null,
          children: [],
        })),
        chapterTitles: Array.from({ length: comic.pageCount }, (_, i) => `Chapter ${i + 1}`),
        chapterLengths: Array.from({ length: comic.pageCount }, () => 2400),
        isFixedLayout: false,
        writingMode: null,
      };
    }
    case "pick_save_file":
      return (args.defaultName as string | null) ?? "C:\\Comics\\saved-page.png";
    case "save_page_as_image":
      return null;

    // ── Bookmarks ─────────────────────────────────────────────────────────
    case "list_bookmarks":
      return mockState.bookmarks.filter((b) => b.comicId === num("comicId"));
    case "add_bookmark": {
      const bookmark: BookmarkRecord = {
        id: 100 + mockState.bookmarks.length,
        comicId: num("comicId"),
        pageIndex: num("pageIndex"),
        label: (args.label as string | null) ?? null,
        createdAt: Date.now(),
      };
      mockState.bookmarks = [...mockState.bookmarks, bookmark];
      return bookmark;
    }
    case "remove_bookmark": {
      const comicId = num("comicId");
      const pageIndex = num("pageIndex");
      mockState.bookmarks = mockState.bookmarks.filter(
        (b) => !(b.comicId === comicId && b.pageIndex === pageIndex),
      );
      return null;
    }

    // ── Settings ──────────────────────────────────────────────────────────
    case "get_settings":
      return { ...mockState.settings };
    case "save_settings":
      mockState.settings = { ...(args.settings as AppSettings) };
      return null;

    // ── Tags & collections ────────────────────────────────────────────────
    case "list_tags":
      return [...mockState.tags];
    case "get_comic_tags":
      return [];
    case "add_tag_to_comic": {
      const existing = mockState.tags.find((t) => t.name === str("tagName"));
      if (existing) return existing;
      const tag: TagRecord = { id: 200 + mockState.tags.length, name: str("tagName"), comicCount: 1 };
      mockState.tags = [...mockState.tags, tag];
      return tag;
    }
    case "remove_tag_from_comic":
    case "delete_tag":
      return null;
    case "list_collections":
      return [...mockState.collections];
    case "create_collection": {
      const collection: CollectionRecord = {
        id: 300 + mockState.collections.length,
        name: str("name"),
        description: (args.description as string | null) ?? null,
        comicCount: 0,
        createdAt: Date.now(),
      };
      mockState.collections = [...mockState.collections, collection];
      return collection;
    }
    case "delete_collection":
      mockState.collections = mockState.collections.filter((c) => c.id !== num("collectionId"));
      return null;
    case "add_comic_to_collection":
    case "remove_comic_from_collection":
      return null;
    case "get_comic_collection_ids":
      return [];

    // ── Reading arcs ──────────────────────────────────────────────────────
    case "list_arcs":
      return [...mockState.arcs];
    case "create_arc": {
      const arc: ReadingArcRecord = {
        id: 400 + mockState.arcs.length,
        name: str("name"),
        description: (args.description as string | null) ?? null,
        createdAt: Date.now(),
        comics: [],
        completedCount: 0,
        totalCount: 0,
      };
      mockState.arcs = [...mockState.arcs, arc];
      return arc;
    }
    case "delete_arc":
      mockState.arcs = mockState.arcs.filter((a) => a.id !== num("arcId"));
      return null;
    case "set_arc_comics":
      return null;
    case "preview_cbl_import":
      return {
        name: "Mock Event Arc",
        totalEntries: 2,
        matchedCount: 1,
        uncertainCount: 0,
        missingCount: 1,
        items: [
          {
            orderIndex: 0,
            series: mockState.comics[0]?.series ?? "Mock Series",
            number: mockState.comics[0]?.issueNumber ?? "1",
            volume: null,
            year: mockState.comics[0]?.year ?? 2024,
            status: "matched",
            matchedComicId: mockState.comics[0]?.id ?? null,
            candidates: mockState.comics[0]
              ? [
                  {
                    id: mockState.comics[0].id,
                    title: mockState.comics[0].title,
                    series: mockState.comics[0].series,
                    issueNumber: mockState.comics[0].issueNumber,
                    volume: null,
                    year: mockState.comics[0].year,
                    path: mockState.comics[0].path,
                  },
                ]
              : [],
          },
          {
            orderIndex: 1,
            series: "Missing Issue",
            number: "99",
            volume: null,
            year: 2025,
            status: "missing",
            matchedComicId: null,
            candidates: [],
          },
        ],
      };
    case "commit_cbl_import": {
      const ids = (args.comicIds as number[] | undefined) ?? [];
      const comics = ids
        .map((id) => mockState.comics.find((c) => c.id === id))
        .filter((c): c is ComicRecord => Boolean(c));
      const arc: ReadingArcRecord = {
        id: 400 + mockState.arcs.length,
        name: str("name"),
        description: "Imported from .cbl reading list",
        createdAt: Date.now(),
        comics,
        completedCount: comics.filter((c) => c.readStatus === "completed").length,
        totalCount: comics.length,
      };
      mockState.arcs = [...mockState.arcs, arc];
      return arc;
    }

    // ── Panel guides & ticks ──────────────────────────────────────────────
    case "get_page_panels":
      return mockState.panelGuides[`${num("comicId")}:${num("pageIndex")}`] ?? [];
    case "save_page_panels": {
      const key = `${num("comicId")}:${num("pageIndex")}`;
      const inputs = (args.panels as PanelRectInput[] | undefined) ?? [];
      const saved = inputs.map((panel, index) => ({
        id: index + 1,
        comicId: num("comicId"),
        pageIndex: num("pageIndex"),
        panelOrder: index,
        x: panel.x,
        y: panel.y,
        w: panel.w,
        h: panel.h,
        source: panel.source ?? "manual",
      }));
      mockState.panelGuides[key] = saved;
      return saved;
    }
    case "list_page_ticks":
      return mockState.pageTicks.filter((t) => t.comicId === num("comicId"));
    case "upsert_page_tick":
    case "delete_page_tick":
      return null;

    // ── Text search & OCR ─────────────────────────────────────────────────
    case "search_comic_text": {
      const query = str("query").toLowerCase();
      if (!query) return [];
      return [
        {
          comicId: num("comicId"),
          pageIndex: 1,
          snippet: `…the word "${query}" appears in the synthetic page text…`,
          source: "direct",
        },
      ];
    }
    case "start_text_index_job":
    case "pause_text_index_job":
    case "get_text_index_status":
      return ocrStatus(num("comicId"));
    case "get_series_display_preset": {
      const key = str("seriesKey").toLowerCase();
      return (mockState as unknown as { seriesPresets?: Record<string, unknown> }).seriesPresets?.[key] ?? null;
    }
    case "set_series_display_preset": {
      const store = mockState as unknown as {
        seriesPresets?: Record<string, { seriesKey: string; cleanupPreset: string; cleanupIntensity: number; updatedAt: number }>;
      };
      if (!store.seriesPresets) store.seriesPresets = {};
      const key = str("seriesKey").toLowerCase();
      store.seriesPresets[key] = {
        seriesKey: key,
        cleanupPreset: str("cleanupPreset"),
        cleanupIntensity: num("cleanupIntensity"),
        updatedAt: Date.now(),
      };
      return null;
    }

    // ── Updater plugin commands ───────────────────────────────────────────
    case "plugin:updater|check":
      return null;

    default:
      throw new Error(`[e2e] Unmocked Tauri command: ${command}`);
  }
}

declare global {
  interface Window {
    __PANEL_E2E__?: PanelE2EHooks;
  }
}

export function installE2EHooks(): void {
  if (typeof window === "undefined") return;
  window.__PANEL_E2E__ = {
    state: mockState,
    commands: mockState.commands,
    reset: resetMockBackend,
  };
}
