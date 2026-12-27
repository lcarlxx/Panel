import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriRuntime } from "../lib/tauri";
import { translate } from "../i18n";

interface TitleBarProps {
  lang: string;
  showFullscreen?: boolean;
}

export function TitleBar({ lang, showFullscreen = false }: TitleBarProps) {
  const [isMaximized, setIsMaximized] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onCustomFs = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      if (typeof detail === "boolean") setIsFullscreen(detail);
    };
    window.addEventListener("panel:fullscreen-change", onCustomFs);

    if (!isTauriRuntime()) {
      return () => window.removeEventListener("panel:fullscreen-change", onCustomFs);
    }

    let active = true;
    const win = getCurrentWindow();
    const sync = () => {
      win
        .isMaximized()
        .then((m) => {
          if (active) setIsMaximized(m);
        })
        .catch(() => {});
      win
        .isFullscreen()
        .then((fs) => {
          if (active) setIsFullscreen(fs);
        })
        .catch(() => {});
    };
    sync();
    let unlisten: (() => void) | null = null;
    win
      .onResized(() => sync())
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      window.removeEventListener("panel:fullscreen-change", onCustomFs);
      unlisten?.();
    };
  }, []);

  if (isFullscreen) {
    return null;
  }

  const handleToggleFullscreen = () => {
    const prev = isFullscreen;
    const next = !prev;
    setIsFullscreen(next);
    window.dispatchEvent(new CustomEvent("panel:fullscreen-change", { detail: next }));
    if (isTauriRuntime()) {
      void getCurrentWindow()
        .setFullscreen(next)
        .catch(() => {
          setIsFullscreen(prev);
          window.dispatchEvent(new CustomEvent("panel:fullscreen-change", { detail: prev }));
        });
    }
  };

  const handleMinimize = () => {
    if (!isTauriRuntime()) return;
    void getCurrentWindow().minimize().catch(() => {});
  };

  const handleToggleMaximize = () => {
    if (!isTauriRuntime()) return;
    void getCurrentWindow().toggleMaximize().catch(() => {});
  };

  const handleClose = () => {
    if (!isTauriRuntime()) return;
    void getCurrentWindow().close().catch(() => {});
  };

  return (
    <div className="app-titlebar" role="banner">
      <div className="titlebar-brand" data-tauri-drag-region>
        <img className="titlebar-logo" src="/logo.png" alt="" aria-hidden="true" />
        <h1 className="titlebar-brand-title">{translate(lang, "appName")}</h1>
      </div>

      <div
        className="titlebar-drag"
        data-tauri-drag-region
        onDoubleClick={handleToggleMaximize}
      />

      <div className="titlebar-actions">
        {showFullscreen && (
          <button
            type="button"
            className="titlebar-btn titlebar-fullscreen-btn"
            onClick={handleToggleFullscreen}
            aria-label={translate(lang, "fullscreen")}
            title={translate(lang, "fullscreen")}
          >
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
              <path
                d="M2.2 9.8L9.8 2.2M6 2.2h3.8V6M6 9.8H2.2V6"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        <div className="titlebar-window-controls">
          <button
            type="button"
            className="titlebar-btn"
            onClick={handleMinimize}
            aria-label={translate(lang, "windowMinimize")}
            title={translate(lang, "windowMinimize")}
          >
            <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2 6h8" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          </button>
          <button
            type="button"
            className="titlebar-btn"
            onClick={handleToggleMaximize}
            aria-label={isMaximized ? translate(lang, "windowRestore") : translate(lang, "windowMaximize")}
            title={isMaximized ? translate(lang, "windowRestore") : translate(lang, "windowMaximize")}
          >
            {isMaximized ? (
              <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                <rect x="2" y="4" width="6" height="6" stroke="currentColor" strokeWidth="1.2" />
                <path d="M4 4V2.5h5.5V8H8" stroke="currentColor" strokeWidth="1.2" />
              </svg>
            ) : (
              <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                <rect x="2" y="2" width="8" height="8" stroke="currentColor" strokeWidth="1.2" />
              </svg>
            )}
          </button>
          <button
            type="button"
            className="titlebar-btn titlebar-close-btn"
            onClick={handleClose}
            aria-label={translate(lang, "windowClose")}
            title={translate(lang, "windowClose")}
          >
            <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2.2 2.2l7.6 7.6M9.8 2.2L2.2 9.8" stroke="currentColor" strokeWidth="1.2" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
