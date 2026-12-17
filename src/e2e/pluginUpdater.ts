/**
 * Mock for `@tauri-apps/plugin-updater`, swapped in by Vite when `PANEL_E2E=1`.
 *
 * Reports "up to date" by default. Set `window.__PANEL_E2E_UPDATE__` before the app boots
 * to exercise the "update available" branch.
 */

export interface Update {
  currentVersion: string;
  version: string;
  date?: string;
  body?: string;
  downloadAndInstall(onEvent?: (event: unknown) => void): Promise<void>;
  close(): Promise<void>;
}

declare global {
  interface Window {
    __PANEL_E2E_UPDATE__?: { version: string; body?: string };
  }
}

export async function check(): Promise<Update | null> {
  const pending = typeof window !== "undefined" ? window.__PANEL_E2E_UPDATE__ : undefined;
  if (!pending) return null;

  return {
    currentVersion: "0.2.0",
    version: pending.version,
    body: pending.body,
    async downloadAndInstall() {
      /* no-op in the browser */
    },
    async close() {
      /* no-op in the browser */
    },
  };
}
