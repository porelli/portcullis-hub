/**
 * The Marketplace (Plan 3a) in every project and both themes, against the
 * fixture Hub with the scenarios of apps-fixtures.ts: the cards
 * (marketplace.html), the search, a category chip, the Details drawer
 * (right at desktop size, a full sheet from the bottom at phone size; Esc
 * gives the focus back to Details), the catalog read error, and
 * impersonation (Review Focus 5): Install… and Add instance disabled and
 * saying why, a refused template keeping its red line and both
 * descriptions, while the search, the drawer and Show in Apps still work.
 * It keeps core's selectors: #mkt-root [data-mkt-card], [data-mkt-search],
 * #mkt-drawer.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad, routeApps } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';

const READ_ONLY = 'Read-only while impersonating';
const MAILCOW_WHY = "Can't run under rootless Podman: it needs host networking for port 25.";

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

async function openMarketplace(page: Page, query = '') {
  await page.goto(new URL('apps/marketplace/' + query, HUB_URL).href);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await expect(page.locator('#mkt-root [data-mkt-card]').first()).toBeVisible();
}

const cardIds = (page: Page) =>
  page.locator('#mkt-root [data-mkt-card]').evaluateAll((els) => els.map((e) => e.getAttribute('data-mkt-card')));

/** The drawer sits on the right edge at desktop size, fills the screen from the bottom at phone size (once it slid in). */
async function expectDrawerSide(page: Page, drawer: Locator) {
  const vp = page.viewportSize()!;
  await expect
    .poll(async () => {
      const b = await drawer.boundingBox();
      if (!b) return 'none';
      const right = Math.round(b.x + b.width) === vp.width;
      const bottom = Math.round(b.y + b.height) === vp.height;
      if (isPhone(page)) return bottom && Math.round(b.x) === 0 && right ? 'bottom' : 'moving';
      return right && bottom && Math.round(b.y) === 0 && b.x > 0 ? 'right' : 'moving';
    })
    .toBe(isPhone(page) ? 'bottom' : 'right');
}

/** Every id aria-describedby names exists, and together they say each of want. */
async function expectDescribedBy(control: Locator, want: string[]) {
  const ids = ((await control.getAttribute('aria-describedby')) || '').split(/\s+/).filter(Boolean);
  expect(ids.length, 'aria-describedby ids').toBe(want.length);
  const page = control.page();
  const texts = await Promise.all(ids.map((id) => page.locator(`[id="${id}"]`).innerText()));
  for (const w of want) expect(texts.some((t) => t.includes(w)), `${w} in ${JSON.stringify(texts)}`).toBe(true);
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('marketplace', async ({ page }) => {
      await routeApps(page, 'idle');
      await openMarketplace(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('#mkt-root [data-mkt-card]')).toHaveCount(12);
      await expect(page.locator('#mkt-root')).toContainText('38 apps from 2 sources · 9 installed');
      await expectNoA11yViolations(page);
      await expectNoHorizontalScroll(page);

      // Search: "next" leaves Nextcloud.
      const search = page.locator('[data-mkt-search]');
      await search.fill('next');
      await expect.poll(() => cardIds(page)).toEqual(['nextcloud']);
      await search.fill('');
      await expect(page.locator('#mkt-root [data-mkt-card]')).toHaveCount(12);

      // A chip: Media.
      const media = page.locator('[data-mkt-cat=media]');
      await media.click();
      await expect(media).toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => cardIds(page)).toEqual(['immich', 'jellyfin', 'matrix-synapse']);

      // Details → #mkt-drawer; Esc gives the focus back.
      const details = page.locator('[data-mkt-open=immich]');
      await details.click();
      const drawer = page.locator('#mkt-drawer');
      await expect(drawer).toBeVisible();
      await expect(drawer).toHaveAttribute('data-mkt-for', 'immich');
      await expect(page).toHaveURL(/[?&]id=immich/);
      await expectDrawerSide(page, drawer);
      await expect(drawer.locator('[data-mkt-close]')).toBeFocused();
      await expectNoA11yViolations(page);
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await expect(details).toBeFocused();
      await expect(page).not.toHaveURL(/[?&]id=/);
    });

    test('the catalog read error', async ({ page, pageErrors }) => {
      await routeApps(page, 'catalog-error');
      await page.goto(new URL('apps/marketplace/', HUB_URL).href);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      const alert = page.locator('#mkt-root [role=alert]').filter({ hasText: 'Couldn’t read the templates' });
      await expect(alert).toBeVisible();
      await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible();
      await expect(page.locator('#mkt-root [data-mkt-card]')).toHaveCount(0);
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 500);
    });

    test('impersonating: Install… and Add instance are read-only, the reads still work', async ({ page }) => {
      await routeApps(page, 'impersonating');
      await openMarketplace(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();

      // Kanboard's Install… and Nextcloud's Add instance.
      for (const sel of ['[data-mkt-card=kanboard] [data-install]', '[data-mkt-card=nextcloud] [data-add-instance]']) {
        const b = page.locator(sel);
        await expect(b).toBeDisabled();
        await expect(b.locator('xpath=ancestor::*[@data-write-blocked][1]')).toContainText(READ_ONLY);
        await expectDescribedBy(b, [READ_ONLY]);
      }
      // Mailcow (refused): the red line stays, and Install… names both.
      const mailcow = page.locator('[data-mkt-card=mailcow]');
      await expect(mailcow.locator('[data-mkt-why]')).toHaveText(MAILCOW_WHY);
      const install = mailcow.locator('[data-install]');
      await expect(install).toBeDisabled();
      await expect(install.locator('xpath=ancestor::*[@data-write-blocked][1]')).toContainText(READ_ONLY);
      await expectDescribedBy(install, [MAILCOW_WHY, READ_ONLY]);

      // The search still narrows.
      await page.locator('[data-mkt-search]').fill('mail');
      await expect.poll(() => cardIds(page)).toEqual(['mailcow', 'stalwart']);

      // The drawer opens, and says the same.
      await page.locator('[data-mkt-open=mailcow]').click();
      const drawer = page.locator('#mkt-drawer');
      await expect(drawer).toBeVisible();
      await expect(drawer.locator('[data-mkt-why]')).toHaveText(MAILCOW_WHY);
      const dInstall = drawer.locator('[data-install=mailcow]');
      await expect(dInstall).toBeDisabled();
      await expect(dInstall.locator('xpath=ancestor::*[@data-write-blocked][1]')).toContainText(READ_ONLY);
      await expectDescribedBy(dInstall, [MAILCOW_WHY, READ_ONLY]);
      await expectNoA11yViolations(page);
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();

      // Show in Apps still goes to the filtered list.
      await page.locator('[data-mkt-search]').fill('');
      await settle(page);
      await page.locator('[data-mkt-card=nextcloud]').getByRole('link', { name: 'Show in Apps' }).click();
      await page.waitForURL(`${HUB_URL}apps/?filter=nextcloud`);
      await expect(page.locator('[data-apps-chip]')).toContainText('Showing Nextcloud only');
      await expect(page.locator('#apps-root [data-inst-line]')).toHaveCount(2);
    });
  });
}
