import { useRef } from "react";
import { translate } from "../../i18n";
import { useFocusTrap } from "../../lib/useFocusTrap";

interface ShortcutsModalProps {
  lang: string;
  isTextDoc?: boolean;
  customKeymap?: Record<string, string>;
  onClose: () => void;
}

export function ShortcutsModal({
  lang,
  isTextDoc = false,
  customKeymap,
  onClose,
}: ShortcutsModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);
  const k = (action: string, fallback: string) =>
    customKeymap?.[action]?.trim() || fallback;
  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel" ref={panelRef}>
        <div className="modal-header">
          <h2 id="shortcuts-modal-title">{translate(lang, "shortcutsTitle")}</h2>
          <button type="button" className="btn" onClick={onClose}>
            {translate(lang, "close")}
          </button>
        </div>
        <div className="modal-body">
          <div className="modal-section">
            <h3>Keyboard</h3>
            <div className="shortcut-grid">
              <span className="kbd-tag">{k("nextPage", "→")} / PageDown / Space</span>
              <span>{translate(lang, "shortcutNext")}</span>

              <span className="kbd-tag">{k("prevPage", "←")} / PageUp / Shift+Space</span>
              <span>{translate(lang, "shortcutPrev")}</span>

              <span className="kbd-tag">Home / End</span>
              <span>{translate(lang, "prevPage")} / {translate(lang, "nextPage")}</span>

              {isTextDoc && (
                <>
                  <span className="kbd-tag">T</span>
                  <span>{translate(lang, "shortcutEpubTheme")}</span>
                  <span className="kbd-tag">L</span>
                  <span>{translate(lang, "shortcutEpubLayout")}</span>
                  <span className="kbd-tag">O</span>
                  <span>Table of Contents</span>
                </>
              )}

              <span className="kbd-tag">Ctrl+K</span>
              <span>Search library</span>

              <span className="kbd-tag">Mouse Back / Fwd</span>
              <span>Previous / next page</span>

              <span className="kbd-tag">Ctrl+Wheel / Shift+Wheel</span>
              <span>Zoom / horizontal scroll</span>

              <span className="kbd-tag">+ / - / 0</span>
              <span>{translate(lang, "shortcutZoom")}</span>

              <span className="kbd-tag">{k("fullscreen", "F")}</span>
              <span>{translate(lang, "shortcutFullscreen")}</span>

              <span className="kbd-tag">{k("bookmark", "B")}</span>
              <span>{translate(lang, "shortcutBookmark")}</span>

              <span className="kbd-tag">{k("toggleHud", "H")}</span>
              <span>{translate(lang, "shortcutHud")}</span>

              <span className="kbd-tag">Ctrl+F / /</span>
              <span>{translate(lang, "searchInComic")}</span>

              <span className="kbd-tag">?</span>
              <span>{translate(lang, "shortcutShortcuts")}</span>

              <span className="kbd-tag">Esc</span>
              <span>{translate(lang, "shortcutExit")}</span>
            </div>
          </div>

          <div className="modal-section">
            <h3>{translate(lang, "touchGesturesTitle")}</h3>
            <ul style={{ margin: 0, paddingLeft: "1.2rem", lineHeight: 1.7 }}>
              <li>{translate(lang, "gestureSwipe")}</li>
              <li>{translate(lang, "gestureEdgeTap")}</li>
              <li>{translate(lang, "gestureCenterTap")}</li>
              <li>{translate(lang, "gesturePinch")}</li>
              <li>{translate(lang, "gestureDoubleTap")}</li>
              <li>{translate(lang, "gestureDrag")}</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
