import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;

// `PANEL_E2E=1` (set by scripts/e2e-dev-server.mjs) swaps the Tauri IPC packages for the
// in-browser mocks in src/e2e so the Playwright smoke suite can drive the real UI.
const e2e = process.env.PANEL_E2E === "1";

function e2eMock(file: string): string {
  return fileURLToPath(new URL(`./src/e2e/${file}`, import.meta.url));
}

export default defineConfig({
  plugins: [react()],
  resolve: e2e
    ? {
        alias: {
          "@tauri-apps/api/core": e2eMock("tauriCore.ts"),
          "@tauri-apps/api/event": e2eMock("tauriEvent.ts"),
          "@tauri-apps/api/window": e2eMock("tauriWindow.ts"),
          "@tauri-apps/plugin-dialog": e2eMock("pluginDialog.ts"),
          "@tauri-apps/plugin-updater": e2eMock("pluginUpdater.ts"),
        },
      }
    : undefined,
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
