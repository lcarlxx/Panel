export type ThemeName = "comic" | "high-contrast" | "light";
export type ReaderLayout = "single" | "double" | "webtoon";
export type FitMode = "fit-width" | "fit-height" | "original" | "custom";
export type ReadingDirection = "ltr" | "rtl";
export type ReadStatus = "unread" | "reading" | "completed";
export type LibrarySortBy = "name" | "date_added" | "last_read";
export type LibraryFilterStatus = "all" | "unread" | "reading" | "completed" | "errors" | "missing";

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
  year: number | null;
  pageCount: number;
  currentPage: number;
  readStatus: ReadStatus;
  readingDirection: ReadingDirection;
  isMissing: boolean;
  errorMessage: string | null;
  coverAccent: string | null;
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
  search?: string;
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
  chapterIndex: number;
  totalChapters: number;
}

export interface AppSettings {
  theme: ThemeName;
  textScale: number;
  defaultLayout: ReaderLayout;
  defaultFitMode: FitMode;
  defaultReadingDirection: ReadingDirection;
  touchSensitivity: number;
  language: string;
  checkUpdatesPrompt: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "comic",
  textScale: 1.0,
  defaultLayout: "single",
  defaultFitMode: "fit-height",
  defaultReadingDirection: "ltr",
  touchSensitivity: 1.0,
  language: "en",
  checkUpdatesPrompt: true,
};
