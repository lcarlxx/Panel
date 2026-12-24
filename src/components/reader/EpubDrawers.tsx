import { useEffect, useState } from "react";
import type { TocEntry } from "../../types/panel";
import {
  deleteEpubPresetDb,
  isTauriRuntime,
  listEpubPresetsDb,
  pickSaveTextPath,
  saveTextFile,
  upsertEpubPresetDb,
} from "../../lib/tauri";
import {
  BUILTIN_EPUB_PRESETS,
  DEFAULT_EPUB_TYPOGRAPHY,
  deleteCustomPreset,
  exportHighlights,
  loadCustomPresets,
  saveCustomPreset,
  type EpubFontFamily,
  type EpubHighlight,
  type EpubLayoutMode,
  type EpubTypography,
  type EpubWritingMode,
} from "../../lib/epubStore";

interface EpubTocDrawerProps {
  toc: TocEntry[];
  chapterTitles: string[];
  currentChapter: number;
  onJump: (chapterIndex: number, fragment?: string | null) => void;
  onClose: () => void;
}

function TocBranch({
  entries,
  depth,
  currentChapter,
  onJump,
}: {
  entries: TocEntry[];
  depth: number;
  currentChapter: number;
  onJump: (chapterIndex: number, fragment?: string | null) => void;
}) {
  return (
    <ul className="epub-toc-list" style={{ paddingLeft: depth > 0 ? "0.9rem" : 0 }}>
      {entries.map((entry, idx) => {
        const active = entry.chapterIndex === currentChapter;
        return (
          <li key={`${entry.href}-${entry.title}-${idx}`}>
            <button
              type="button"
              className={`search-hit-btn${active ? " epub-toc-active" : ""}`}
              disabled={entry.chapterIndex === null}
              onClick={() => {
                if (entry.chapterIndex !== null) {
                  onJump(entry.chapterIndex, entry.fragment);
                }
              }}
            >
              <span style={{ fontWeight: active ? 700 : 500 }}>{entry.title}</span>
              {entry.chapterIndex !== null && (
                <span className="comic-submeta">Ch. {entry.chapterIndex + 1}</span>
              )}
            </button>
            {entry.children.length > 0 && (
              <TocBranch
                entries={entry.children}
                depth={depth + 1}
                currentChapter={currentChapter}
                onJump={onJump}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function EpubTocDrawer({
  toc,
  chapterTitles,
  currentChapter,
  onJump,
  onClose,
}: EpubTocDrawerProps) {
  const effectiveToc: TocEntry[] =
    toc.length > 0
      ? toc
      : chapterTitles.map((title, i) => ({
          title,
          href: `#ch-${i}`,
          chapterIndex: i,
          fragment: null,
          children: [],
        }));

  return (
    <aside
      className="search-drawer epub-drawer"
      aria-label="Table of Contents"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="epub-drawer-head">
        <strong>Contents</strong>
        <button type="button" className="chip" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="search-results-list" style={{ maxHeight: "60vh" }}>
        {effectiveToc.length === 0 ? (
          <p className="comic-submeta">No chapters found.</p>
        ) : (
          <TocBranch
            entries={effectiveToc}
            depth={0}
            currentChapter={currentChapter}
            onJump={(ch, frag) => {
              onJump(ch, frag);
              onClose();
            }}
          />
        )}
      </div>
    </aside>
  );
}

interface EpubTypographyDrawerProps {
  typography: EpubTypography;
  onChange: (next: EpubTypography) => void;
  onClose: () => void;
}

export function EpubTypographyDrawer({
  typography,
  onChange,
  onClose,
}: EpubTypographyDrawerProps) {
  const [customPresets, setCustomPresets] = useState(() => loadCustomPresets());
  const [presetName, setPresetName] = useState("");
  const patch = (p: Partial<EpubTypography>) => onChange({ ...typography, ...p });

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    listEpubPresetsDb()
      .then((rows) => {
        if (!active) return;
        if (rows.length > 0) {
          setCustomPresets(
            rows.map((r) => ({
              id: r.id,
              name: r.name,
              settings: JSON.parse(r.settingsJson) as Partial<EpubTypography>,
            })),
          );
        } else {
          // One-time idempotent migration from localStorage into SQLite
          const local = loadCustomPresets();
          for (const p of local) {
            void upsertEpubPresetDb(p.id, p.name, JSON.stringify(p.settings)).catch(() => {});
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return (
    <aside
      className="search-drawer epub-drawer"
      aria-label="EPUB Typography & Layout"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="epub-drawer-head">
        <strong>Typography &amp; Layout</strong>
        <button type="button" className="chip" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="epub-drawer-body">
        <div className="field-row">
          <label htmlFor="epub-font-family">Font</label>
          <select
            id="epub-font-family"
            className="select-input"
            value={typography.fontFamily}
            onChange={(e) => patch({ fontFamily: e.target.value as EpubFontFamily })}
          >
            <option value="atkinson">Atkinson Hyperlegible (Default)</option>
            <option value="opendyslexic">OpenDyslexic</option>
            <option value="serif">Serif</option>
            <option value="sans">Sans-Serif</option>
            <option value="mono">Monospace</option>
            <option value="publisher">Publisher Default</option>
          </select>
        </div>

        <div className="field-row">
          <label htmlFor="epub-font-size">Size ({typography.fontSizePx}px)</label>
          <input
            id="epub-font-size"
            type="range"
            min={14}
            max={32}
            step={1}
            value={typography.fontSizePx}
            onChange={(e) => patch({ fontSizePx: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <label htmlFor="epub-line-height">Line Height ({typography.lineHeight.toFixed(2)})</label>
          <input
            id="epub-line-height"
            type="range"
            min={1.25}
            max={2.2}
            step={0.05}
            value={typography.lineHeight}
            onChange={(e) => patch({ lineHeight: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <label htmlFor="epub-margin">Line Width ({typography.marginCh}ch)</label>
          <input
            id="epub-margin"
            type="range"
            min={45}
            max={95}
            step={2}
            value={typography.marginCh}
            onChange={(e) => patch({ marginCh: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <label htmlFor="epub-para-space">
            Paragraph Gap ({typography.paragraphSpacingEm.toFixed(2)}em)
          </label>
          <input
            id="epub-para-space"
            type="range"
            min={0.4}
            max={1.8}
            step={0.1}
            value={typography.paragraphSpacingEm}
            onChange={(e) => patch({ paragraphSpacingEm: Number(e.target.value) })}
          />
        </div>

        <div className="field-row">
          <span>Layout</span>
          <div className="chip-row">
            {(
              [
                { value: "scroll", label: "Scroll" },
                { value: "paginated-1", label: "Single Page" },
                { value: "paginated-2", label: "2-Page Spread" },
              ] as { value: EpubLayoutMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                className="chip"
                aria-pressed={typography.layout === opt.value}
                onClick={() => patch({ layout: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="field-row">
          <span>Alignment</span>
          <div className="chip-row">
            <button
              type="button"
              className="chip"
              aria-pressed={typography.align === "left"}
              onClick={() => patch({ align: "left" })}
            >
              Left
            </button>
            <button
              type="button"
              className="chip"
              aria-pressed={typography.align === "justify"}
              onClick={() => patch({ align: "justify" })}
            >
              Justify
            </button>
            <button
              type="button"
              className="chip"
              aria-pressed={typography.hyphens}
              onClick={() => patch({ hyphens: !typography.hyphens })}
            >
              Hyphenation
            </button>
          </div>
        </div>

        <div className="field-row">
          <span>Writing</span>
          <div className="chip-row">
            {(
              [
                { value: "horizontal", label: "Horizontal" },
                { value: "vertical", label: "Vertical (CJK)" },
              ] as { value: EpubWritingMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                className="chip"
                aria-pressed={typography.writingMode === opt.value}
                onClick={() => patch({ writingMode: opt.value })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="chip-row">
          <button
            type="button"
            className="chip"
            aria-pressed={typography.overridePublisherStyles}
            onClick={() =>
              patch({ overridePublisherStyles: !typography.overridePublisherStyles })
            }
          >
            Override Publisher Colors
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={typography.dimDarkImages}
            onClick={() => patch({ dimDarkImages: !typography.dimDarkImages })}
          >
            Dim Images (Dark)
          </button>
          <button
            type="button"
            className="chip"
            aria-pressed={typography.showLightFooter}
            onClick={() => patch({ showLightFooter: !typography.showLightFooter })}
          >
            Reading Footer
          </button>
        </div>

        {/* Presets */}
        <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
          <span className="meta-filter-label">Presets</span>
          <div className="chip-row">
            {BUILTIN_EPUB_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="chip"
                onClick={() => onChange({ ...typography, ...preset.settings })}
              >
                {preset.name}
              </button>
            ))}
            {customPresets.map((preset) => (
              <span key={preset.id} className="chip-group" style={{ display: "inline-flex", alignItems: "center", gap: "0.15rem" }}>
                <button
                  type="button"
                  className="chip"
                  onClick={() => onChange({ ...typography, ...preset.settings })}
                >
                  {preset.name}
                </button>
                <button
                  type="button"
                  className="chip"
                  aria-label={`Delete preset ${preset.name}`}
                  title={`Delete preset ${preset.name}`}
                  onClick={() => {
                    setCustomPresets(deleteCustomPreset(preset.id));
                    if (isTauriRuntime()) {
                      void deleteEpubPresetDb(preset.id).catch(() => {});
                    }
                  }}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <div style={{ display: "flex", gap: "0.35rem" }}>
            <input
              type="text"
              className="inline-create-input"
              placeholder="Save preset name…"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
            />
            <button
              type="button"
              className="chip"
              onClick={() => {
                const updated = saveCustomPreset(presetName, typography);
                setCustomPresets(updated);
                if (isTauriRuntime()) {
                  const saved = updated.find(
                    (p) => p.name.toLowerCase() === presetName.trim().toLowerCase(),
                  );
                  if (saved) {
                    void upsertEpubPresetDb(saved.id, saved.name, JSON.stringify(saved.settings)).catch(() => {});
                  }
                }
                setPresetName("");
              }}
            >
              Save
            </button>
            <button
              type="button"
              className="chip"
              onClick={() => onChange({ ...DEFAULT_EPUB_TYPOGRAPHY })}
            >
              Reset
            </button>
          </div>
        </div>

        {/* Optional Custom CSS override */}
        <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
          <label htmlFor="epub-custom-css" className="meta-filter-label">
            Custom CSS (Scoped)
          </label>
          <textarea
            id="epub-custom-css"
            rows={2}
            className="inline-create-input"
            style={{ width: "100%", fontFamily: "var(--font-mono)", fontSize: "0.75rem" }}
            placeholder="p { text-indent: 1.5em; }"
            value={typography.customCss}
            onChange={(e) => patch({ customCss: e.target.value })}
          />
        </div>
      </div>
    </aside>
  );
}

interface EpubAnnotationsDrawerProps {
  bookTitle: string;
  comicId: number;
  highlights: EpubHighlight[];
  onJump: (chapterIndex: number) => void;
  onEditNote?: (id: string, note: string) => void;
  onDelete: (id: string) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

export function EpubAnnotationsDrawer({
  bookTitle,
  comicId,
  highlights,
  onJump,
  onEditNote,
  onDelete,
  onNotify,
  onClose,
}: EpubAnnotationsDrawerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingNote, setEditingNote] = useState("");
  const handleExport = async (fmt: "txt" | "md" | "json") => {
    const content = exportHighlights(bookTitle, comicId, highlights, fmt);
    const defaultName = `${bookTitle.replace(/[^a-z0-9-_]+/gi, "_")}_notes.${fmt}`;
    if (isTauriRuntime()) {
      try {
        const dest = await pickSaveTextPath(defaultName, fmt, `${fmt.toUpperCase()} File`);
        if (!dest) return;
        await saveTextFile(dest, content);
        onNotify(`Exported ${highlights.length} annotations to ${dest}`);
        return;
      } catch (err) {
        onNotify(String(err));
        return;
      }
    }
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = defaultName;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`Exported ${highlights.length} annotations as .${fmt}`);
  };

  return (
    <aside
      className="search-drawer epub-drawer"
      aria-label="Highlights & Notes"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="epub-drawer-head">
        <strong>Highlights &amp; Notes ({highlights.length})</strong>
        <button type="button" className="chip" onClick={onClose}>
          Close
        </button>
      </div>

      {highlights.length > 0 && (
        <div className="chip-row">
          <button type="button" className="chip" onClick={() => handleExport("md")}>
            Export MD
          </button>
          <button type="button" className="chip" onClick={() => handleExport("txt")}>
            Export TXT
          </button>
          <button type="button" className="chip" onClick={() => handleExport("json")}>
            Export JSON
          </button>
        </div>
      )}

      <div className="search-results-list" style={{ maxHeight: "55vh" }}>
        {highlights.length === 0 ? (
          <p className="comic-submeta">
            Select any passage while reading to highlight or add a note.
          </p>
        ) : (
          highlights.map((h) => (
            <div key={h.id} className="search-hit-btn" style={{ gap: "0.3rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <button
                  type="button"
                  className="chip"
                  onClick={() => {
                    onJump(h.chapterIndex);
                    onClose();
                  }}
                >
                  <span className={`epub-hl-dot epub-hl-${h.color}`} aria-hidden="true" />{" "}
                  {h.chapterTitle || `Ch. ${h.chapterIndex + 1}`}
                </button>
                <div style={{ display: "flex", gap: "0.25rem" }}>
                  {onEditNote && (
                    <button
                      type="button"
                      className="chip"
                      aria-label="Edit highlight note"
                      onClick={() => {
                        setEditingId(h.id);
                        setEditingNote(h.note);
                      }}
                    >
                      Edit
                    </button>
                  )}
                  <button
                    type="button"
                    className="chip"
                    aria-label="Delete highlight"
                    onClick={() => onDelete(h.id)}
                  >
                    ×
                  </button>
                </div>
              </div>
              <span className="search-hit-snippet">“{h.text}”</span>
              {editingId === h.id && onEditNote ? (
                <div style={{ display: "flex", gap: "0.35rem", marginTop: "0.25rem" }}>
                  <input
                    type="text"
                    className="inline-create-input"
                    style={{ flex: 1 }}
                    aria-label="Highlight note"
                    value={editingNote}
                    onChange={(e) => setEditingNote(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        onEditNote(h.id, editingNote.trim());
                        setEditingId(null);
                      } else if (e.key === "Escape") {
                        setEditingId(null);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="chip"
                    onClick={() => {
                      onEditNote(h.id, editingNote.trim());
                      setEditingId(null);
                    }}
                  >
                    Save
                  </button>
                </div>
              ) : (
                h.note && (
                  <span style={{ fontSize: "0.78rem", color: "var(--text-primary)" }}>
                    Note: {h.note}
                  </span>
                )
              )}
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
