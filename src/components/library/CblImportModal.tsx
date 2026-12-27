import { useEffect, useMemo, useRef, useState } from "react";
import type { CblImportPreviewDto, ComicRecord } from "../../types/panel";
import { translate } from "../../i18n";
import { useFocusTrap } from "../../lib/useFocusTrap";

interface CblImportModalProps {
  preview: CblImportPreviewDto;
  allComics: ComicRecord[];
  lang: string;
  onConfirm: (arcName: string, orderedComicIds: number[]) => void;
  onClose: () => void;
}

export function buildOrderedCblComicIds(
  preview: CblImportPreviewDto,
  selections: Record<number, number | null>,
): number[] {
  const seen = new Set<number>();
  const ordered: number[] = [];
  for (const item of preview.items) {
    const chosen =
      item.orderIndex in selections ? selections[item.orderIndex] : item.matchedComicId;
    if (typeof chosen === "number" && chosen > 0 && !seen.has(chosen)) {
      seen.add(chosen);
      ordered.push(chosen);
    }
  }
  return ordered;
}

export function CblImportModal({
  preview,
  allComics,
  lang,
  onConfirm,
  onClose,
}: CblImportModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);

  const [arcName, setArcName] = useState(preview.name);
  const [expandedRow, setExpandedRow] = useState<number | null>(null);
  const [selections, setSelections] = useState<Record<number, number | null>>(() => {
    const init: Record<number, number | null> = {};
    for (const item of preview.items) {
      init[item.orderIndex] = item.status === "matched" ? item.matchedComicId : null;
    }
    return init;
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const orderedIds = useMemo(
    () => buildOrderedCblComicIds(preview, selections),
    [preview, selections],
  );

  const sortedAllComics = useMemo(
    () => [...allComics].sort((a, b) => a.title.localeCompare(b.title)),
    [allComics],
  );

  const statusLabel = (status: "matched" | "uncertain" | "missing") => {
    if (status === "matched") return translate(lang, "cblStatusMatched");
    if (status === "uncertain") return translate(lang, "cblStatusUncertain");
    return translate(lang, "cblStatusMissing");
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbl-import-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel" ref={panelRef} style={{ maxWidth: "760px", width: "92vw" }}>
        <div className="modal-header">
          <h2 id="cbl-import-title">{translate(lang, "cblImportTitle")}</h2>
          <button type="button" className="btn" onClick={onClose}>
            {translate(lang, "close")}
          </button>
        </div>

        <div className="modal-body" style={{ gap: "0.85rem" }}>
          <div className="field-row" style={{ gap: "0.75rem", flexWrap: "wrap" }}>
            <label htmlFor="cbl-arc-name" style={{ fontWeight: 700 }}>
              {translate(lang, "cblArcNameLabel")}
            </label>
            <input
              id="cbl-arc-name"
              type="text"
              className="inline-create-input"
              style={{ flex: 1, minWidth: "220px" }}
              value={arcName}
              onChange={(e) => setArcName(e.target.value)}
            />
          </div>

          <p className="comic-submeta" style={{ margin: 0 }}>
            {translate(lang, "cblSummary", {
              matched: preview.matchedCount,
              uncertain: preview.uncertainCount,
              missing: preview.missingCount,
            })}
          </p>

          <div
            style={{
              maxHeight: "52vh",
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: "0.5rem",
              paddingRight: "0.25rem",
            }}
          >
            {preview.items.map((item) => {
              const selectedValue = selections[item.orderIndex] ?? "";
              const candidateIds = new Set(item.candidates.map((c) => c.id));
              const extraChoices = sortedAllComics.filter((c) => !candidateIds.has(c.id));
              const metaParts = [
                item.number ? `#${item.number}` : null,
                item.volume ? `Vol. ${item.volume}` : null,
                item.year ? `(${item.year})` : null,
              ].filter(Boolean);

              return (
                <div
                  key={item.orderIndex}
                  className="field-row"
                  style={{
                    gap: "0.6rem",
                    flexWrap: "wrap",
                    alignItems: "center",
                    padding: "0.45rem 0.6rem",
                    border: "1px solid var(--border)",
                  }}
                >
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: "0.78rem",
                      minWidth: "2rem",
                      color: "var(--text-secondary)",
                    }}
                  >
                    {item.orderIndex + 1}.
                  </span>

                  <div style={{ flex: 1, minWidth: "180px" }}>
                    <div style={{ fontWeight: 700 }}>
                      {item.series} {metaParts.join(" ")}
                    </div>
                    <div
                      className="comic-submeta"
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: "0.74rem",
                        color:
                          item.status === "matched"
                            ? "var(--accent-ok, #3fb950)"
                            : item.status === "uncertain"
                              ? "var(--accent-warn, #d29922)"
                              : "var(--accent-danger, #f85149)",
                      }}
                    >
                      {statusLabel(item.status)}
                    </div>
                  </div>

                  <select
                    className="select-input"
                    style={{ minWidth: "220px", maxWidth: "300px" }}
                    aria-label={`${item.series} ${item.number ?? ""}`.trim()}
                    value={selectedValue}
                    onFocus={() => setExpandedRow(item.orderIndex)}
                    onMouseDown={() => setExpandedRow(item.orderIndex)}
                    onChange={(e) => {
                      const val = e.target.value ? Number(e.target.value) : null;
                      setSelections((prev) => ({ ...prev, [item.orderIndex]: val }));
                    }}
                  >
                    <option value="">{translate(lang, "cblSkipRow")}</option>
                    {item.candidates.map((cand) => (
                      <option key={cand.id} value={cand.id}>
                        {cand.title}
                        {cand.year ? ` (${cand.year})` : ""}
                      </option>
                    ))}
                    {expandedRow === item.orderIndex && extraChoices.length > 0 && (
                      <optgroup label="Library">
                        {extraChoices.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title}
                            {c.year ? ` (${c.year})` : ""}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {expandedRow !== item.orderIndex &&
                      typeof selectedValue === "number" &&
                      !candidateIds.has(selectedValue) && (() => {
                        const chosen = sortedAllComics.find((c) => c.id === selectedValue);
                        return chosen ? (
                          <option value={chosen.id}>
                            {chosen.title}
                            {chosen.year ? ` (${chosen.year})` : ""}
                          </option>
                        ) : null;
                      })()}
                  </select>
                </div>
              );
            })}
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-accent"
              disabled={orderedIds.length === 0 || !arcName.trim()}
              onClick={() => onConfirm(arcName.trim(), orderedIds)}
            >
              {translate(lang, "cblConfirmImport", { count: orderedIds.length })}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
