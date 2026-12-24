/**
 * The Usage page (Plan 5) in every project ({chromium, webkit, firefox} ×
 * {phone 390×844, desktop 1440×900}) and both themes, against the fixture
 * Hub with the scenarios of plan5-fixtures.ts: Share by default (a slice's
 * tap shows its tooltip, a second tap opens the app's containers, ← All
 * apps returns to the app's legend name), the storage cards' reclaim
 * commands and "Nearly full", By app's sort and caret, By container's
 * filter and Columns… menu, and Storage's Measure now with the _usage
 * sheet (Stop asks, Keep going focused) and a running measurement. The
 * helpers' guard fails any test on a console error or CSP violation.
 */
import type { Page } from '@playwright/test';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import { CONTAINERS, FP_DISK, RECLAIM, isPhone, openPage, routePlan5, tapSlice } from './plan5-fixtures';

const openUsage = async (page: Page, query = '') => {
  await openPage(page, `usage/${query}`, '#usage-root', 'Usage');
  await expect(page.locator('[data-usage-head]')).toContainText('This server');
};
const view = (page: Page, k: string) => page.locator(`[data-usage-view="${k}"]`);
const shareCard = (page: Page, title: string | RegExp) =>
  page.locator('[data-share-card]').filter({ has: page.locator('figcaption', { hasText: title }) });

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('usage share', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const routes = await routePlan5(page, 'idle');
      await openUsage(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      // Share by default: the four metric cards, then one card per disk.
      await expect(view(page, 'share')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('[data-usage-share]')).toBeVisible();
      await expect(page.locator('[data-usage-status]').first()).toContainText('sampled');
      for (const t of ['CPU', 'Memory', 'Disk IO', 'Network']) await expect(shareCard(page, t)).toHaveCount(1);
      const docker = shareCard(page, /^Docker data \(\/var\/lib\/docker\)/);
      await expect(docker).toHaveCount(1);
      await expect(page.locator('[data-share-wait]')).toHaveCount(0);
      expect(routes.reads('/api/usage/storage')).toBeGreaterThan(0);

      // The engine disk's reclaim commands; the /srv disk is nearly full, linked to its finding.
      const reclaim = docker.locator('[data-share-reclaim]');
      for (const cmd of RECLAIM) await expect(reclaim).toContainText(cmd);
      const srv = shareCard(page, /^Shared folders \(\/srv\)/);
      await expect(srv.locator('[data-share-full]')).toHaveAttribute('data-share-full', 'read');
      await expect(srv.getByRole('link', { name: 'Open the Doctor finding' })).toHaveAttribute(
        'href',
        new RegExp(`^/doctor/\\?fp=${FP_DISK}`)
      );
      await expect(srv.locator('[data-share-why]')).toContainText('Music');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // A tap on Immich's memory slice: selected, the tooltip says a second tap opens it.
      const memory = shareCard(page, 'Memory');
      const slice = memory.locator('path[data-share-app=immich]');
      await tapSlice(slice);
      const tip = memory.locator('[data-share-tipbox]');
      await expect(tip).toBeVisible();
      await expect(tip.locator('strong')).toHaveText('Immich');
      await expect(tip).toContainText('Click again: its containers');
      await expect(memory.locator('[data-share-row="app:immich"]')).toHaveAttribute('aria-current', 'true');
      await expectNoHorizontalScroll(page);

      // The second tap drills into its containers; focus on ← All apps.
      await tapSlice(slice);
      const back = page.locator('[data-share-back]');
      await expect(back).toBeFocused();
      await expect(page.locator('[data-share]')).toContainText('Immich by container');
      await expect(shareCard(page, 'Memory').locator('[data-share-row]')).toHaveCount(2);
      // Storage drills by container too (web/donut.js drill(): an item's one
      // service, "shared by …", else "not mounted by a running container").
      await expect(shareCard(page, 'Storage')).toContainText('immich-server.1');
      await expect(shareCard(page, 'Storage')).toContainText('not mounted by a running container');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // ← All apps: the apps again, focus on Immich's legend name.
      await back.click();
      await expect(page.locator('[data-share-back]')).toHaveCount(0);
      await expect(page.locator('[data-share] button[data-share-app=immich]').first()).toBeFocused();
      await expect(docker).toHaveCount(1);
      await expectNoHorizontalScroll(page);
      expect(routes.sent).toEqual([]);
    });

    test('usage views', async ({ page }) => {
      const routes = await routePlan5(page, 'idle');
      await openUsage(page);

      // By app: App A to Z, then CPU highest first; the caret opens Nextcloud's containers.
      await view(page, 'apps').click();
      await expect(view(page, 'apps')).toHaveAttribute('aria-pressed', 'true');
      expect(new URL(page.url()).searchParams.get('view')).toBe('apps');
      const rows = page.locator('[data-usage-apps] [data-usage-row]');
      await expect(rows.first()).toHaveAttribute('data-usage-row', 'app:gitea');
      if (isPhone(page)) {
        await page.getByLabel('Sort by').selectOption('cpu:desc');
      } else {
        await page.locator('[data-usage-sort=cpu]').click();
        await expect(page.locator('th', { has: page.locator('[data-usage-sort=cpu]') })).toHaveAttribute(
          'aria-sort',
          'descending'
        );
      }
      await expect(rows.first()).toHaveAttribute('data-usage-row', 'app:nextcloud-family');
      await expect(rows.nth(1)).toHaveAttribute('data-usage-row', 'app:immich');
      const caret = page.locator('[data-usage-toggle="app:nextcloud-family"]');
      await caret.click();
      await expect(caret).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('[data-usage-crow]')).toHaveCount(3);
      await expect(page.locator('[data-usage-crow][data-usage-job=done]')).toHaveAttribute('data-usage-dim', '');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // By container: the filter counts; the Columns… menu adds Net.
      await view(page, 'containers').click();
      const ctrs = page.locator('[data-usage-containers]');
      await expect(ctrs.locator('[data-usage-count]')).toHaveText(`${CONTAINERS} of ${CONTAINERS} containers`);
      await ctrs.locator('[data-usage-filter]').fill('immich');
      await expect(ctrs.locator('[data-usage-count]')).toHaveText(`2 of ${CONTAINERS} containers`);
      await expect(ctrs.locator('[data-usage-filter]')).toBeFocused();
      await expect(ctrs).not.toContainText('Net ↓/↑');
      await ctrs.locator('[data-usage-columns]').click();
      const net = page.getByRole('menuitemcheckbox', { name: 'Net ↓/↑' });
      await expect(net).toBeVisible();
      await expect(net).toHaveAttribute('aria-checked', 'false');
      await expectNoA11yViolations(page);
      await net.click();
      await page.keyboard.press('Escape');
      await expect(ctrs).toContainText('Net ↓/↑');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Storage → Measure now: the sheet on _usage; Stop asks, Keep going focused.
      await view(page, 'storage').click();
      const measure = page.locator('[data-usage-measure=""]');
      await expect(measure).toHaveText('Measure now');
      await expect(page.locator('[data-usage-disk]')).toHaveCount(2);
      await expect(page.locator('[data-usage-disk=bad]')).toHaveCount(1);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await measure.click();
      const sheet = page.locator('#op-panel');
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('#opp-title')).toContainText('Measuring storage');
      await sheet.locator('[data-opp-stop]').click();
      await expect(sheet.locator('[data-opp-stop-cancel]')).toBeFocused();
      await expectNoA11yViolations(page);
      await sheet.locator('[data-opp-stop-cancel]').click();
      await expect(sheet.locator('[data-opp-stop]')).toBeVisible();
      await sheet.locator('[data-opp-close]').click();
      await expect(sheet).toHaveCount(0);
      // The storage view now says it is measuring, Measure now off.
      await expect(page.locator('[data-usage-measuring]')).toHaveText('measuring… 4 of 11');
      await expect(measure).toBeDisabled();
      expect(routes.sent).toEqual([{ method: 'POST', path: '/api/usage/storage/measure', body: {} }]);

      // A measurement already running (measuring): Show progress opens the same sheet.
      await settle(page);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      const running = await routePlan5(page, 'measuring');
      await openUsage(page, '?view=storage');
      await expect(page.locator('[data-usage-measuring]')).toHaveText('measuring… 4 of 11');
      await expect(page.locator('[data-usage-measure=""]')).toBeDisabled();
      await page.getByRole('button', { name: 'Show progress' }).click();
      await expect(page.locator('#op-panel [data-opp-stop]')).toBeVisible();
      await page.locator('#op-panel [data-opp-close]').click();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      expect(running.sent).toEqual([]);
    });
  });
}
