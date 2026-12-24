import { useEffect, useState } from "react";
import type { ReaderLayout } from "../../types/panel";
import { translate } from "../../i18n";

interface ThumbArcMenuProps {
  lang: string;
  hudVisible: boolean;
  layout: ReaderLayout;
  isBookmarked: boolean;
  isFullscreen: boolean;
  onCycleLayout: () => void;
  onToggleBookmark: () => void;
  onToggleFullscreen: () => void;
  onExit: () => void;
}

/**
 * Corner quarter-arc radial menu designed for one-handed thumb operation on touchscreens.
 * Every target is >= 48px and keyboard-accessible.
 */
export function ThumbArcMenu({
  lang,
  hudVisible,
  layout,
  isBookmarked,
  isFullscreen,
  onCycleLayout,
  onToggleBookmark,
  onToggleFullscreen,
  onExit,
}: ThumbArcMenuProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  const actions = [
    { label: layout.toUpperCase(), onClick: onCycleLayout, angle: 105, radius: 132 },
    { label: isBookmarked ? "★ BM" : "☆ BM", onClick: onToggleBookmark, angle: 160, radius: 132 },
    { label: isFullscreen ? "EXIT FS" : "FULL", onClick: onToggleFullscreen, angle: 105, radius: 74 },
    { label: "LIB", onClick: onExit, angle: 160, radius: 74 },
  ];

  return (
    <div
      className={`thumb-arc-anchor${hudVisible ? " hud-visible" : ""}`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {open && (
        <div className="thumb-arc-ring" role="menu" aria-label={translate(lang, "thumbMenuOpen")}>
          {actions.map((item) => {
            const rad = (item.angle * Math.PI) / 180;
            const x = Math.round(Math.cos(rad) * item.radius);
            const y = Math.round(-Math.sin(rad) * item.radius);
            return (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                className="thumb-arc-item"
                style={{ transform: `translate(${x}px, ${y}px)` }}
                onClick={() => {
                  item.onClick();
                  setOpen(false);
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      )}

      <button
        type="button"
        className="thumb-arc-fab"
        aria-expanded={open}
        aria-label={translate(lang, "thumbMenuOpen")}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? "×" : "☰"}
      </button>
    </div>
  );
}
