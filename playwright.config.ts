import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

// Panel's E2E suite runs the real frontend in Chromium against in-memory Tauri mocks
// (src/e2e), because a native Tauri window needs tauri-driver + a WebDriver build.
// The Windows user agent is pinned so `panelMediaUrl()` takes the `http://panel.localhost`
// code path that Playwright can intercept.
const WINDOWS_CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/141.0.0.0 Safari/537.36";

/**
 * Optional escape hatch for machines that already have a Chromium/Edge build and cannot
 * (or would rather not) download Playwright's pinned revision:
 *
 *   PLAYWRIGHT_CHROMIUM_PATH="C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe" npm run test:e2e
 *   PLAYWRIGHT_CHANNEL=msedge npm run test:e2e
 */
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_PATH;
const channel = process.env.PLAYWRIGHT_CHANNEL;

export default defineConfig({
  testDir: "./tests/e2e",
  // A single worker keeps the dev server and the mocked backend deterministic.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  use: {
    baseURL: "http://localhost:1420",
    userAgent: WINDOWS_CHROME_UA,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: {
      ...(channel ? { channel } : {}),
      ...(executablePath && existsSync(executablePath) ? { executablePath } : {}),
    },
  },
  webServer: {
    command: "node scripts/e2e-dev-server.mjs",
    url: "http://localhost:1420",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
  projects: [{ name: "chromium" }],
});
