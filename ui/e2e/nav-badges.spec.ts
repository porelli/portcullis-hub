/**
 * The nav badges match their pages (contract §11.7), in every project
 * ({chromium, webkit, firefox} × {phone, desktop}) and both themes, with
 * the test server's state of 2026-12-30 (nav-badges-fixtures.ts): every
 * badge count equals the rows its page marks as needing attention, each
 * saying what it is and what to do, with its link.
 *
 * - Doctor: 0 problems, 0 warnings and notes give no badge, even when the
 *   nav's own read still says 2 (the Doctor page's report wins).
 * - Backups: a stale core backup is a badge of 1 and one callout, whose
 *   link jumps to the core card.
 * - Settings: a held mail provider is a Settings badge of 1, a Mail tab
 *   badge of 1 and one callout linking to Stalwart's Mail tab to confirm.
 */
import type { Page } from "@playwright/test";
import { HUB_URL } from "./fixtures-hub";
import { navCounts, routeServer } from "./nav-badges-fixtures";
import {
  expect,
  expectNoA11yViolations,
  expectNoHorizontalScroll,
  settle,
  test,
} from "./helpers";

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** The sidebar (the drawer on the phone, opened) item's badges' numbers; closes the drawer again. */
async function badgeTotal(page: Page, tabId: string): Promise<number> {
  if (isPhone(page))
    await page.getByRole("button", { name: "Open navigation" }).click();
  const tab = page.locator(
    isPhone(page) ? `#pc-nav-drawer #${tabId}` : `#pc-sidebar #${tabId}`,
  );
  await expect(tab).toBeVisible();
  const counts = await tab
    .locator('[data-badge] > span[aria-hidden="true"]')
    .allTextContents();
  if (isPhone(page)) await page.keyboard.press("Escape");
  return counts.reduce((s, c) => s + Number(c), 0);
}

const rows = (page: Page, area: string) =>
  page.locator(`[data-attention-list="${area}"] [data-attention]`);

for (const theme of ["dark", "light"] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        (t) => window.localStorage.setItem("pc-theme", t),
        theme,
      );
    });

    test("doctor: 0 problems, 0 warnings and notes give no badge", async ({
      page,
    }) => {
      await routeServer(page);
      await page.goto(new URL("doctor/", HUB_URL).href);
      await expect(page.locator("[data-dr-chip=problem]")).toHaveText(
        "0 problems",
      );
      await expect(page.locator("[data-dr-chip=warning]")).toHaveText(
        "0 warnings",
      );
      await expect(page.locator("section[data-dr-sev=info]")).toBeVisible();
      // The nav's read said 2 problems: the page's report replaces it.
      await expect.poll(() => badgeTotal(page, "doctor-tab")).toBe(0);
      await settle(page);
      await expect.poll(() => badgeTotal(page, "doctor-tab")).toBe(0);
    });

    test("doctor: a nav read of 0 with notes is no badge on any page", async ({
      page,
    }) => {
      const nav = navCounts();
      nav.doctor = { problems: 0, warnings: 0 };
      await routeServer(page, nav);
      await page.goto(new URL("usage/", HUB_URL).href);
      await settle(page);
      expect(await badgeTotal(page, "doctor-tab")).toBe(0);
    });

    test("backups: a stale core backup is a badge of 1 and one callout", async ({
      page,
    }) => {
      await routeServer(page);
      await page.goto(new URL("backups/", HUB_URL).href);
      const list = rows(page, "backups");
      await expect(list).toHaveCount(1);
      await expect.poll(() => badgeTotal(page, "backups-tab")).toBe(1);
      const row = list.first();
      await expect(row).toBeVisible();
      await expect(row).toHaveAttribute("data-attention", "core_backup");
      await expect(row.locator("[data-attention-title]")).toContainText(
        "The last core backup is more than 26 hours old.",
      );
      await expect(row.locator("[data-attention-at]")).toContainText(
        "3 days ago",
      );
      await expect(row.locator("[data-attention-action]")).toContainText(
        "./portcullis backup",
      );
      const link = row.getByRole("link", { name: "Open the core backup" });
      await expect(link).toHaveAttribute("href", "#backups-core");
      await link.click();
      await expect(page.locator("#backups-core")).toBeInViewport();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test("settings: a mail hold is a Settings badge, a Mail tab badge and a callout to confirm", async ({
      page,
    }) => {
      await routeServer(page);
      await page.goto(new URL("settings/?section=mail", HUB_URL).href);
      const list = rows(page, "settings");
      await expect(list).toHaveCount(1);
      await expect.poll(() => badgeTotal(page, "settings-tab")).toBe(1);
      await expect(
        page.locator('[data-settings-count="mail"] > span[aria-hidden="true"]'),
      ).toHaveText("1");
      await expect(page.locator("[data-settings-count]")).toHaveCount(1);
      const row = list.first();
      await expect(row).toBeVisible();
      await expect(row).toHaveAttribute("data-attention", "mail_held");
      await expect(row.locator("[data-attention-title]")).toContainText(
        "Mail · The mail server's template changed",
      );
      await expect(row.locator("[data-attention-action]")).toContainText(
        "confirm it",
      );
      const link = row.getByRole("link", {
        name: "Review and confirm on its Mail tab",
      });
      await expect(link).toHaveAttribute(
        "href",
        "/apps/instance/?id=stalwart&tab=mail",
      );
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      // The same row on any other tab: the Settings badge leads to the page, not a tab.
      await page.goto(new URL("settings/?section=signin", HUB_URL).href);
      await expect(rows(page, "settings")).toHaveCount(1);
    });
  });
}
