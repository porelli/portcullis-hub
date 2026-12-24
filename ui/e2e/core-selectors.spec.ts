/**
 * Core's e2e selectors (the spec's "Tests" list), pinned on the Next UI in
 * every project and both themes, against the fixture Hub. Core's suite
 * drives these exact ids and attributes: each must be on the page exactly
 * once. Later plans add their own core selectors here.
 *
 * - The confirm page (Plan 8), in both apps: core opens /confirm/<id>
 *   (the Hub's 303 to /confirm/?id=<id>), fills #cf-typed, clicks
 *   #cf-approve (the fresh sign-in popup) and waits for
 *   #confirm[data-state="approved"].
 */
import type { Page } from '@playwright/test';
import { HUB_URL, LONG_PORTAL_NAME, PEOPLE_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { COMPANION, COMPANION_TYPED, PENDING, PENDING_TYPED, routeAuditConfirm } from './audit-confirm-fixtures';

async function expectOnce(page: Page, selector: string) {
  await expect(page.locator(selector), selector).toHaveCount(1);
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('confirm page keeps core\u2019s selectors', async ({ page }) => {
      const routes = await routeAuditConfirm(page, 'pending');
      for (const [root, id, typed] of [
        [HUB_URL, PENDING, PENDING_TYPED],
        [PEOPLE_URL, COMPANION, COMPANION_TYPED],
      ] as const) {
        await page.goto(`${root}confirm/${id}`);
        await page.waitForURL(`${root}confirm/?id=${id}`);
        await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
        await expectOnce(page, '#confirm[data-state="pending"]');
        for (const sel of ['#cf-typed', '#cf-approve', '#confirm[data-state]']) await expectOnce(page, sel);
        await expectNoHorizontalScroll(page);
        await expectNoA11yViolations(page);

        await page.locator('#cf-typed').fill(typed);
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#cf-approve').click()]);
        await expect.poll(() => popup.isClosed()).toBe(true);
        await expectOnce(page, '[data-state="approved"]');
        await expectOnce(page, '#confirm[data-state="approved"]');
        await expectNoHorizontalScroll(page);
        await expectNoA11yViolations(page);
      }
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual([
        `POST /api/me/confirmations/${PENDING}`,
        `POST /api/me/confirmations/${COMPANION}`,
      ]);
    });
  });
}
