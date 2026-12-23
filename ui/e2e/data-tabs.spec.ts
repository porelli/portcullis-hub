/**
 * The instance page's Database, Backups, Usage, File sharing and
 * Availability tabs (Plan 3e) in every project ({chromium, webkit,
 * firefox} × {phone 390×844, desktop 1440×900}) and both themes, against
 * the fixture Hub with the scenarios of data-tabs-fixtures.ts: the DB
 * upgrade's inline panel (the typed phrase is an exact match; Upgrade now
 * opens the fresh sign-in from the click, then posts the proof), the hold's
 * release, the backup delete panel with a 60-character archive name at
 * 390 px, restore as new refused for a taken id (inline at
 * #inst-restore-id), the Usage tab's dimmed and unmeasured rows in words,
 * the File sharing revoke's inline confirm (focus on Cancel), the refused
 * raise on Kubernetes (inline, Raise anyway resends with
 * confirm_n_minus_1), an N−1 check that can't judge, the old
 * #apps/<id>/<tab> links and impersonation (Review Focus 6). The helpers'
 * guard fails any test on a console error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad } from './apps-fixtures';
import {
  BEFORE_UPDATE,
  DB_OP_ID,
  DB_PHRASE,
  DB_PLAN,
  FAMILY,
  LAN_FP,
  LAN_TITLE,
  LONG_ARCHIVE,
  NEWEST,
  RAISE_REFUSAL,
  SAMBA,
  TAKEN_ID,
  TAKEN_REFUSAL,
  routeDataTabs,
} from './data-tabs-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import { FRESH_CLIENT, FRESH_CODE } from './updates-fixtures';

const READ_ONLY = 'Read-only while impersonating';

/** The shell is up, the instance's header shows and the tab's pane is drawn. */
async function openTab(page: Page, tab: string, id = FAMILY) {
  await page.goto(new URL(`apps/instance/?id=${id}&tab=${tab}`, HUB_URL).href);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await expect(page.locator('[data-page-head] h1')).toBeVisible();
  await expect(page.locator(`[data-ipane=${tab}]`)).toBeVisible();
  await expect(page.locator(`[data-ptab=${tab}]`)).toHaveAttribute('aria-current', 'page');
}

/** A write control: disabled, and described by a "Read-only while impersonating" line. */
async function expectReadOnly(control: Locator) {
  await expect(control).toBeDisabled();
  const ids = ((await control.getAttribute('aria-describedby')) || '').split(/\s+/).filter(Boolean);
  const reasons = await control
    .page()
    .evaluate((list) => list.map((id) => document.getElementById(id)?.textContent || ''), ids);
  expect(reasons, 'the read-only reason it points at').toContain(READ_ONLY);
}

/** The progress sheet (the dialog with the sheet's footer). */
const sheetOf = (page: Page) =>
  page.getByRole('dialog').filter({ has: page.locator('[data-opp-close], [data-opp-stop-cancel]') });

const writesTo = (sent: { method: string; path: string; body: unknown }[], path: string) =>
  sent.filter((s) => s.path === path);

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('database: the inline panel, the exact phrase, Upgrade now opens the fresh sign-in from the click', async ({
      page,
    }) => {
      const routes = await routeDataTabs(page, 'database');
      await openTab(page, 'database');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const section = page.locator('[data-dbup-section]');
      await expect(section.locator('[data-dbup-row]')).toHaveCount(2);
      await expect(section.locator('[data-dbup-row=db]')).toContainText('upgrade available');
      await expect(section.locator('[data-dbup-row=redis]')).toContainText('up to date');
      await expect(page.locator('[data-dbup-hold]')).toHaveCount(0);

      await page.locator('[data-dbup-open]').click();
      const panel = page.locator('[data-dbup-box] [data-dbup-dialog]');
      await expect(panel).toBeVisible();
      await expect(panel).toContainText('PostgreSQL 16 → 17');
      await expect(panel.locator('[data-dbup-typed-want]')).toHaveText(DB_PHRASE);
      await expect(panel.locator('[data-dbup-backup]')).toHaveCount(2);
      await expect(panel.locator('[data-dbup-skip]')).toBeVisible();
      await expect(panel.locator('[data-dbup-refusals]')).toHaveCount(0);

      // The typed phrase: an exact match, spaces and case included.
      const typed = page.locator('#dbup-typed');
      const go = panel.locator('[data-dbup-go]');
      await expect(go).toBeDisabled();
      for (const wrong of [DB_PHRASE.slice(0, -1), `${DB_PHRASE} `, ` ${DB_PHRASE}`, DB_PHRASE.toUpperCase()]) {
        await typed.fill(wrong);
        await expect(go).toBeDisabled();
      }
      await typed.fill(DB_PHRASE);
      await expect(go).toBeEnabled();
      await expect(go).toHaveText('Upgrade now');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Upgrade now: the fresh sign-in pop-up opens from the click itself;
      // its callback posts the code back, then the proof goes in the POST.
      const [popup] = await Promise.all([page.waitForEvent('popup'), go.click()]);
      await expect.poll(() => popup.isClosed()).toBe(true);
      await expect.poll(() => routes.authorizes.length).toBe(1);
      const q = routes.authorizes[0]!.searchParams;
      expect(q.get('client_id')).toBe(FRESH_CLIENT);
      expect(q.get('redirect_uri')).toBe(HUB_URL);
      expect(q.get('prompt')).toBe('login');
      expect(q.get('code_challenge_method')).toBe('S256');

      const path = `/api/instances/${FAMILY}/db-upgrade`;
      await expect.poll(() => writesTo(routes.sent, path).length).toBe(1);
      const sent = writesTo(routes.sent, path)[0]!;
      expect(sent.method).toBe('POST');
      const b = sent.body as Record<string, unknown>;
      expect(b).toMatchObject({
        plan_hash: DB_PLAN,
        typed: DB_PHRASE,
        backup: 'instance',
        skip_data_check: false,
        code: FRESH_CODE,
        nonce: q.get('nonce'),
      });
      expect(b.code_verifier).toMatch(/^[A-Za-z0-9_-]{86}$/);

      // The progress sheet on the new op; the panel closed.
      const sheet = sheetOf(page);
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText('Stop the app and back it up');
      await expect(panel).toHaveCount(0);
      expect(routes.reads(`/api/instances/${FAMILY}/op?op_id=${DB_OP_ID}`)).toBeGreaterThan(0);
      await expectNoA11yViolations(page);
    });

    test('held: Release the hold asks for the instance id, then posts {confirm}', async ({ page }) => {
      const routes = await routeDataTabs(page, 'held');
      await openTab(page, 'database');
      const hold = page.locator(`[data-dbup-hold][data-dbup-hold-id=${FAMILY}]`);
      await expect(hold).toContainText('The last upgrade failed and was rolled back: the instance is held');
      await expect(page.locator('[data-dbup-row=db]')).toContainText('rollback failed');
      await expect(page.locator('[data-dbup-row=db]')).toContainText('restore the backup it names');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      await hold.locator('[data-dbup-release]').click();
      const dialog = page.getByRole('dialog', { name: 'Release the hold' });
      await expect(dialog).toBeVisible();
      const approve = dialog.locator('#cf-approve');
      await dialog.locator('#cf-typed').fill(`${FAMILY} `);
      await expect(approve).toBeDisabled();
      await dialog.locator('#cf-typed').fill(FAMILY);
      await expect(approve).toBeEnabled();
      await expectNoA11yViolations(page);
      await approve.click();
      await expect(dialog).toBeHidden();
      await expect(hold).toHaveCount(0);
      expect(writesTo(routes.sent, `/api/instances/${FAMILY}/db-hold/release`)).toEqual([
        { method: 'POST', path: `/api/instances/${FAMILY}/db-hold/release`, body: { confirm: FAMILY } },
      ]);
      await expect(page.locator('[data-dbup-row=db]')).toContainText('upgrade available');
    });

    test('backups: the delete panel with a 60-character archive name at 390 px', async ({ page }) => {
      expect(LONG_ARCHIVE).toHaveLength(60);
      await page.setViewportSize({ width: 390, height: 844 });
      const routes = await routeDataTabs(page, 'backups');
      await openTab(page, 'backups');
      await expect(page.locator('[data-bk-row]')).toHaveCount(4);
      await expect(page.locator(`[data-bk-row="${NEWEST}"]`)).toContainText('scheduled');
      await expect(page.locator(`[data-bk-row="${NEWEST}"]`)).toContainText('2.2 GiB');

      const del = page.locator(`[data-bk-delete="${LONG_ARCHIVE}"]`);
      await expect(del).toHaveAccessibleName(`Delete backup ${LONG_ARCHIVE}`);
      await del.click();
      const panel = page.locator(`[data-bk-panel="${LONG_ARCHIVE}"]`);
      await expect(panel).toContainText(`Delete the backup ${LONG_ARCHIVE} for good?`);
      const typed = panel.locator(`[data-bk-del-confirm="${LONG_ARCHIVE}"]`);
      const go = panel.locator(`[data-bk-go-delete="${LONG_ARCHIVE}"]`);
      await expect(typed).toBeFocused();
      // Cancel comes first in the tab order.
      const order = await panel
        .locator('button')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-bk-cancel') ?? e.getAttribute('data-bk-go-delete')));
      expect(order).toEqual(['1', LONG_ARCHIVE]);
      await typed.fill(`${LONG_ARCHIVE} `);
      await expect(go).toBeDisabled();
      await typed.fill(LONG_ARCHIVE);
      await expect(go).toBeEnabled();
      // Nothing in the panel scrolls sideways either.
      const { scrollWidth, clientWidth } = await panel.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
      expect(scrollWidth, `the panel's scrollWidth ${scrollWidth} > clientWidth ${clientWidth}`).toBeLessThanOrEqual(clientWidth);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      await go.click();
      await expect(page.locator(`[data-bk-row="${LONG_ARCHIVE}"]`)).toHaveCount(0);
      await expect(page.locator('[data-bk-row]')).toHaveCount(3);
      const [id, name] = [LONG_ARCHIVE.slice(0, FAMILY.length), LONG_ARCHIVE.slice(FAMILY.length + 1)];
      expect(routes.sent.filter((s) => s.method === 'DELETE')).toEqual([
        { method: 'DELETE', path: `/api/backups/${id}/${encodeURIComponent(name)}`, body: { confirm: LONG_ARCHIVE } },
      ]);
      await expectNoHorizontalScroll(page);
    });

    test('backups: restore as new with a taken id shows the refusal inline', async ({ page, pageErrors }) => {
      const routes = await routeDataTabs(page, 'backups');
      await openTab(page, 'backups');
      await page.locator(`[data-bk-restore-as="${BEFORE_UPDATE}"]`).click();
      const panel = page.locator(`[data-bk-panel="${BEFORE_UPDATE}"]`);
      const input = panel.locator('#inst-restore-id');
      await expect(input).toBeFocused();
      await expect(input).toHaveValue('nextcloud-');
      await input.fill(TAKEN_ID);
      await panel.locator(`[data-bk-go-new="${BEFORE_UPDATE}"]`).click();

      const alert = panel.getByRole('alert');
      await expect(alert).toHaveText(TAKEN_REFUSAL);
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      await expect(input).toHaveAttribute('aria-describedby', (await alert.getAttribute('id'))!);
      // The panel and the value stay; no toast.
      await expect(input).toHaveValue(TAKEN_ID);
      await expect(panel).toBeVisible();
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      expect(writesTo(routes.sent, '/api/instances/restore')).toEqual([
        { method: 'POST', path: '/api/instances/restore', body: { archive: BEFORE_UPDATE, id: TAKEN_ID } },
      ]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 409);
    });

    test('usage: dimmed and unmeasured rows say so in words', async ({ page }) => {
      await routeDataTabs(page, 'usage');
      await openTab(page, 'usage');
      const tab = page.locator(`[data-usage-instance=${FAMILY}]`);
      await expect(tab).toBeVisible();
      await expect(tab).toContainText('Refreshes every 15 s while shown.');

      // The Disk card: data + db + layer (never the shared folder or the image), dimmed (db is 50 h old).
      const disk = tab.locator('[data-usage-card=disk]');
      await expect(disk).toContainText('≥ 213 GiB');
      await expect(disk).toContainText('measured 50 h ago');
      await expect(disk).toHaveAttribute('data-usage-stale', '');
      await expect(tab.locator('[data-usage-card=memory]')).toContainText('1.9 GiB');

      const rows = tab.locator('[data-usage-store]');
      await expect(rows).toHaveCount(7);
      const row = (what: string) => rows.filter({ hasText: what });
      const dimmed = row('pc-nextcloud-family_db');
      await expect(dimmed).toHaveAttribute('data-usage-age', 'measured 50 h ago');
      await expect(dimmed).toContainText('measured 50 h ago');
      // Dimmed: the muted colour (AA, axe checks it below), not the fresh rows' colour.
      const color = (l: Locator) => l.evaluate((e) => getComputedStyle(e).color);
      expect(await color(dimmed)).not.toBe(await color(row('pc-nextcloud-family_data')));
      await expect(row('pc-nextcloud-family_data')).not.toHaveAttribute('data-usage-age', /./);
      await expect(row('pc-nextcloud-family_data')).toContainText('measured 3 h ago');
      await expect(row('pc-nextcloud-family_redis')).toContainText('not measured (permission denied)');
      await expect(row('/srv/photos')).toContainText('stopped after 2 min');
      await expect(row('/srv/photos')).toContainText('shared, not in total');
      await expect(row('nextcloud:30-apache')).toContainText('shared, not in total');
      await expect(row('Hub-managed files')).toContainText('not measured (small, written by the Hub)');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('filesharing: the revoke inline confirm keeps the focus on Cancel', async ({ page }) => {
      const routes = await routeDataTabs(page, 'filesharing');
      await openTab(page, 'filesharing', SAMBA);
      const view = page.locator('[data-fs-view=SMB_PASSWORD]');
      await expect(view).toContainText('People with access: 7 · passwords: 2');
      await expect(view.locator('[data-fs-row]')).toHaveCount(4);
      await expect(view).toContainText('giulia (uid 1005) 14.2 GiB · kept on disk');

      // The doctor's LAN-only banner, linking to its fix.
      const banner = page.locator('[data-fs-banner]');
      await expect(banner).toContainText(LAN_TITLE);
      const rebind = banner.locator(`[data-doctor-fp=${LAN_FP}]`);
      await expect(rebind).toHaveAttribute('data-doctor-fix', 'rebind_port');
      await expect(rebind).toHaveAttribute('href', `/doctor/?fp=${LAN_FP}&fix=1&instance=${SAMBA}`);

      const marco = view.locator('[data-fs-row][data-fs-user=marco]');
      await marco.locator('[data-fs-revoke]').click();
      const act = marco.locator('[data-fs-act]');
      await expect(act).toContainText("Revoke marco's password? Their devices lose access at once.");
      await expect(act.locator('[data-fs-cancel]')).toBeFocused();
      // Cancel first in the tab order, then the red Revoke.
      expect(
        await act.locator('button').evaluateAll((els) => els.map((e) => (e.hasAttribute('data-fs-cancel') ? 'cancel' : 'revoke')))
      ).toEqual(['cancel', 'revoke']);
      await expectNoHorizontalScroll(page);
      // axe on the confirm at rest: a reused button's colours may still be
      // transitioning (outline → danger) just after the confirm is drawn.
      await act
        .locator('[data-fs-revoke-go]')
        .evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
      await expectNoA11yViolations(page);

      // Cancel: nothing sent, Revoke… back.
      await act.locator('[data-fs-cancel]').click();
      await expect(marco.locator('[data-fs-revoke]')).toBeVisible();
      expect(routes.sent.filter((s) => s.method === 'DELETE')).toEqual([]);

      // Revoke: the DELETE, then the list read again.
      await marco.locator('[data-fs-revoke]').click();
      await expect(act.locator('[data-fs-cancel]')).toBeFocused();
      await act.locator('[data-fs-revoke-go]').click();
      await expect(marco).toContainText('revoked (by an administrator)');
      await expect(view).toContainText('passwords: 1');
      expect(routes.sent.filter((s) => s.method === 'DELETE').map((s) => s.path)).toEqual([
        `/api/instances/${SAMBA}/credentials/SMB_PASSWORD/marco`,
      ]);
      await expectNoHorizontalScroll(page);
    });

    test('availability on Kubernetes: the refused raise is inline; Raise anyway resends with the confirm', async ({
      page,
      pageErrors,
    }) => {
      const routes = await routeDataTabs(page, 'kube');
      await openTab(page, 'availability');
      const tab = page.locator('[data-avail-tab]');
      const priority = page.locator('#avail-priority');
      await expect(priority).toHaveValue('high');
      const n1 = page.locator('[data-avail-n1]');
      await expect(n1.locator('[data-n1-level]')).toHaveCount(3);
      await expect(n1.locator('[data-n1-level=tight]')).toContainText('tight');
      await expect(n1.locator('[data-n1-level=tight]')).toContainText('jellyfin (pushed off)');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      await priority.selectOption('critical');
      await tab.locator('[data-avail-act=save]').click();
      const confirm = tab.locator('[data-avail-confirm]');
      await expect(confirm.getByRole('alert')).toHaveText(RAISE_REFUSAL);
      await expect(confirm.locator('[data-n1-level=doesnt_fit]')).toContainText("doesn't fit");
      await expect(confirm.locator('[data-avail-act=cancel]')).toBeFocused();
      await expect(tab.locator('[data-avail-status]')).toHaveText('Not changed: still High.');
      await expect(priority).toHaveValue('high');
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      await confirm.locator('[data-avail-act=confirm]').click();
      await expect(tab.locator('[data-avail-status]')).toHaveText('Saved.');
      await expect(confirm).toHaveCount(0);
      await expect(priority).toHaveValue('critical');
      const puts = writesTo(routes.sent, `/api/instances/${FAMILY}/availability`).map((s) => s.body);
      const runsOn = { mode: 'only', nodes: ['pc-node1', 'pi-small'] };
      expect(puts).toEqual([
        { priority: 'critical', runs_on: runsOn },
        { priority: 'critical', runs_on: runsOn, confirm_n_minus_1: true },
      ]);
      allowFailedLoad(pageErrors, 409);
    });

    test("availability: an N−1 check that can't judge says why, and Save still works", async ({ page }) => {
      const routes = await routeDataTabs(page, 'kube-n1-down');
      await openTab(page, 'availability');
      const why = page.locator('[data-avail-n1-error]');
      await expect(why).toContainText("The N−1 check can't judge the cluster right now");
      await expect(page.locator('[data-n1-level=fits]')).toHaveCount(0);
      await expect(page.locator('[data-avail-n1] [data-n1-level=unknown]')).toHaveCount(3);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // A change that doesn't raise the priority: Anywhere.
      await page.locator('[data-avail-mode][value=anywhere]').check();
      await page.locator('[data-avail-act=save]').click();
      await expect(page.locator('[data-avail-status]')).toHaveText('Saved.');
      expect(writesTo(routes.sent, `/api/instances/${FAMILY}/availability`).map((s) => s.body)).toEqual([
        { priority: 'high', runs_on: { mode: 'anywhere' } },
      ]);
    });

    test('old hashes #apps/<id>/backups, #apps/<id>/usage and #apps/samba/filesharing land on their tabs', async ({
      page,
    }) => {
      await routeDataTabs(page, 'backups');
      for (const [id, tab, ready] of [
        [FAMILY, 'backups', '[data-bk-row]'],
        [FAMILY, 'usage', '[data-usage-card=disk]'],
        [SAMBA, 'filesharing', '[data-fs-view]'],
      ] as const) {
        // The Hub's root first, its link prefetches done, then the old link's hash.
        await page.goto(HUB_URL);
        await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
        await settle(page);
        await page.goto(`${HUB_URL}#apps/${id}/${tab}`);
        await page.waitForURL((u) => u.pathname === '/apps/instance/' && u.searchParams.get('tab') === tab);
        expect(new URL(page.url()).searchParams.get('id')).toBe(id);
        await expect(page.locator(`[data-ipane=${tab}]`)).toBeVisible();
        await expect(page.locator(`[data-ptab=${tab}]`)).toHaveAttribute('aria-current', 'page');
        await expect(page.locator(ready).first()).toBeVisible();
        await expectNoHorizontalScroll(page);
        await settle(page);
      }
      await expectNoA11yViolations(page);
    });

    test('impersonating: every write on the data tabs is read-only, every list still reads', async ({ page }) => {
      const routes = await routeDataTabs(page, 'impersonating');

      // Database: the panel opens (a read); Upgrade now and Release the hold are read-only.
      await openTab(page, 'database');
      await expect(page.locator('#pc-imp-banner')).toBeVisible();
      await page.locator('[data-dbup-open]').click();
      await expect(page.locator('[data-dbup-dialog]')).toBeVisible();
      await page.locator('#dbup-typed').fill(DB_PHRASE);
      await expectReadOnly(page.locator('[data-dbup-go]'));
      await expectReadOnly(page.locator('[data-dbup-release]'));
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Backups: Back up now, Restore here…, Restore as new… and Delete.
      await page.locator('[data-ptab=backups]').click();
      await expect(page.locator('[data-bk-row]')).toHaveCount(4);
      await expectReadOnly(page.locator('[data-bk-now]'));
      for (const hook of ['data-bk-restore', 'data-bk-restore-as', 'data-bk-delete']) {
        await expectReadOnly(page.locator(`[${hook}="${NEWEST}"]`));
      }
      await expect(page.locator('[data-bk-panel]')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Usage still reads.
      await page.locator('[data-ptab=usage]').click();
      await expect(page.locator('[data-usage-card=disk]')).toContainText('measured 50 h ago');
      await expect(page.locator('[data-usage-store]')).toHaveCount(7);

      // Availability: Save is read-only; the N−1 view still reads.
      await page.locator('[data-ptab=availability]').click();
      await expect(page.locator('[data-avail-n1] [data-n1-level]')).toHaveCount(3);
      await expectReadOnly(page.locator('[data-avail-act=save]'));
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // File sharing: Revoke… is read-only; Refresh (a read) still works.
      await openTab(page, 'filesharing', SAMBA);
      await expect(page.locator('[data-fs-row]')).toHaveCount(4);
      for (const user of ['lea', 'marco']) {
        await expectReadOnly(page.locator(`[data-fs-row][data-fs-user=${user}] [data-fs-revoke]`));
      }
      const credentials = `/api/instances/${SAMBA}/credentials`;
      const before = routes.reads(credentials);
      const reload = page.locator('[data-fs-reload]');
      await expect(reload).toBeEnabled();
      await reload.click();
      await expect.poll(() => routes.reads(credentials)).toBeGreaterThan(before);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Nothing was written (every write to /api/ is recorded, answered or not).
      expect(routes.sent).toEqual([]);
    });
  });
}
