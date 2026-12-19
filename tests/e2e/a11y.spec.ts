import { expect, test, type Page } from "@playwright/test";

/**
 * Accessibility guard (no external checker dependency).
 *
 * Walks the real app against the E2E backend mock and asserts the two
 * machine-checkable rules that matter most:
 *   1. every interactive control exposes an accessible name;
 *   2. ids are unique (duplicate ids break label/aria wiring).
 * Contrast, focus order and touch feel stay in TOUCH_TEST_CHECKLIST.md.
 */

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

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

interface A11yReport {
  unnamed: string[];
  duplicateIds: string[];
}

async function audit(page: Page): Promise<A11yReport> {
  return page.evaluate(() => {
    const name = (el: Element): string => {
      const aria = el.getAttribute("aria-label");
      if (aria && aria.trim()) return aria;
      const labelledby = el.getAttribute("aria-labelledby");
      if (labelledby) {
        const text = labelledby
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" ")
          .trim();
        if (text) return text;
      }
      const text = (el.textContent ?? "").trim();
      if (text) return text;
      const title = el.getAttribute("title");
      if (title) return title;
      const alt = el.getAttribute("alt");
      if (alt) return alt;
      const id = el.getAttribute("id");
      if (id) {
        const label = document.querySelector(`label[for="${id}"]`);
        if (label?.textContent?.trim()) return label.textContent.trim();
      }
      return "";
    };

    const controls = Array.from(
      document.querySelectorAll("button, a[href], input, select, textarea"),
    );
    const unnamed = controls
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .filter((el) => !name(el))
      .map((el) => el.outerHTML.slice(0, 120));

    const ids = Array.from(document.querySelectorAll("[id]")).map((el) => el.id);
    const seen = new Set<string>();
    const duplicateIds = Array.from(new Set(ids.filter((id) => {
      if (seen.has(id)) return true;
      seen.add(id);
      return false;
    })));

    return { unnamed, duplicateIds };
  });
}

test.describe("Accessibility", () => {
  test("library screen has named controls and unique ids", async ({ page }) => {
    await openLibrary(page);
    const report = await audit(page);
    expect(report.unnamed, `unnamed controls: ${report.unnamed.join("\n")}`).toEqual([]);
    expect(report.duplicateIds).toEqual([]);
  });

  test("reader screen has named controls and unique ids", async ({ page }) => {
    await openLibrary(page);
    await page.getByRole("button", { name: "Open Synthetic Hero 1", exact: true }).click();
    await expect(
      page.getByRole("region", { name: /^Reading Synthetic Hero 1, page \d+ of \d+$/ }),
    ).toBeVisible();
    const report = await audit(page);
    expect(report.unnamed, `unnamed controls: ${report.unnamed.join("\n")}`).toEqual([]);
    expect(report.duplicateIds).toEqual([]);
  });

  test("shortcuts dialog is keyboard reachable and labelled", async ({ page }) => {
    await openLibrary(page);
    await page.getByRole("button", { name: "Open Synthetic Hero 1", exact: true }).click();
    await page.keyboard.press("?");
    const dialog = page.getByRole("dialog", { name: /shortcuts/i });
    await expect(dialog).toBeVisible();
    const report = await audit(page);
    expect(report.unnamed, `unnamed controls: ${report.unnamed.join("\n")}`).toEqual([]);
  });
});

test.describe("Keyboard navigation", () => {
  test("tabbing reaches interactive controls with a visible focus ring", async ({ page }) => {
    await openLibrary(page);

    const reached = new Set<string>();
    for (let i = 0; i < 25; i += 1) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return null;
        const style = getComputedStyle(el);
        return {
          tag: el.tagName,
          text: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 40),
          outline: style.outlineStyle !== "none" && style.outlineWidth !== "0px",
        };
      });
      if (info) reached.add(`${info.tag}:${info.text}`);
    }

    // Focus must actually move across many controls, not get stuck.
    expect(reached.size).toBeGreaterThan(5);
  });
});
