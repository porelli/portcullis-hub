/**
 * The Apps list (Plan 3a) in every project ({chromium, webkit, firefox} ×
 * {phone 390×844, desktop 1440×900}) and both themes, against the fixture
 * Hub with the scenarios of apps-fixtures.ts: /apps/ (the apps.html rows,
 * the nav's attention count, the drift and missing-groups alerts), the old
 * #apps and #marketplace links, the row menu by keyboard, the LAN-only
 * Enable into the progress sheet, the drift confirm and a refused resolve,
 * the paused sweep, the empty list, impersonation (Review Focus 5: every
 * write disabled and saying why, the reads still working) and 60-character
 * names at 390 px. The helpers' guard fails any test on a console error or
 * CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { appsInstances } from '../apps/hub/test/fixtures/apps';
import {
  DRIFT_REFUSAL,
  LONG_HOST,
  LONG_LABEL,
  RECORDED,
  SAMBA_OP_ID,
  allowFailedLoad,
  readRecorded,
  routeApps,
} from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';

const READ_ONLY = 'Read-only while impersonating';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** The shell is up (the session read) and the Apps rows show. */
async function openApps(page: Page, path = 'apps/') {
  await page.goto(new URL(path, HUB_URL).href);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await expect(page.locator('#apps-root [data-inst-line]').first()).toBeVisible();
}

/** The progress sheet (the dialog with the sheet's footer). */
const sheetOf = (page: Page) =>
  page.getByRole('dialog').filter({ has: page.locator('[data-opp-close], [data-opp-stop-cancel]') });

/** A write control: disabled, with the read-only reason next to it. */
async function expectReadOnly(control: Locator) {
  await expect(control).toBeDisabled();
  await expect(control.locator('xpath=ancestor::*[@data-write-blocked][1]')).toContainText(READ_ONLY);
}

test('the recorded answers are the shared fixtures', () => {
  for (const [name, want] of Object.entries(RECORDED)) expect(readRecorded(name), name).toEqual(want);
});

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('apps list', async ({ page }) => {
      await routeApps(page, 'idle');
      await openApps(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      // ruling R6: the mockup's 10 rows plus ghost, in 10 app groups.
      const rows = page.locator('#apps-root [data-inst-line]');
      await expect(rows).toHaveCount(11);
      await expect(page.locator('#apps-root [data-app-block]')).toHaveCount(10);
      // Review Focus 1 and 2: ghost (no template, unreadable engine) still has its row.
      await expect(page.locator('#apps-root [data-app-block=ghost]')).toBeVisible();
      await expect(rows.filter({ hasText: 'status unknown: server worker-1' })).toHaveCount(1);
      // nextcloud's logo, the others' initials.
      await expect(page.locator('[data-app-block=nextcloud] [data-app-logo=nextcloud] img')).toBeVisible();
      await expect
        .poll(() => page.locator('[data-app-logo=nextcloud] img').evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);

      // The alerts: drift (gitea, homeassistant) and the missing group.
      await expect(page.locator('#drift [data-drift-item=gitea]')).toBeVisible();
      await expect(page.locator('#drift [data-drift-item=homeassistant]')).toBeVisible();
      await expect(page.locator('#missing-groups')).toContainText('users_homeassistant');
      await expect(page.locator('#user-sweep')).toHaveCount(0);

      // The nav's count (the drawer's at phone size): gitea and homeassistant.
      if (isPhone(page)) await page.getByRole('button', { name: 'Open navigation' }).click();
      const tab = page.locator(isPhone(page) ? '#pc-nav-drawer #apps-tab' : '#pc-sidebar #apps-tab');
      const badge = tab.locator('[data-badge=attention]');
      await expect(badge.locator('[aria-hidden=true]')).toHaveText('2');
      await expect(badge).toHaveAttribute('title', '2 app instances need attention');
      await expectNoA11yViolations(page);
      if (isPhone(page)) await page.keyboard.press('Escape');
      await expectNoHorizontalScroll(page);
    });

    test("the Hub's / opens Apps, as the old Hub did (query kept, entry replaced)", async ({ page }) => {
      await routeApps(page, 'idle');
      await page.goto(`${HUB_URL}?x=1`);
      await page.waitForURL(`${HUB_URL}apps/?x=1`);
      await expect(page.locator('#apps-root [data-inst-line]')).toHaveCount(11);
      await expect(page.getByText('Overview is coming')).toHaveCount(0);
    });

    test('old hash #apps lands on /apps/', async ({ page }) => {
      await routeApps(page, 'idle');
      // The Hub's root first (it opens Apps), its link prefetches done, then each old link's hash.
      await page.goto(HUB_URL);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#apps`);
      await page.waitForURL(`${HUB_URL}apps/`);
      await expect(page.locator('#apps-root [data-inst-line]')).toHaveCount(11);
      expect(new URL(page.url()).hash).toBe('');

      // The marketplace cases: #marketplace?filter=mail, #marketplace/<id>.
      await settle(page);
      await page.goto(HUB_URL);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#marketplace?filter=mail`);
      await page.waitForURL(`${HUB_URL}apps/marketplace/?filter=mail`);
      await expect(page.locator('[data-mkt-cat=mail]')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#mkt-root [data-mkt-card]')).toHaveCount(2);
      await expect(page.locator('#mkt-root [data-mkt-card=stalwart]')).toBeVisible();
      await expect(page.locator('#mkt-root [data-mkt-card=mailcow]')).toBeVisible();

      await settle(page);
      await page.goto(HUB_URL);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#marketplace/stalwart`);
      await page.waitForURL(`${HUB_URL}apps/marketplace/?id=stalwart`);
      await expect(page.locator('#mkt-drawer')).toBeVisible();
      await expect(page.locator('#mkt-drawer')).toHaveAttribute('data-mkt-for', 'stalwart');
    });

    test('row menu (keyboard)', async ({ page }) => {
      await routeApps(page, 'idle');
      await openApps(page);
      const trigger = page.getByRole('button', { name: 'More actions for Immich' });
      await trigger.focus();
      await page.keyboard.press('Enter');
      const menu = page.getByRole('menu');
      await expect(menu).toBeVisible();
      const items = ['Open page', 'Open app ↗', 'Back up now', 'Logs', 'Delete…'];
      await expect(menu.getByRole('menuitem')).toHaveText(items);
      // Radix focuses the first item on a keyboard open; the arrows reach every other one, and wrap.
      await expect(menu.getByRole('menuitem', { name: items[0] })).toBeFocused();
      for (const name of items.slice(1)) {
        await page.keyboard.press('ArrowDown');
        await expect(menu.getByRole('menuitem', { name })).toBeFocused();
      }
      await page.keyboard.press('ArrowUp');
      await expect(menu.getByRole('menuitem', { name: 'Logs' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();
      // Closed: while the (modal) menu is open, Radix aria-hides the page behind it.
      await expectNoA11yViolations(page);
    });

    test('LAN-only enable', async ({ page }) => {
      const routes = await routeApps(page, 'idle');
      routes.setInstances(appsInstances.map((i) => (i.id === 'samba' ? { ...i, state: 'disabled', status: null } : i)));
      await openApps(page);
      const enable = page.locator('[data-inst-toggle=samba]');
      await expect(enable).toHaveText('Enable');
      await enable.click();
      const dialog = page.getByRole('dialog', { name: 'Enable samba?' });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('SMB will listen on every interface of this server.');
      await expect(dialog.locator('[data-lan-cancel]')).toBeFocused();
      const go = dialog.locator('[data-lan-go]');
      await expect(go).toHaveText('Enable');
      await expect(go).toBeDisabled();
      await expectNoA11yViolations(page);
      await dialog.locator('[data-lan-ack]').click();
      await expect(go).toBeEnabled();
      await go.click();
      await expect.poll(() => routes.sent).toEqual([{ method: 'POST', path: '/api/templates/enable', body: { id: 'samba' } }]);
      const sheet = sheetOf(page);
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText('Check the settings');
      await expect
        .poll(() => page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name)))
        .toContainEqual(expect.stringContaining(`/api/instances/samba/op?op_id=${SAMBA_OP_ID}`));
    });

    test('drift confirm keeps Cancel focused', async ({ page }) => {
      const routes = await routeApps(page, 'idle');
      await openApps(page);
      await page.locator('[data-drift-id=gitea][data-drift-action=stop]').click();
      const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Stop and remove the containers of gitea?');
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await expectNoA11yViolations(page);
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
      expect(routes.sent).toEqual([]);
    });

    test('a refused drift resolve shows under its item', async ({ page, pageErrors }) => {
      const routes = await routeApps(page, 'drift-error');
      await openApps(page);
      // Review Focus 3: resolved elsewhere (409): the message under that item, a re-check, no toast.
      const item = page.locator('[data-drift-item=homeassistant]');
      await item.locator('[data-drift-action=start]').click();
      await expect(item.getByRole('alert')).toHaveText(DRIFT_REFUSAL);
      await expect(item.locator('[data-drift-action=start]')).toBeEnabled();
      await expect
        .poll(() => routes.sent.map((s) => `${s.method} ${s.path}`))
        .toEqual(['POST /api/drift/resolve', 'POST /api/drift']);
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 409);
    });

    test('the paused sweep asks for the word', async ({ page }) => {
      await routeApps(page, 'sweep-paused');
      await openApps(page);
      const box = page.locator('#user-sweep');
      await expect(box).toContainText('stale-record cleanup paused');
      const resume = box.locator('[data-user-sweep-resume]');
      await expect(resume).toBeDisabled();
      await box.locator('#user-sweep-confirm').fill('resume');
      await expect(resume).toBeEnabled();
      await expectNoA11yViolations(page);
      await expectNoHorizontalScroll(page);
    });

    test('no apps installed', async ({ page }) => {
      await routeApps(page, 'empty');
      await page.goto(new URL('apps/', HUB_URL).href);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await expect(page.locator('#apps-root')).toContainText('No apps installed yet');
      await expect(page.locator('#drift')).toHaveCount(0);
      await expect(page.locator('#missing-groups')).toHaveCount(0);
      await expectNoA11yViolations(page);
    });

    test('impersonating: every write is read-only, the reads still work', async ({ page }) => {
      await routeApps(page, 'impersonating');
      await openApps(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();

      // Review Focus 5: Enable, Disable, the drift actions (Start among them),
      // Create missing groups, Resume cleanup, Add instance.
      await expectReadOnly(page.locator('[data-inst-toggle=vaultwarden]'));
      await expect(page.locator('[data-inst-toggle=vaultwarden]')).toHaveText('Enable');
      await expectReadOnly(page.locator('[data-inst-toggle=immich]'));
      await expect(page.locator('[data-inst-toggle=immich]')).toHaveText('Disable');
      const drift = page.locator('#drift [data-drift-action]');
      await expect(drift).toHaveCount(4);
      for (const b of await drift.all()) await expectReadOnly(b);
      await expect(page.locator('[data-drift-id=homeassistant][data-drift-action=start]')).toContainText('Start');
      await expectReadOnly(page.locator('#missing-groups [data-create-groups=""]'));
      await page.locator('#user-sweep-confirm').fill('resume');
      await expectReadOnly(page.locator('[data-user-sweep-resume]'));
      await expectReadOnly(page.locator('[data-add-instance=nextcloud]'));

      // Back up now and Delete… in the row menu.
      await page.getByRole('button', { name: 'More actions for Immich' }).click();
      const menu = page.getByRole('menu');
      for (const name of ['Back up now', 'Delete…']) {
        const item = menu.getByRole('menuitem', { name: new RegExp('^' + name) });
        await expect(item).toHaveAttribute('aria-disabled', 'true');
        await expect(item).toContainText(READ_ONLY);
      }
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();

      // The reads: the bypass details, Show progress.
      const bypass = page.locator('[data-inst-line=immich] [data-bypass-toggle]').first();
      await bypass.click();
      await expect(bypass).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('[data-bypass-details]').first()).toBeVisible();
      await page.locator('[data-op-show=jellyfin]').click();
      const sheet = sheetOf(page);
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText('Download the images');
      await expectNoA11yViolations(page);
    });

    test('long names on the phone', async ({ page }) => {
      test.skip(!isPhone(page), 'the phone case');
      const routes = await routeApps(page, 'idle');
      routes.setInstances(
        appsInstances.map((i) =>
          i.id === 'nextcloud-family' ? { ...i, name: '', label: LONG_LABEL, hosts: { nextcloud: LONG_HOST } } : i
        )
      );
      expect(LONG_LABEL).toHaveLength(60);
      expect(LONG_HOST).toHaveLength(60);
      await openApps(page);
      const row = page.locator('[data-inst-line=nextcloud-family]');
      for (const text of ['Nextcloud · ' + LONG_LABEL, LONG_HOST]) {
        const el = row.locator(`[title="${text}"]`);
        await expect(el).toHaveText(text);
        // Cut with an ellipsis, not wrapped or overflowing.
        await expect(el).toHaveCSS('text-overflow', 'ellipsis');
        expect(await el.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
      }
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });
  });
}
