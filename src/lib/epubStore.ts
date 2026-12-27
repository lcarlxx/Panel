/**
 * Client-side persistence and pure helpers for Panel's EPUB reader:
 * - Typography & layout preferences (global + per-book override; Atkinson Hyperlegible default)
 * - Built-in & custom reading presets ("Bedtime", "Textbook", "Dyslexia Friendly")
 * - Exact intra-chapter reading position anchors (CFI-like chapter + scroll ratio + text anchor)
 * - Multi-color highlights, notes, and export to Plain Text / Markdown / JSON
 * - Per-book reading pace (WPM) & time-left estimation
 */

import { getReaderPref, isTauriRuntime, setReaderPref } from "./tauri";

export type EpubFontFamily =
  | "atkinson"
  | "opendyslexic"
  | "serif"
  | "sans"
  | "mono"
  | "publisher";

export type EpubLayoutMode = "scroll" | "paginated-1" | "paginated-2";
export type EpubWritingMode = "horizontal" | "vertical";
export type EpubHighlightColor = "yellow" | "green" | "blue" | "pink";

export interface EpubTypography {
  fontFamily: EpubFontFamily;
  fontSizePx: number; // 14..32
  lineHeight: number; // 1.25..2.2
  marginCh: number; // 45..95 (max-width in ch when screenWidthPct is null)
  screenWidthPct: number | null; // 35..100 (% of screen width covered; null = Auto)
  paragraphSpacingEm: number; // 0.4..1.8
  align: "left" | "justify";
  hyphens: boolean;
  layout: EpubLayoutMode;
  writingMode: EpubWritingMode;
  overridePublisherStyles: boolean;
  dimDarkImages: boolean;
  showLightFooter: boolean;
  customCss: string;
}

export const DEFAULT_EPUB_TYPOGRAPHY: EpubTypography = {
  fontFamily: "atkinson",
  fontSizePx: 18,
  lineHeight: 1.72,
  marginCh: 68,
  screenWidthPct: null,
  paragraphSpacingEm: 1.05,
  align: "left",
  hyphens: true,
  layout: "scroll",
  writingMode: "horizontal",
  overridePublisherStyles: true,
  dimDarkImages: true,
  showLightFooter: true,
  customCss: "",
};

export interface EpubPreset {
  id: string;
  name: string;
  settings: Partial<EpubTypography>;
}

export const BUILTIN_EPUB_PRESETS: readonly EpubPreset[] = [
  {
    id: "default",
    name: "Default (Atkinson)",
    settings: { ...DEFAULT_EPUB_TYPOGRAPHY },
  },
  {
    id: "bedtime",
    name: "Bedtime",
    settings: {
      fontFamily: "atkinson",
      fontSizePx: 20,
      lineHeight: 1.85,
      marginCh: 62,
      dimDarkImages: true,
    },
  },
  {
    id: "textbook",
    name: "Textbook",
    settings: {
      fontFamily: "sans",
      fontSizePx: 16,
      lineHeight: 1.55,
      marginCh: 82,
      align: "justify",
      overridePublisherStyles: false,
    },
  },
  {
    id: "dyslexia",
    name: "Dyslexia Friendly",
    settings: {
      fontFamily: "opendyslexic",
      fontSizePx: 19,
      lineHeight: 1.9,
      marginCh: 60,
      paragraphSpacingEm: 1.4,
      align: "left",
    },
  },
];

export interface EpubPositionAnchor {
  chapterIndex: number;
  scrollRatio: number; // 0..1
  anchorText?: string;
  updatedAt: number;
}

export interface EpubHighlight {
  id: string;
  comicId: number;
  chapterIndex: number;
  chapterTitle: string;
  text: string;
  color: EpubHighlightColor;
  note: string;
  createdAt: number;
}

const TYPO_GLOBAL_KEY = "panel.epub.typography.global";
const typoBookKey = (comicId: number) => `panel.epub.typography.book.${comicId}`;
const anchorKey = (comicId: number) => `panel.epub.anchor.${comicId}`;
const highlightsKey = (comicId: number) => `panel.epub.highlights.${comicId}`;
const paceKey = (comicId: number) => `panel.epub.pace.${comicId}`;
const CUSTOM_PRESETS_KEY = "panel.epub.presets.custom";

export function fontFamilyCss(family: EpubFontFamily): string {
  switch (family) {
    case "atkinson":
      return '"Atkinson Hyperlegible", "Segoe UI", system-ui, sans-serif';
    case "opendyslexic":
      return '"OpenDyslexic", "Atkinson Hyperlegible", sans-serif';
    case "serif":
      return 'Georgia, "Palatino Linotype", "Book Antiqua", serif';
    case "sans":
      return '"Segoe UI", system-ui, -apple-system, sans-serif';
    case "mono":
      return 'var(--font-mono)';
    case "publisher":
      return "inherit";
  }
}

export function loadEpubTypography(comicId: number): EpubTypography {
  try {
    const perBook = window.localStorage.getItem(typoBookKey(comicId));
    if (perBook) {
      return { ...DEFAULT_EPUB_TYPOGRAPHY, ...JSON.parse(perBook) };
    }
    const global = window.localStorage.getItem(TYPO_GLOBAL_KEY);
    if (global) {
      return { ...DEFAULT_EPUB_TYPOGRAPHY, ...JSON.parse(global) };
    }
  } catch {
    // Ignore storage/parse errors
  }
  return { ...DEFAULT_EPUB_TYPOGRAPHY };
}

export function saveEpubTypography(comicId: number, next: EpubTypography): void {
  try {
    const json = JSON.stringify(next);
    window.localStorage.setItem(typoBookKey(comicId), json);
    window.localStorage.setItem(TYPO_GLOBAL_KEY, json);
  } catch {
    // Ignore storage errors
  }
}

export function loadEpubAnchor(comicId: number): EpubPositionAnchor | null {
  try {
    const raw = window.localStorage.getItem(anchorKey(comicId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EpubPositionAnchor>;
    if (typeof parsed.chapterIndex === "number" && typeof parsed.scrollRatio === "number") {
      return {
        chapterIndex: parsed.chapterIndex,
        scrollRatio: Math.max(0, Math.min(1, parsed.scrollRatio)),
        anchorText: typeof parsed.anchorText === "string" ? parsed.anchorText : undefined,
        updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
      };
    }
  } catch {
    // Ignore
  }
  return null;
}

export function saveEpubAnchor(comicId: number, anchor: EpubPositionAnchor): void {
  const json = JSON.stringify(anchor);
  try {
    window.localStorage.setItem(anchorKey(comicId), json);
  } catch {
    // Ignore
  }
  if (isTauriRuntime()) {
    void setReaderPref(`epub.anchor.${comicId}`, json).catch(() => {});
  }
}

export async function loadEpubAnchorAsync(comicId: number): Promise<EpubPositionAnchor | null> {
  const local = loadEpubAnchor(comicId);
  if (!isTauriRuntime()) return local;
  try {
    const raw = await getReaderPref(`epub.anchor.${comicId}`);
    if (!raw) return local;
    const parsed = JSON.parse(raw) as Partial<EpubPositionAnchor>;
    if (typeof parsed.chapterIndex === "number" && typeof parsed.scrollRatio === "number") {
      const remote: EpubPositionAnchor = {
        chapterIndex: parsed.chapterIndex,
        scrollRatio: Math.max(0, Math.min(1, parsed.scrollRatio)),
        anchorText: typeof parsed.anchorText === "string" ? parsed.anchorText : undefined,
        updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
      };
      if (!local || remote.updatedAt >= local.updatedAt) {
        return remote;
      }
    }
  } catch {
    // Fall back to local
  }
  return local;
}

export function loadEpubHighlights(comicId: number): EpubHighlight[] {
  try {
    const raw = window.localStorage.getItem(highlightsKey(comicId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as EpubHighlight[]) : [];
  } catch {
    return [];
  }
}

export function saveEpubHighlights(comicId: number, items: EpubHighlight[]): void {
  try {
    window.localStorage.setItem(highlightsKey(comicId), JSON.stringify(items));
  } catch {
    // Ignore
  }
}

export function loadCustomPresets(): EpubPreset[] {
  try {
    const raw = window.localStorage.getItem(CUSTOM_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as EpubPreset[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomPreset(name: string, settings: EpubTypography): EpubPreset[] {
  const trimmed = name.trim();
  if (!trimmed) return loadCustomPresets();
  const next: EpubPreset[] = [
    ...loadCustomPresets().filter((p) => p.name.toLowerCase() !== trimmed.toLowerCase()),
    { id: `custom-${Date.now()}`, name: trimmed, settings },
  ];
  try {
    window.localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export function deleteCustomPreset(id: string): EpubPreset[] {
  const next = loadCustomPresets().filter((p) => p.id !== id);
  try {
    window.localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

/**
 * Exports highlights and notes in Plain Text, Markdown, or JSON with chapter headings
 * and a `panel://book/:id/chapter/:idx` deep link back to the passage.
 */
export function exportHighlights(
  bookTitle: string,
  comicId: number,
  highlights: EpubHighlight[],
  format: "txt" | "md" | "json",
): string {
  const sorted = [...highlights].sort(
    (a, b) => a.chapterIndex - b.chapterIndex || a.createdAt - b.createdAt,
  );
  if (format === "json") {
    return JSON.stringify(
      {
        bookTitle,
        comicId,
        exportedAt: new Date().toISOString(),
        highlights: sorted.map((h) => ({
          ...h,
          deepLink: `panel://book/${comicId}/chapter/${h.chapterIndex + 1}`,
        })),
      },
      null,
      2,
    );
  }

  const lines: string[] = [];
  if (format === "md") {
    lines.push(`# ${bookTitle} — Highlights & Notes`, "");
  } else {
    lines.push(`${bookTitle} — Highlights & Notes`, "=".repeat(bookTitle.length + 21), "");
  }

  let lastChapter = -1;
  for (const h of sorted) {
    if (h.chapterIndex !== lastChapter) {
      lastChapter = h.chapterIndex;
      const heading = h.chapterTitle || `Chapter ${h.chapterIndex + 1}`;
      lines.push(format === "md" ? `## ${heading}` : `\n[${heading}]`, "");
    }
    const link = `panel://book/${comicId}/chapter/${h.chapterIndex + 1}`;
    if (format === "md") {
      lines.push(`> ${h.text}`);
      if (h.note.trim()) lines.push(`- **Note:** ${h.note.trim()}`);
      lines.push(`- *Color:* ${h.color} · [Jump to chapter](${link})`, "");
    } else {
      lines.push(`"${h.text}"`);
      if (h.note.trim()) lines.push(`  Note: ${h.note.trim()}`);
      lines.push(`  [${h.color}] ${link}`, "");
    }
  }
  return lines.join("\n");
}

/**
 * Estimates minutes remaining from word count and a per-book WPM pace (default 230 WPM).
 */
export function getBookWpm(comicId: number): number {
  try {
    const raw = window.localStorage.getItem(paceKey(comicId));
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= 80 && n <= 800) return n;
  } catch {
    // Ignore
  }
  return 230;
}

export function recordBookReadingSample(comicId: number, wordsRead: number, elapsedMs: number): number {
  if (wordsRead < 30 || elapsedMs < 5000) return getBookWpm(comicId);
  const sampleWpm = Math.max(80, Math.min(800, (wordsRead / elapsedMs) * 60_000));
  const prev = getBookWpm(comicId);
  const blended = Math.round(prev * 0.7 + sampleWpm * 0.3);
  try {
    window.localStorage.setItem(paceKey(comicId), String(blended));
  } catch {
    // Ignore
  }
  return blended;
}

export function estimateMinutesLeft(wordCount: number, progressRatio: number, wpm: number): number {
  const remainingWords = Math.max(0, wordCount * (1 - Math.max(0, Math.min(1, progressRatio))));
  return Math.max(1, Math.ceil(remainingWords / Math.max(80, wpm)));
}

export interface EpubPaginationMetrics {
  viewportW: number;
  viewportH: number;
  columnsPerSpread: 1 | 2;
  padX: number;
  columnGap: number;
  columnWidth: number;
  columnStride: number;
  pageStride: number;
}

/**
 * Computes exact multi-column pagination geometry so every single page (1-up)
 * or open-book spread (2-up) aligns to an exact integer multiple of `viewportW`
 * with zero cumulative drift when scrolling or snapping horizontally.
 *
 * Algebra (with `columnGap = 2 * padX`):
 * - 1-up: `colW = V - 2P`, `colStride = colW + 2P = V` -> page k = [kV, (k+1)V]
 * - 2-up: `colW = (V - 4P) / 2`, `colStride = colW + 2P = V/2` -> spread k = [kV, (k+1)V]
 */
export function computeEpubPaginationMetrics(
  viewportWidth: number,
  viewportHeight: number,
  layout: EpubLayoutMode,
): EpubPaginationMetrics {
  const safeW = Math.max(240, Math.floor(viewportWidth));
  // Ensure even integer width in 2-up mode so `V / 2` stays exact
  const columnsPerSpread: 1 | 2 = layout === "paginated-2" && safeW >= 640 ? 2 : 1;
  const viewportW = columnsPerSpread === 2 && safeW % 2 !== 0 ? safeW - 1 : safeW;
  const viewportH = Math.max(160, Math.floor(viewportHeight));

  const padX = Math.max(18, Math.min(36, Math.round(viewportW * 0.028)));
  const columnGap = padX * 2;

  if (columnsPerSpread === 2) {
    const columnWidth = Math.max(120, viewportW / 2 - 2 * padX);
    const columnStride = columnWidth + columnGap; // === viewportW / 2
    return {
      viewportW,
      viewportH,
      columnsPerSpread: 2,
      padX,
      columnGap,
      columnWidth,
      columnStride,
      pageStride: viewportW,
    };
  }

  const columnWidth = Math.max(160, viewportW - 2 * padX);
  const columnStride = columnWidth + columnGap; // === viewportW
  return {
    viewportW,
    viewportH,
    columnsPerSpread: 1,
    padX,
    columnGap,
    columnWidth,
    columnStride,
    pageStride: viewportW,
  };
}

/**
 * Counts how many horizontal pages / 2-page spreads a multi-column chapter occupies.
 */
export function computeEpubSpreadCount(scrollWidth: number, pageStride: number): number {
  const safeStride = Math.max(1, pageStride);
  // 2px subpixel rounding guard avoids phantom trailing blank spreads
  return Math.max(1, Math.ceil((scrollWidth - 2) / safeStride));
}

/**
 * Formats a concise human-readable page indicator for single-page or 2-page spread mode.
 */
export function formatEpubSpreadLabel(
  spreadIndex: number,
  totalSpreads: number,
  columnsPerSpread: 1 | 2,
  totalColumns?: number,
): string {
  const safeTotalSpreads = Math.max(1, totalSpreads);
  const idx = Math.max(0, Math.min(safeTotalSpreads - 1, spreadIndex));

  if (columnsPerSpread === 1) {
    return `Page ${idx + 1} / ${safeTotalSpreads}`;
  }

  const effectiveCols = Math.max(
    1,
    totalColumns && totalColumns > 0 ? totalColumns : safeTotalSpreads * 2,
  );
  const firstPage = idx * 2 + 1;
  const secondPage = Math.min(effectiveCols, firstPage + 1);
  if (firstPage >= secondPage) {
    return `Page ${firstPage} / ${effectiveCols}`;
  }
  return `Pages ${firstPage}–${secondPage} / ${effectiveCols}`;
}
