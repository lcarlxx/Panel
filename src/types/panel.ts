export type ThemeName = "comic" | "high-contrast" | "light";
export type EpubTheme = "dark" | "light" | "sepia";
export type ReaderLayout = "single" | "double" | "webtoon";
export type FitMode = "fit-screen" | "fit-width" | "fit-height" | "original" | "custom";
export type ReadingDirection = "ltr" | "rtl";
export type PaperStockMode = "raw" | "newsprint" | "glossy";
export type ScanCleanupPreset = "off" | "yellowed" | "faded" | "balanced";

export interface ScanCleanupConfig {
  preset: ScanCleanupPreset;
  intensity: number; // 0..1
}

export const DEFAULT_SCAN_CLEANUP: ScanCleanupConfig = {
  preset: "off",
  intensity: 0,
};

export interface SeriesDisplayPresetRecord {
  seriesKey: string;
  cleanupPreset: ScanCleanupPreset;
  cleanupIntensity: number;
  updatedAt: number;
}

export interface ImageAdjustments {
  brightness: number; // 50..150 (100 default)
  contrast: number; // 50..150 (100 default)
  grayscale: boolean;
  invert: boolean;
}

export const DEFAULT_IMAGE_ADJUSTMENTS: ImageAdjustments = {
  brightness: 100,
  contrast: 100,
  grayscale: false,
  invert: false,
};
export type ReadStatus = "unread" | "reading" | "completed";
export type LibrarySortBy = "name" | "date_added" | "last_read";
export type LibraryFilterStatus = "all" | "unread" | "reading" | "completed" | "errors" | "missing";
export type LibraryViewMode = "grid" | "longbox";

export interface FolderRecord {
  id: number;
  path: string;
  addedAt: number;
  lastScannedAt: number | null;
}

export interface ComicRecord {
  id: number;
  folderId: number | null;
  path: string;
  fileName: string;
  format: string;
  fileSize: number;
  modifiedTime: number;
  contentHash: string;
  title: string;
  series: string | null;
  issueNumber: string | null;
  volume?: string | null;
  year: number | null;
  writer: string | null;
  penciller: string | null;
  summary: string | null;
  pageCount: number;
  currentPage: number;
  readStatus: ReadStatus;
  readingDirection: ReadingDirection;
  spreadOffset?: boolean;
  isMissing: boolean;
  errorMessage: string | null;
  coverAccent: string | null;
  coverPageIndex?: number | null;
  addedAt: number;
  lastReadAt: number | null;
}

export interface ScanReport {
  scannedFiles: number;
  addedOrUpdated: number;
  skippedUnchanged: number;
  markedMissing: number;
  errors: number;
}

export interface BookmarkRecord {
  id: number;
  comicId: number;
  pageIndex: number;
  label: string | null;
  createdAt: number;
}

export interface DuplicateGroup {
  contentHash: string;
  comics: ComicRecord[];
}

export interface LibraryQuery {
  sortBy?: LibrarySortBy;
  sortDir?: "asc" | "desc";
  filterStatus?: LibraryFilterStatus;
  folderId?: number | null;
  tagId?: number | null;
  collectionId?: number | null;
  search?: string;
}

export interface TagRecord {
  id: number;
  name: string;
  comicCount: number;
}

export interface CollectionRecord {
  id: number;
  name: string;
  description: string | null;
  comicCount: number;
  createdAt: number;
}

export interface ReadingArcRecord {
  id: number;
  name: string;
  description: string | null;
  createdAt: number;
  comics: ComicRecord[];
  completedCount: number;
  totalCount: number;
}

export interface PanelRectRecord {
  id: number;
  comicId: number;
  pageIndex: number;
  panelOrder: number;
  x: number;
  y: number;
  w: number;
  h: number;
  source: string;
}

export interface PanelRectInput {
  x: number;
  y: number;
  w: number;
  h: number;
  source?: string;
}

export interface PageTickRecord {
  id: number;
  comicId: number;
  pageIndex: number;
  title: string;
  kind: "chapter" | "splash" | string;
}

export interface TextSearchHit {
  comicId: number;
  pageIndex: number;
  matchIndex?: number;
  snippet: string;
  source: string;
}

export interface OcrJobStatus {
  comicId: number;
  running: boolean;
  paused: boolean;
  indexedPages: number;
  totalPages: number;
  lastError: string | null;
}

export interface PageMetadataDto {
  pageIndex: number;
  width: number | null;
  height: number | null;
  isSpread: boolean;
  isText: boolean;
}

export interface TextChapterDto {
  title: string;
  paragraphs: string[];
  html?: string | null;
  chapterIndex: number;
  totalChapters: number;
}

export interface TocEntry {
  title: string;
  href: string;
  chapterIndex: number | null;
  fragment: string | null;
  children: TocEntry[];
}

export interface EpubBookInfo {
  metadata: {
    title: string | null;
    creator: string | null;
    language: string | null;
    description: string | null;
    series: string | null;
    year: number | null;
    readingDirection: string | null;
    coverPath: string | null;
  };
  toc: TocEntry[];
  chapterTitles: string[];
  chapterLengths: number[];
  isFixedLayout: boolean;
  writingMode: string | null;
}

export interface AppSettings {
  theme: ThemeName;
  textScale: number;
  defaultLayout: ReaderLayout;
  defaultFitMode: FitMode;
  defaultReadingDirection: ReadingDirection;
  defaultPaperStock: PaperStockMode;
  spotColorSampling: boolean;
  touchSensitivity: number;
  language: string;
  checkUpdatesPrompt: boolean;
  comicvineApiKey?: string;
  showFormatBadge?: boolean;
  showGetComicsButton?: boolean;
  showReadingArcs?: boolean;
  showCollectionsBar?: boolean;
  epubTheme?: EpubTheme;
  readComicInfoXml?: boolean;
  tapZoneMode?: TapZoneMode;
  customKeymap?: Record<string, string>;
}

export type TapZoneMode = "standard" | "left-handed" | "right-handed" | "wide";

export interface CropMarginsDto {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface EpubHighlightRecord {
  id: string;
  comicId: number;
  chapterIndex: number;
  chapterTitle: string;
  text: string;
  color: string;
  note: string;
  createdAt: number;
}

export interface EpubPresetRecord {
  id: string;
  name: string;
  settingsJson: string;
  updatedAt: number;
}

export interface ReadingStatsRecord {
  totalComics: number;
  completedComics: number;
  readingComics: number;
  totalPagesRead: number;
  pagesToday: number;
  currentStreakDays: number;
}

export interface CblCandidateDto {
  id: number;
  title: string;
  series: string | null;
  issueNumber: string | null;
  volume: string | null;
  year: number | null;
  path: string;
}

export interface CblPreviewItemDto {
  orderIndex: number;
  series: string;
  number: string | null;
  volume: string | null;
  year: number | null;
  status: "matched" | "uncertain" | "missing";
  matchedComicId: number | null;
  candidates: CblCandidateDto[];
}

export interface CblImportPreviewDto {
  name: string;
  totalEntries: number;
  matchedCount: number;
  uncertainCount: number;
  missingCount: number;
  items: CblPreviewItemDto[];
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "comic",
  textScale: 1.0,
  defaultLayout: "single",
  defaultFitMode: "fit-screen",
  defaultReadingDirection: "ltr",
  defaultPaperStock: "raw",
  spotColorSampling: true,
  touchSensitivity: 1.0,
  language: "en",
  checkUpdatesPrompt: true,
  showGetComicsButton: false,
  showReadingArcs: false,
  showCollectionsBar: true,
  epubTheme: "dark",
  readComicInfoXml: false,
  tapZoneMode: "standard",
  customKeymap: {},
};
