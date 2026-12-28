import { useEffect, useRef, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import type {
  AppSettings,
  EpubTheme,
  FolderRecord,
  PaperStockMode,
  ReaderLayout,
  ReadingStatsRecord,
  TapZoneMode,
  ThemeName,
} from "../../types/panel";
import { AVAILABLE_LANGUAGES, translate } from "../../i18n";
import {
  exportLibraryBackup,
  fetchOnlineMetadata,
  getReadingStats,
  getRecentLogs,
  importLibraryBackup,
  isTauriRuntime,
  listComics,
  openExternalUrl,
  pickSaveTextPath,
  saveSettings,
  saveTextFile,
} from "../../lib/tauri";
import { useFocusTrap } from "../../lib/useFocusTrap";

interface SettingsModalProps {
  settings: AppSettings;
  folders: FolderRecord[];
  onChangeSettings: (next: AppSettings) => void;
  onAddFolder: () => void;
  onRemoveFolder: (folderId: number) => void;
  onLibraryMutated?: () => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  folders,
  onChangeSettings,
  onAddFolder,
  onRemoveFolder,
  onLibraryMutated,
  onNotify,
  onClose,
}: SettingsModalProps) {
  const lang = settings.language;
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [stats, setStats] = useState<ReadingStatsRecord | null>(null);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [refreshingSynopses, setRefreshingSynopses] = useState(false);
  const [synopsesStatus, setSynopsesStatus] = useState<string | null>(null);
  const cancelSynopsesRef = useRef(false);
  const mountedRef = useRef(true);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const panelRef = useRef<HTMLDivElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  useFocusTrap(panelRef, true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelSynopsesRef.current = true;
    };
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    getReadingStats()
      .then(setStats)
      .catch(() => {});
  }, []);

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

  const patch = (partial: Partial<AppSettings>) => {
    onChangeSettings({ ...settings, ...partial });
  };

  const handleCheckUpdates = async () => {
    if (!isTauriRuntime()) {
      setUpdateStatus(translate(lang, "updateCheckUnavailable"));
      return;
    }
    setCheckingUpdate(true);
    setUpdateStatus(null);
    setAvailableUpdate(null);
    try {
      const update = await check();
      if (update) {
        setAvailableUpdate(update);
        setUpdateStatus(
          translate(lang, "updateAvailable", { version: update.version }),
        );
      } else {
        setUpdateStatus(translate(lang, "upToDate"));
      }
    } catch {
      setUpdateStatus(translate(lang, "updateCheckUnavailable"));
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallApprovedUpdate = async () => {
    if (!availableUpdate) return;
    setInstallingUpdate(true);
    try {
      await availableUpdate.downloadAndInstall();
      setUpdateStatus("Update installed. Restart Panel to apply.");
    } catch (err) {
      setUpdateStatus(`Update failed: ${String(err)}`);
    } finally {
      setInstallingUpdate(false);
    }
  };

  const handleRefreshSynopses = async (missingOnly: boolean) => {
    if (refreshingSynopses) return;
    if (!isTauriRuntime()) {
      setSynopsesStatus("Refreshing library synopses requires the Panel desktop app.");
      return;
    }
    const apiKey = settings.comicvineApiKey?.trim() ?? "";
    if (!apiKey) {
      setSynopsesStatus("Add a ComicVine API key first to refresh library synopses.");
      return;
    }

    cancelSynopsesRef.current = false;
    setRefreshingSynopses(true);
    setSynopsesStatus("Loading library…");

    let updated = 0;
    let incomplete = 0;
    let failed = 0;
    let skippedMissing = 0;
    let skippedExisting = 0;
    let skippedNonComic = 0;
    let total = 0;
    let stoppedReason: string | null = null;
    let cancelled = false;

    const needsMetadataRefresh = (c: { summary?: string | null; writer?: string | null }) => {
      const summary = c.summary?.trim() ?? "";
      const writer = c.writer?.trim() ?? "";
      if (!summary || summary.length < 20) return true;
      if (!writer) return true;
      if (/\btranslation of\b/i.test(summary)) return true;
      return false;
    };

    try {
      await saveSettings(settingsRef.current);
      const allComics = await listComics({ filterStatus: "all", sortDir: "asc" });
      const targets = allComics.filter((c) => {
        if (c.isMissing) {
          skippedMissing += 1;
          return false;
        }
        if (c.format === "txt" || c.format === "epub") {
          skippedNonComic += 1;
          return false;
        }
        if (missingOnly && !needsMetadataRefresh(c)) {
          skippedExisting += 1;
          return false;
        }
        return true;
      });
      total = targets.length;

      if (total === 0) {
        if (mountedRef.current) {
          setSynopsesStatus(
            missingOnly && skippedExisting > 0
              ? `All ${skippedExisting} comic(s) already have synopses and writers.`
              : "No comics in library to refresh.",
          );
        }
        return;
      }

      for (let i = 0; i < targets.length; i += 1) {
        if (cancelSynopsesRef.current) {
          cancelled = true;
          break;
        }
        const comic = targets[i];
        if (mountedRef.current) {
          setSynopsesStatus(`Refreshing ${i + 1} / ${total}: ${comic.title}…`);
        }
        const reqStarted = Date.now();
        try {
          const result = await fetchOnlineMetadata(comic.id);
          updated += 1;
          if (!result?.summary?.trim() || !result?.writer?.trim()) {
            incomplete += 1;
          }
          if (updated % 10 === 0) {
            onLibraryMutated?.();
          }
        } catch (err) {
          failed += 1;
          const message = String(err);
          if (/rate limit|HTTP 429|rejected the API key|HTTP 401|HTTP 403/i.test(message)) {
            stoppedReason = message;
            break;
          }
        }
        if (i < targets.length - 1 && !cancelSynopsesRef.current) {
          // Adaptive pacing: keep at least ~1.05s between comics (each lookup may hit up to
          // 3 ComicVine endpoints) so bulk refreshes avoid silent HTTP 429 throttling.
          const remainingMs = Math.max(0, 1050 - (Date.now() - reqStarted));
          let waited = 0;
          while (waited < remainingMs) {
            if (cancelSynopsesRef.current) {
              cancelled = true;
              break;
            }
            const slice = Math.min(100, remainingMs - waited);
            await new Promise((resolve) => window.setTimeout(resolve, slice));
            waited += slice;
          }
          if (cancelled) break;
        }
      }

      if (updated > 0) {
        onLibraryMutated?.();
      }

      const parts = [`Refreshed ${updated} of ${total} item(s)`];
      if (incomplete > 0) parts.push(`${incomplete} still missing synopsis/writer`);
      if (failed > 0) parts.push(`${failed} failed`);
      if (skippedExisting > 0) parts.push(`${skippedExisting} already complete`);
      if (skippedNonComic > 0) parts.push(`${skippedNonComic} EPUB/TXT skipped`);
      if (skippedMissing > 0) parts.push(`${skippedMissing} missing skipped`);
      const summary = `${parts.join(" · ")}.`;

      if (!mountedRef.current) return;
      if (stoppedReason) {
        const msg = `Stopped early: ${stoppedReason} (${summary})`;
        setSynopsesStatus(msg);
        onNotify(msg);
      } else if (cancelled) {
        setSynopsesStatus(`Cancelled. ${summary}`);
      } else {
        setSynopsesStatus(summary);
        onNotify(summary);
      }
    } catch (err) {
      if (mountedRef.current) setSynopsesStatus(String(err));
    } finally {
      if (mountedRef.current) setRefreshingSynopses(false);
    }
  };

  const handleCopyLogs = async () => {
    try {
      const logs = isTauriRuntime()
        ? await getRecentLogs()
        : "Panel preview mode — no desktop log file attached.";
      await navigator.clipboard.writeText(logs);
      onNotify(translate(lang, "logsCopied"));
    } catch (err) {
      onNotify(`Could not copy logs: ${String(err)}`);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-panel" ref={panelRef}>
        <div className="modal-header">
          <h2 id="settings-modal-title">{translate(lang, "settingsTitle")}</h2>
          <button type="button" className="btn" onClick={onClose}>
            {translate(lang, "close")}
          </button>
        </div>

        <div className="modal-body">
          {/* Appearance & Accessibility */}
          <section className="modal-section">
            <h3>{translate(lang, "sectionAppearance")}</h3>

            <div className="field-row">
              <label htmlFor="setting-theme">{translate(lang, "themeLabel")}</label>
              <select
                id="setting-theme"
                className="select-input"
                value={settings.theme}
                onChange={(e) => patch({ theme: e.target.value as ThemeName })}
              >
                <option value="comic">{translate(lang, "themeComic")}</option>
                <option value="high-contrast">
                  {translate(lang, "themeHighContrast")}
                </option>
                <option value="light">{translate(lang, "themeLight")}</option>
              </select>
            </div>

            <div className="field-row">
              <label htmlFor="setting-text-scale">
                {translate(lang, "textSizeLabel")}
              </label>
              <select
                id="setting-text-scale"
                className="select-input"
                value={String(settings.textScale)}
                onChange={(e) => patch({ textScale: Number(e.target.value) })}
              >
                <option value="1">{translate(lang, "textSizeNormal")}</option>
                <option value="1.2">{translate(lang, "textSizeLarge")}</option>
                <option value="1.35">
                  {translate(lang, "textSizeExtraLarge")}
                </option>
              </select>
            </div>

            <div className="field-row">
              <label htmlFor="setting-language">
                {translate(lang, "languageLabel")}
              </label>
              <select
                id="setting-language"
                className="select-input"
                value={settings.language}
                onChange={(e) => patch({ language: e.target.value })}
              >
                {AVAILABLE_LANGUAGES.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field-row">
              <label htmlFor="setting-spot-color">
                {translate(lang, "spotColorSamplingLabel")}
              </label>
              <input
                id="setting-spot-color"
                type="checkbox"
                checked={settings.spotColorSampling}
                onChange={(e) => patch({ spotColorSampling: e.target.checked })}
                style={{ width: "22px", height: "22px", accentColor: "var(--accent)" }}
              />
            </div>

            <div className="field-row">
              <label htmlFor="setting-getcomics-button">
                {translate(lang, "showGetComicsButtonLabel")}
              </label>
              <input
                id="setting-getcomics-button"
                type="checkbox"
                checked={settings.showGetComicsButton ?? false}
                onChange={(e) => patch({ showGetComicsButton: e.target.checked })}
                style={{ width: "22px", height: "22px", accentColor: "var(--accent)" }}
              />
            </div>

            <div className="field-row">
              <label htmlFor="setting-reading-arcs">
                {translate(lang, "showReadingArcsLabel")}
              </label>
              <input
                id="setting-reading-arcs"
                type="checkbox"
                checked={settings.showReadingArcs ?? false}
                onChange={(e) => patch({ showReadingArcs: e.target.checked })}
                style={{ width: "22px", height: "22px", accentColor: "var(--accent)" }}
              />
            </div>

            <div className="field-row">
              <label htmlFor="setting-collections-bar">
                {translate(lang, "showCollectionsBarLabel")}
              </label>
              <input
                id="setting-collections-bar"
                type="checkbox"
                checked={settings.showCollectionsBar ?? true}
                onChange={(e) => patch({ showCollectionsBar: e.target.checked })}
                style={{ width: "22px", height: "22px", accentColor: "var(--accent)" }}
              />
            </div>
          </section>

          {/* Reader Defaults */}
          <section className="modal-section">
            <h3>{translate(lang, "sectionReaderDefaults")}</h3>

            <div className="field-row">
              <label htmlFor="setting-layout">
                {translate(lang, "defaultLayoutLabel")}
              </label>
              <select
                id="setting-layout"
                className="select-input"
                value={settings.defaultLayout}
                onChange={(e) =>
                  patch({ defaultLayout: e.target.value as ReaderLayout })
                }
              >
                <option value="single">{translate(lang, "layoutSingle")}</option>
                <option value="double">{translate(lang, "layoutDouble")}</option>
                <option value="webtoon">
                  {translate(lang, "layoutWebtoon")}
                </option>
              </select>
            </div>

            <div className="field-row">
              <label htmlFor="setting-paper-stock">
                {translate(lang, "paperStockLabel")}
              </label>
              <select
                id="setting-paper-stock"
                className="select-input"
                value={settings.defaultPaperStock}
                onChange={(e) =>
                  patch({ defaultPaperStock: e.target.value as PaperStockMode })
                }
              >
                <option value="raw">{translate(lang, "paperRaw")}</option>
                <option value="newsprint">{translate(lang, "paperNewsprint")}</option>
                <option value="glossy">{translate(lang, "paperGlossy")}</option>
              </select>
            </div>

            <div className="field-row">
              <label htmlFor="setting-epub-theme">Default EPUB Theme</label>
              <select
                id="setting-epub-theme"
                className="select-input"
                value={settings.epubTheme ?? "dark"}
                onChange={(e) =>
                  patch({ epubTheme: e.target.value as EpubTheme })
                }
              >
                <option value="dark">{translate(lang, "epubThemeDark")}</option>
                <option value="light">{translate(lang, "epubThemeLight")}</option>
                <option value="sepia">{translate(lang, "epubThemeSepia")}</option>
              </select>
            </div>

            <div className="field-row">
              <label htmlFor="setting-format-badge">Show file format badge on covers</label>
              <input
                id="setting-format-badge"
                type="checkbox"
                checked={settings.showFormatBadge ?? true}
                onChange={(e) => patch({ showFormatBadge: e.target.checked })}
                style={{ width: "18px", height: "18px", accentColor: "var(--accent)" }}
              />
            </div>

            <div className="field-row">
              <label htmlFor="setting-touch-sens">
                {translate(lang, "touchSensitivityLabel")} (
                {settings.touchSensitivity.toFixed(1)}×)
              </label>
              <input
                id="setting-touch-sens"
                type="range"
                min={0.5}
                max={1.8}
                step={0.1}
                value={settings.touchSensitivity}
                onChange={(e) =>
                  patch({ touchSensitivity: Number(e.target.value) })
                }
                style={{ width: "180px", accentColor: "var(--accent)" }}
              />
            </div>

            <div className="field-row">
              <label htmlFor="setting-tap-zone">{translate(lang, "tapZoneLabel")}</label>
              <select
                id="setting-tap-zone"
                className="select-input"
                value={settings.tapZoneMode ?? "standard"}
                onChange={(e) => patch({ tapZoneMode: e.target.value as TapZoneMode })}
              >
                <option value="standard">{translate(lang, "tapZoneStandard")}</option>
                <option value="left-handed">{translate(lang, "tapZoneLeftHanded")}</option>
                <option value="right-handed">{translate(lang, "tapZoneRightHanded")}</option>
                <option value="wide">{translate(lang, "tapZoneWide")}</option>
              </select>
            </div>

            <div className="field-row">
              <label htmlFor="setting-read-comicinfo">{translate(lang, "readComicInfoLabel")}</label>
              <input
                id="setting-read-comicinfo"
                type="checkbox"
                checked={settings.readComicInfoXml ?? false}
                onChange={(e) => patch({ readComicInfoXml: e.target.checked })}
                style={{ width: "18px", height: "18px", accentColor: "var(--accent)" }}
              />
            </div>
          </section>

          {/* Customizable Keyboard Shortcuts */}
          <section className="modal-section">
            <div className="field-row">
              <h3>{translate(lang, "customShortcutsTitle")}</h3>
              <button
                type="button"
                className="chip"
                onClick={() => patch({ customKeymap: {} })}
              >
                {translate(lang, "resetShortcuts")}
              </button>
            </div>
            {(
              [
                { id: "nextPage", label: translate(lang, "shortcutNext"), def: "ArrowRight" },
                { id: "prevPage", label: translate(lang, "shortcutPrev"), def: "ArrowLeft" },
                { id: "bookmark", label: translate(lang, "shortcutBookmark"), def: "b" },
                { id: "fullscreen", label: translate(lang, "shortcutFullscreen"), def: "f" },
                { id: "toggleHud", label: translate(lang, "shortcutHud"), def: "h" },
              ] as const
            ).map((item) => (
              <div key={item.id} className="field-row">
                <label htmlFor={`keymap-${item.id}`}>{item.label}</label>
                <input
                  id={`keymap-${item.id}`}
                  type="text"
                  className="search-input"
                  style={{ width: "120px", fontFamily: "var(--font-mono)", textAlign: "center" }}
                  value={settings.customKeymap?.[item.id] ?? item.def}
                  onChange={(e) => {
                    const val = e.target.value.trim();
                    if (val.toLowerCase() === "escape") return;
                    const nextMap = { ...(settings.customKeymap ?? {}) };
                    if (!val) {
                      delete nextMap[item.id];
                    } else {
                      nextMap[item.id] = val;
                    }
                    patch({ customKeymap: nextMap });
                  }}
                />
              </div>
            ))}
          </section>

          {/* Local Offline Reading Stats */}
          {stats && (
            <section className="modal-section">
              <h3>{translate(lang, "readingStatsTitle")}</h3>
              <div className="stats-grid">
                <div className="stat-box"><strong>{stats.completedComics}</strong><span>Completed</span></div>
                <div className="stat-box"><strong>{stats.readingComics}</strong><span>Reading</span></div>
                <div className="stat-box"><strong>{stats.totalPagesRead}</strong><span>Pages Read</span></div>
                <div className="stat-box"><strong>{stats.pagesToday}</strong><span>Today</span></div>
                <div className="stat-box"><strong>{stats.currentStreakDays}d</strong><span>Streak</span></div>
              </div>
            </section>
          )}

          {/* Offline Data & Backup */}
          <section className="modal-section">
            <h3>{translate(lang, "sectionDataBackup")}</h3>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem" }}>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  if (!isTauriRuntime()) {
                    setBackupStatus("Backup requires the Panel desktop app.");
                    return;
                  }
                  try {
                    const json = await exportLibraryBackup();
                    const dest = await pickSaveTextPath("panel-backup.json", "json", "JSON Backup");
                    if (!dest) return;
                    await saveTextFile(dest, json);
                    setBackupStatus(`Backup saved to ${dest}`);
                  } catch (err) {
                    setBackupStatus(String(err));
                  }
                }}
              >
                {translate(lang, "backupExport")}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => importInputRef.current?.click()}
              >
                {translate(lang, "backupImport")}
              </button>
              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file || !isTauriRuntime()) return;
                  void file.text().then(async (raw) => {
                    try {
                      const count = await importLibraryBackup(raw);
                      setBackupStatus(`Restored ${count} item(s) from backup.`);
                      onNotify(`Restored ${count} item(s) from backup.`);
                      onLibraryMutated?.();
                      getReadingStats().then(setStats).catch(() => {});
                    } catch (err) {
                      setBackupStatus(String(err));
                    }
                  }).catch((err) => {
                    setBackupStatus(String(err));
                  });
                }}
              />
            </div>
            {backupStatus && (
              <p role="status" style={{ margin: "0.35rem 0 0", fontFamily: "var(--font-mono)", fontSize: "0.8rem", color: "var(--text-secondary)" }}>
                {backupStatus}
              </p>
            )}
          </section>

          {/* Online Metadata (ComicVine) */}
          <section className="modal-section">
            <div className="field-row">
              <h3>Online Metadata (ComicVine)</h3>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const url = "https://comicvine.gamespot.com/api/";
                  if (isTauriRuntime()) {
                    void openExternalUrl(url).catch((err) => {
                      setSynopsesStatus(String(err));
                    });
                  } else {
                    window.open(url, "_blank", "noopener,noreferrer");
                  }
                }}
              >
                Get free API key ↗
              </button>
            </div>
            <div className="field-row">
              <label htmlFor="setting-comicvine-key">ComicVine API Key</label>
              <input
                id="setting-comicvine-key"
                type="password"
                className="search-input"
                style={{ width: "240px" }}
                value={settings.comicvineApiKey ?? ""}
                onChange={(e) => patch({ comicvineApiKey: e.target.value })}
                placeholder="Paste your ComicVine API key"
                autoComplete="off"
              />
            </div>
            <div className="field-row">
              <span id="setting-refresh-synopses-label">
                {translate(lang, "refreshSynopsesLabel")}
              </span>
              {refreshingSynopses ? (
                <button
                  type="button"
                  className="btn btn-danger"
                  aria-describedby="setting-refresh-synopses-label"
                  onClick={() => {
                    cancelSynopsesRef.current = true;
                  }}
                >
                  {translate(lang, "refreshSynopsesStopBtn")}
                </button>
              ) : (
                <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-accent"
                    aria-describedby="setting-refresh-synopses-label"
                    disabled={!(settings.comicvineApiKey ?? "").trim()}
                    title="Only fetch synopses for comics that don't have one yet (much faster for large libraries)"
                    onClick={() => void handleRefreshSynopses(true)}
                  >
                    Missing Only
                  </button>
                  <button
                    type="button"
                    className="btn"
                    aria-describedby="setting-refresh-synopses-label"
                    disabled={!(settings.comicvineApiKey ?? "").trim()}
                    title="Re-fetch synopses and metadata from ComicVine for every comic in your library"
                    onClick={() => void handleRefreshSynopses(false)}
                  >
                    {translate(lang, "refreshSynopsesBtn")}
                  </button>
                </div>
              )}
            </div>
            {synopsesStatus && (
              <p
                role="status"
                style={{
                  margin: "0.35rem 0 0",
                  fontFamily: "var(--font-mono)",
                  fontSize: "0.8rem",
                  color: "var(--text-secondary)",
                }}
              >
                {synopsesStatus}
              </p>
            )}
          </section>

          {/* Library Folders */}
          <section className="modal-section">
            <div className="field-row">
              <h3>{translate(lang, "sectionFolders")}</h3>
              <button type="button" className="btn btn-accent" onClick={onAddFolder}>
                + {translate(lang, "addFolder")}
              </button>
            </div>

            {folders.length === 0 ? (
              <p style={{ margin: 0, color: "var(--text-secondary)" }}>
                {translate(lang, "noFoldersYet")}
              </p>
            ) : (
              folders.map((folder) => (
                <div key={folder.id} className="field-row">
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: "0.82rem",
                      wordBreak: "break-all",
                      flex: 1,
                    }}
                  >
                    {folder.path}
                  </span>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => onRemoveFolder(folder.id)}
                  >
                    {translate(lang, "removeFolder")}
                  </button>
                </div>
              ))
            )}
          </section>

          {/* Updates (user-approved only) & Local Logs */}
          <section className="modal-section">
            <h3>{translate(lang, "sectionUpdatesAndLogs")}</h3>
            <p
              style={{
                margin: 0,
                fontSize: "0.85rem",
                color: "var(--text-secondary)",
                lineHeight: 1.45,
              }}
            >
              {translate(lang, "updateNoticeOffline")}
            </p>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.6rem" }}>
              <button
                type="button"
                className="btn"
                onClick={() => void handleCheckUpdates()}
                disabled={checkingUpdate}
              >
                {checkingUpdate
                  ? translate(lang, "checkingUpdates")
                  : translate(lang, "checkForUpdates")}
              </button>

              {availableUpdate && (
                <button
                  type="button"
                  className="btn btn-accent"
                  onClick={() => void handleInstallApprovedUpdate()}
                  disabled={installingUpdate}
                >
                  {translate(lang, "installUpdatePrompt")} ({availableUpdate.version})
                </button>
              )}

              <button
                type="button"
                className="btn"
                onClick={() => void handleCopyLogs()}
              >
                {translate(lang, "copyLogs")}
              </button>
            </div>

            {updateStatus && (
              <p
                role="status"
                style={{
                  margin: 0,
                  fontFamily: "var(--font-mono)",
                  fontSize: "0.82rem",
                  color: "var(--accent)",
                }}
              >
                {updateStatus}
              </p>
            )}

            <p
              style={{
                margin: "0.25rem 0 0",
                fontFamily: "var(--font-mono)",
                fontSize: "0.75rem",
                color: "var(--text-secondary)",
              }}
            >
              {translate(lang, "privacyNote")}
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
