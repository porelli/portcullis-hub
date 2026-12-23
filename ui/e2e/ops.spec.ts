/**
 * The progress sheet for the Apps area's operations and the op error
 * dialog (Plan 3d) in every project and both themes, against the fixture
 * Hub with the scenarios of setup-fixtures.ts (op-panel.html): a setup
 * that failed on a taken host port (the Undo group, the error with its
 * rolled-back words, the hint's Open Settings → the Settings tab's Host
 * ports flashed), the same with a long hint, a 200-line Output and a
 * 140-character image ref (Review Focus 4: the Output scrolls inside its
 * <details>, the hint wraps, the page never scrolls sideways), and the op
 * error dialog (#op-modal) of a failed Enable, whose Close gives the focus
 * back to Enable. The helpers' guard fails any test on a console error or
 * CSP violation.
 */
import type { Page } from '@playwright/test';
import { allowFailedLoad } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import {
  GITEA_ERROR,
  GITEA_HINT,
  LONG_IMAGE,
  OP_ERROR_STATUS,
  PORT_HINT,
  TEAM,
  TEAM_LABEL,
  routeSetup,
  type SetupRoutes,
} from './setup-fixtures';

const sheetOf = (page: Page) => page.locator('#op-panel');

/** Add instance of Nextcloud labelled Team, then Start: the create's sheet. */
async function startTeam(page: Page) {
  await page.goto(new URL('apps/marketplace/', HUB_URL).href);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await page.locator('#mkt-root [data-add-instance=nextcloud]').click();
  await expect(page.locator('#inst-modal')).toBeVisible();
  await page.locator('#setup-label').fill(TEAM_LABEL);
  await expect(page.locator('#setup-id')).toHaveValue(TEAM);
  await expect(page.locator('#setup-sub-web')).toHaveValue(/cloud-team/);
  await page.locator('[data-setup-go=start]').click();
  const sheet = sheetOf(page);
  await expect(sheet).toBeVisible();
  return sheet;
}

/** The failed setup's sheet, once its record ended. */
async function failedSheet(page: Page, routes: SetupRoutes) {
  const sheet = await startTeam(page);
  await expect(page.locator('#opp-title')).toContainText('failed');
  expect(routes.creates()).toBe(1);
  return sheet;
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('failed setup: the Undo group, the hint, Open Settings → Host ports flashed', async ({ page }) => {
      const routes = await routeSetup(page, 'setup-failed');
      const sheet = await failedSheet(page, routes);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(sheet.locator('[data-opp-step="enable:start"]')).toContainText('Starting the containers');
      const undo = sheet.getByRole('list', { name: 'Undo steps' });
      await expect(undo.locator('[data-opp-step]')).toHaveCount(2);
      await expect(undo).toContainText('Removing the containers');
      await expect(undo).toContainText('Keeping the volumes');
      await expect(sheet.getByRole('alert')).toContainText(
        'office: Bind for 0.0.0.0:9980 failed: port is already allocated — rolled back: the previous state was put back.'
      );
      await expect(sheet.locator('[data-op-hint]')).toContainText(PORT_HINT);
      await expect(sheet.locator('details')).toContainText('Output');
      await expectNoA11yViolations(page);
      await expectNoHorizontalScroll(page);

      // Open Settings: the sheet closes, the Settings tab opens and its Host ports section flashes.
      await sheet.locator(`[data-open-ports="${TEAM}"]`).click();
      await expect(sheet).toBeHidden();
      await page.waitForURL((u) => u.searchParams.get('id') === TEAM && u.searchParams.get('tab') === 'settings');
      const ports = page.locator('[data-ports]');
      await expect(ports).toBeVisible();
      await expect(ports).toHaveAttribute('data-opt-flash', '');
      await expect(ports).toBeInViewport();
      await expectNoHorizontalScroll(page);
    });

    test('long hint, 200-line output and a 140-character image ref: nothing scrolls sideways', async ({ page }) => {
      const routes = await routeSetup(page, 'setup-failed');
      routes.longRecord();
      const sheet = await failedSheet(page, routes);
      const image = sheet.locator(`[data-opp-image="${LONG_IMAGE}"]`);
      await expect(image).toBeVisible();
      expect(LONG_IMAGE.length).toBeGreaterThanOrEqual(140);
      await sheet.locator('details summary').click();
      const pre = sheet.locator('details pre');
      await expect(pre).toBeVisible();
      await expect(pre).toContainText('line 200:');
      // The Output scrolls inside its <details>; the hint wraps inside the sheet.
      const box = await pre.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
      expect(box.sh).toBeGreaterThan(box.ch);
      const sheetBox = (await sheet.boundingBox())!;
      for (const el of [sheet.locator('[data-op-hint] p'), image, pre]) {
        const b = (await el.boundingBox())!;
        expect(b.x + b.width, 'inside the sheet').toBeLessThanOrEqual(sheetBox.x + sheetBox.width + 1);
      }
      await expectNoHorizontalScroll(page);
      const body = page.locator('#opp-body');
      const wide = await body.evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(wide, 'the sheet body scrolls sideways').toBe(false);
      await expectNoA11yViolations(page);
    });

    test('op error dialog: the error, the hint, Output; Close gives the focus back', async ({ page, pageErrors }) => {
      const routes = await routeSetup(page, 'op-error');
      await page.goto(new URL('apps/', HUB_URL).href);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      const enable = page.locator('[data-inst-toggle=gitea]').first();
      await expect(enable).toHaveText('Enable');
      await enable.click();
      const modal = page.locator('#op-modal');
      await expect(modal).toBeVisible();
      await expect(page.locator('#op-modal-title')).toHaveText('gitea: enable failed');
      const body = page.locator('#op-modal-body');
      await expect(body).toContainText(GITEA_ERROR);
      await expect(body).toContainText(GITEA_HINT);
      await expect(body.locator('[data-open-ports=gitea]')).toBeVisible();
      await expect(body.locator('details')).toContainText('Output');
      const close = page.locator('#op-modal-actions [data-op-error-close]');
      await expect(close).toBeFocused();
      await expectNoA11yViolations(page);
      await expectNoHorizontalScroll(page);
      await close.click();
      await expect(modal).toBeHidden();
      await expect(enable).toBeFocused();
      expect(routes.sent.filter((s) => s.path === '/api/templates/enable')).toHaveLength(1);
      allowFailedLoad(pageErrors, OP_ERROR_STATUS);
    });
  });
}
