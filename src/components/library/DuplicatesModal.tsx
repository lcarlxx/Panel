import { useEffect, useRef } from "react";
import type { DuplicateGroup } from "../../types/panel";
import { translate } from "../../i18n";
import { useFocusTrap } from "../../lib/useFocusTrap";

interface DuplicatesModalProps {
  groups: DuplicateGroup[];
  lang: string;
  onRemoveEntry: (comicId: number) => void;
  onClose: () => void;
}

export function DuplicatesModal({
  groups,
  lang,
  onRemoveEntry,
  onClose,
}: DuplicatesModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);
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

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="duplicates-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel" ref={panelRef}>
        <div className="modal-header">
          <h2 id="duplicates-modal-title">{translate(lang, "duplicatesTitle")}</h2>
          <button type="button" className="btn" onClick={onClose}>
            {translate(lang, "close")}
          </button>
        </div>

        <div className="modal-body">
          <p style={{ margin: 0, color: "var(--text-secondary)", lineHeight: 1.45 }}>
            {translate(lang, "duplicatesIntro")}
          </p>

          {groups.length === 0 ? (
            <p style={{ margin: 0, fontFamily: "var(--font-mono)" }}>
              {translate(lang, "duplicatesNone")}
            </p>
          ) : (
            groups.map((group) => (
              <div key={group.contentHash} className="modal-section">
                <h3>SHA-256 · {group.contentHash.slice(0, 12)}</h3>
                {group.comics.map((comic) => (
                  <div key={comic.id} className="field-row">
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700 }}>{comic.title}</div>
                      <div
                        style={{
                          fontFamily: "var(--font-mono)",
                          fontSize: "0.76rem",
                          color: "var(--text-secondary)",
                          wordBreak: "break-all",
                        }}
                      >
                        {comic.path}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => onRemoveEntry(comic.id)}
                    >
                      {translate(lang, "removeFromLibrary")}
                    </button>
                  </div>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
