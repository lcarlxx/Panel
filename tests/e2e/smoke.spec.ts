import { expect, test, type Page } from "@playwright/test";

/**
 * Panel UI smoke suite.
 *
 * Runs the real React app in Chromium against the in-memory Rust backend mock in
 * `src/e2e/` (see `scripts/e2e-dev-server.mjs`). It complements the Vitest unit suite
 * and the Rust test suite by exercising the wired-up app: library -> reader -> settings,
 * keyboard shortcuts, and the persisted-progress path.
 */

// 1x1 transparent PNG, served for every `panel.localhost` media URL the app requests.
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

// The in-memory backend mock keeps mutable state (library contents, progress) and the
// dev server is reused across runs, so reset it before every test. Without this a
// filtered or emptied library from an earlier test leaked into later ones. The reset
// hook is installed by the app bundle, so it only exists after the page has loaded.
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(
    () => Boolean((window as unknown as { __PANEL_E2E__?: { reset?: () => void } }).__PANEL_E2E__?.reset),
  );
  await page.evaluate(() => {
    (window as unknown as { __PANEL_E2E__: { reset: () => void } }).__PANEL_E2E__.reset();
  });
});

async function openLibrary(page: Page): Promise<void> {
  await page.route(/panel\.localhost/, (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: PNG_1X1 }),
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Panel" })).toBeVisible();
}

async function openComic(page: Page, title: string): Promise<void> {
  await page.getByRole("button", { name: `Open ${title}`, exact: true }).click();
  await expect(page.getByRole("region", { name: new RegExp(`^Reading ${title}, page \\d+ of \\d+$`) }))
    .toBeVisible();
}

test.describe("Library", () => {
  test("renders the shell with every fixture comic", async ({ page }) => {
    await openLibrary(page);

    await expect(page.locator(".comic-card")).toHaveCount(6);
    await expect(page.getByRole("button", { name: "Open Synthetic Hero 1", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open Synthetic Hero 2", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open Night Shift", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open Paper Moon", exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: "Library view mode" })).toBeVisible();
  });

  test("narrows the grid while searching", async ({ page }) => {
    await openLibrary(page);

    await page.getByLabel("Search library").fill("night");

    await expect(page.getByRole("button", { name: "Open Night Shift", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open Synthetic Hero 1", exact: true })).toHaveCount(0);
    await expect(page.locator(".comic-card")).toHaveCount(1);
  });

  test("filters by reading status", async ({ page }) => {
    await openLibrary(page);

    await page.getByRole("group", { name: "Filter by status" }).getByRole("button", { name: "Reading" }).click();

    await expect(page.getByRole("button", { name: "Open Synthetic Hero 1", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open Synthetic Hero 2", exact: true })).toHaveCount(0);
  });

  test("switches to the longbox perspective view", async ({ page }) => {
    await openLibrary(page);

    await expect(page.getByRole("button", { name: "Longbox" })).toBeVisible();
    await page.getByRole("button", { name: "Longbox" }).click();

    await expect(page.getByLabel("Cover flow library view")).toBeVisible();
  });

  test("opens Instant Peek from the cover context menu", async ({ page }) => {
    await openLibrary(page);

    await page
      .getByRole("button", { name: "Open Synthetic Hero 2", exact: true })
      .click({ button: "right" });

    const peek = page.getByRole("dialog", { name: "Synthetic Hero 2" });
    await expect(peek).toBeVisible();
    await expect(peek.getByText("Interior Pages (click to jump)")).toBeVisible();
  });
});

test.describe("Reader", () => {
  test("resumes at the saved page and navigates with the keyboard", async ({ page }) => {
    await openLibrary(page);
    await openComic(page, "Synthetic Hero 1");

    const pageLabel = page.getByRole("region", { name: /^Reading Synthetic Hero 1/ });
    await expect(pageLabel).toHaveAttribute("aria-label", "Reading Synthetic Hero 1, page 5 of 12");

    await page.keyboard.press("ArrowRight");
    await expect(pageLabel).toHaveAttribute("aria-label", "Reading Synthetic Hero 1, page 6 of 12");

    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(pageLabel).toHaveAttribute("aria-label", "Reading Synthetic Hero 1, page 4 of 12");
  });

  test("persists reading progress through the backend", async ({ page }) => {
    await openLibrary(page);
    await openComic(page, "Synthetic Hero 2");

    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");

    await expect
      .poll(async () =>
        page.evaluate(() => window.__PANEL_E2E__?.state.comics.find((c) => c.id === 2)?.currentPage),
      )
      .toBe(2);
  });

  test("toggles a bookmark on the current page", async ({ page }) => {
    await openLibrary(page);
    await openComic(page, "Synthetic Hero 1");

    await page.keyboard.press("b");
    await expect
      .poll(async () =>
        page.evaluate(
          () =>
            window.__PANEL_E2E__?.state.bookmarks.filter(
              (b) => b.comicId === 1,
            ).length,
        ),
      )
      .toBe(2);

    await page.keyboard.press("b");
    await expect
      .poll(async () =>
        page.evaluate(
          () => window.__PANEL_E2E__?.state.bookmarks.filter((b) => b.comicId === 1).length,
        ),
      )
      .toBe(1);
  });

  test("shows the shortcuts sheet and returns to the library", async ({ page }) => {
    await openLibrary(page);
    await openComic(page, "Night Shift");

    await page.keyboard.press("?");
    await expect(
      page.getByRole("dialog", { name: "Keyboard & Gesture Shortcuts" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Keyboard & Gesture Shortcuts" })).toHaveCount(0);

    // The zero-chrome HUD starts hidden, so reveal it before clicking its back button.
    await page.keyboard.press("h");
    const backToLibrary = page.getByRole("button", { name: "← Library" });
    await expect(backToLibrary).toBeVisible();
    await backToLibrary.click();
    await expect(page.getByRole("heading", { level: 1, name: "Panel" })).toBeVisible();
  });

  test("opens the in-page search drawer", async ({ page }) => {
    await openLibrary(page);
    await openComic(page, "Synthetic Hero 1");

    await page.keyboard.press("/");
    const searchBox = page.getByRole("searchbox", {
      name: "Search dialogue or text inside pages…",
    });
    await expect(searchBox).toBeVisible();

    // The mocked backend answers `search_comic_text` with one synthetic hit.
    await searchBox.fill("synthetic");
    await expect(page.getByText(/the word "synthetic" appears/)).toBeVisible();
  });
});

test.describe("Settings", () => {
  test("applies theme and language changes", async ({ page }) => {
    await openLibrary(page);

    await page.getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();

    await page.locator("#setting-theme").selectOption("light");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    await page.locator("#setting-language").selectOption("es");
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.getByRole("dialog", { name: "Ajustes" })).toBeVisible();
  });

  test("checks for updates and reports the app is current", async ({ page }) => {
    await openLibrary(page);

    await page.getByRole("button", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Check for Updates" }).click();

    await expect(page.getByText("Panel is up to date.")).toBeVisible();
  });
});
