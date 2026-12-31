/**
 * The Backups page (Plan 4) in every project ({chromium, webkit, firefox} ×
 * {phone 390×844, desktop 1440×900}) and both themes, against the fixture
 * Hub with the scenarios of backups-fixtures.ts: the page's two cards and
 * its first 8 of 14 archives, the sidebar's amber count, the old #backups,
 * #backups?instance= and #backups/core links, Back up an instance… with
 * its per-volume progress, Stop's inline confirm and the written note with
 * the new row ringed, Restore here's panel under its row, the delete of a
 * deleted instance's archive (the only copy, the typed name), one section
 * failing while the others load, a core records error, the empty list, a
 * running backup's chip, a 63-character id at 390 px (Review Focus 4) and
 * impersonation (Review Focus 5). The helpers' guard fails any test on a
 * console error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad } from './apps-fixtures';
import {
  CORE_ERROR,
  FAMILY,
  GITEA_ARCHIVE,
  LONG_ENTRY,
  LONG_ID,
  NEWEST,
  NEW_ARCHIVE,
  SCHEDULES_ERROR,
  VOLUMES,
  routeBackups,
} from './backups-fixtures';
import { HUB_URL, HUB_HEADER } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';

const READ_ONLY = 'Read-only while impersonating';
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** The shell is up and the archives are drawn. */
async function openBackups(page: Page, query = '') {
  await page.goto(new URL(`backups/${query}`, HUB_URL).href);
  await expect(page.locator('header').getByText(HUB_HEADER)).toBeVisible();
  await expect(page.locator('#backups-root h1')).toHaveText('Backups');
  await expect(page.locator('[data-bk-list]')).toBeVisible();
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

const rows = (page: Page) => page.locator('[data-bk-row]');
const row = (page: Page, archive: string) => page.locator(`[data-bk-row="${archive}"]`);
const panel = (page: Page, archive: string) => page.locator(`[data-bk-panel="${archive}"]`);

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('backups page', async ({ page }) => {
      await routeBackups(page, 'idle');
      await openBackups(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      // The sidebar's amber count: the stale core backup and nas-2's skipped run.
      if (isPhone(page)) await page.getByRole('button', { name: 'Open navigation' }).click();
      const tab = page.locator(isPhone(page) ? '#pc-nav-drawer #backups-tab' : '#pc-sidebar #backups-tab');
      const badge = tab.locator('[data-badge=backups]');
      await expect(badge).toHaveText(/^2/);
      await expect(badge).toHaveAttribute(
        'title',
        "The last offsite core backup is more than 26 hours old. nas-2's scheduled instance backups are skipped: the server is unreachable."
      );
      if (isPhone(page)) await page.keyboard.press('Escape');
      // The page marks the same two, each with its link.
      const marked = page.locator('[data-attention-list=backups] [data-attention]');
      await expect(marked).toHaveCount(2);
      await expect(marked.nth(0).getByRole('link', { name: 'Open the core backup' })).toHaveAttribute('href', '#backups-core');
      await expect(marked.nth(1).getByRole('link', { name: 'Open Settings → Servers' })).toHaveAttribute(
        'href',
        '/settings/?section=servers'
      );

      // Both cards: the core facts and the doctor's line; the three servers.
      const core = page.locator('#backups-core[data-bk-core]');
      await expect(core.locator('[data-bk-age]')).toHaveCount(2);
      await expect(core.locator('[data-bk-age=warn]')).toHaveCount(1);
      await expect(core.locator('[data-bk-dest]')).toHaveText('configured');
      await expect(core.locator('[data-bk-core-finding]')).toContainText(
        'No core backup to the backup destination in the last 26 hours.'
      );
      const scheds = page.locator('[data-bk-scheds]');
      await expect(scheds.locator('[data-bk-sched]')).toHaveCount(3);
      await expect(scheds.locator('[data-bk-sched-findings]')).toContainText(
        '1 server has no recent scheduled backup.'
      );

      // The archives: 8 of 14, newest first, in the Hub's time zone (Europe/Rome).
      await expect(page.locator('[data-bk-total]')).toContainText('14 archives');
      await expect(rows(page)).toHaveCount(8);
      await expect(rows(page).first()).toHaveAttribute('data-bk-row', NEWEST);
      await expect(row(page, NEWEST)).toContainText('22 Dec 2026, 03:12');
      await expect(page.locator('[data-bk-shown]')).toHaveText('Showing 8 of 14');
      await expect(row(page, GITEA_ARCHIVE)).toContainText('deleted');
      await expect(row(page, GITEA_ARCHIVE).locator('[data-bk-restore]')).toHaveCount(0);

      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Show all: the 14.
      await page.locator('[data-bk-show-all]').click();
      await expect(rows(page)).toHaveCount(14);
      await expectNoHorizontalScroll(page);
    });

    test('old hashes land', async ({ page }) => {
      await routeBackups(page, 'idle');
      const land = async (hash: string, url: string) => {
        // The old link loaded at the Hub's root (/ itself opens Apps).
        await settle(page);
        await page.goto(`${HUB_URL}#${hash}`);
        await page.waitForURL(`${HUB_URL}${url}`);
        expect(new URL(page.url()).hash).toBe('');
        await expect(page.locator('#backups-root h1')).toHaveText('Backups');
      };

      await land('backups', 'backups/');
      await expect(rows(page)).toHaveCount(8);
      await expect(page.locator('[data-bk-f-chip]')).toHaveCount(0);
      await settle(page);

      // An id no archive has: its chip, the no-match state.
      await land('backups?instance=grafana', 'backups/?instance=grafana');
      await expect(page.locator('[data-bk-f-chip]')).toContainText('grafana');
      await expect(page.locator('[data-bk-f-instance]')).toHaveValue('grafana');
      await expect(page.locator('[data-bk-nomatch]')).toBeVisible();
      await settle(page);

      // #backups/core: scrolled to the core card.
      await land('backups/core', 'backups/?section=core');
      await expect(page.locator('#backups-core [data-bk-age]').first()).toBeVisible();
      await expect(page.locator('#backups-core')).toBeInViewport();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('back up flow', async ({ page }) => {
      const routes = await routeBackups(page, 'idle');
      await openBackups(page);
      await expect(rows(page)).toHaveCount(8);

      await page.getByRole('button', { name: 'Back up an instance…' }).click();
      const dialog = page.locator('[data-bk-now-row]');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await dialog.locator('[data-bk-now-pick]').selectOption(FAMILY);
      await expect(dialog.locator('[data-bk-now-expect]')).toContainText(
        'Nextcloud · Family was about 2.4 GiB last time: expect a minute or two.'
      );
      const go = dialog.locator('[data-bk-tab-now]');
      await expect(go).toHaveText(`Back up ${FAMILY}`);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await go.click();

      // The sheet: the backup step's volume lines.
      const sheet = page.locator('#op-panel');
      await expect(sheet).toBeVisible();
      await expect(dialog).toHaveCount(0);
      await expect(sheet.locator('[data-opp-volume]')).toHaveCount(2);
      for (const v of VOLUMES) await expect(sheet.locator(`[data-opp-volume="${v}"]`)).toBeVisible();
      await expectNoA11yViolations(page);

      // Stop asks inline, Keep going focused; Keep going sends nothing.
      await sheet.locator('[data-opp-stop]').click();
      await expect(sheet.locator('[data-opp-stop-cancel]')).toBeFocused();
      await expect(sheet.locator('#opp-confirm-q')).toHaveText('Stop backing up Nextcloud · Family and undo what it did?');
      await sheet.locator('[data-opp-stop-cancel]').click();
      await expect(sheet.locator('[data-opp-stop]')).toBeVisible();

      // The op ends: the new archive is first and ringed, the note says it was written.
      routes.finish();
      await expect(page.locator(`[data-bk-new="${NEW_ARCHIVE}"]`)).toHaveCount(1);
      await expect(rows(page).first()).toHaveAttribute('data-bk-row', NEW_ARCHIVE);
      await sheet.locator('[data-opp-close]').click();
      await expect(sheet).toHaveCount(0);
      await expect(page.locator('[data-bk-tab-result]')).toHaveText(`Backup ${NEW_ARCHIVE} written (2.4 GiB).`);
      await expect(page.locator('[data-bk-new]')).toHaveCount(0, { timeout: 5_000 });
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      expect(routes.sent).toEqual([{ method: 'POST', path: `/api/instances/${FAMILY}/backups`, body: null }]);
    });

    test('restore here and delete', async ({ page }) => {
      const routes = await routeBackups(page, 'idle');
      await openBackups(page);

      // Restore here…: the panel right under its row.
      const restore = row(page, NEWEST).locator(`[data-bk-restore="${NEWEST}"]`);
      await restore.click();
      await expect(restore).toHaveAttribute('aria-expanded', 'true');
      await expect(panel(page, NEWEST)).toBeVisible();
      const under = await panel(page, NEWEST).evaluate(
        (el) => el.previousElementSibling?.getAttribute('data-bk-row') ?? ''
      );
      expect(under).toBe(NEWEST);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Delete on gitea's archive: one panel at a time, the only-copy line.
      await row(page, GITEA_ARCHIVE).locator(`[data-bk-delete="${GITEA_ARCHIVE}"]`).click();
      await expect(panel(page, NEWEST)).toHaveCount(0);
      const del = panel(page, GITEA_ARCHIVE);
      await expect(del).toBeVisible();
      await expect(del).toContainText('gitea was deleted: this may be the only copy of its data.');
      const typed = del.locator(`[data-bk-del-confirm="${GITEA_ARCHIVE}"]`);
      await expect(typed).toBeFocused();
      const go = del.locator(`[data-bk-go-delete="${GITEA_ARCHIVE}"]`);
      await expect(go).toBeDisabled();
      await typed.fill(`${GITEA_ARCHIVE} `);
      await expect(go).toBeDisabled();
      await typed.fill(GITEA_ARCHIVE);
      await expect(go).toBeEnabled();
      await expect(go).toHaveText('Delete this backup');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      await go.click();
      await expect(row(page, GITEA_ARCHIVE)).toHaveCount(0);
      await expect(page.locator('[data-bk-panel]')).toHaveCount(0);
      await expect(page.locator('[data-bk-total]')).toContainText('13 archives');
      const [id, name] = GITEA_ARCHIVE.split('/');
      expect(routes.sent).toEqual([
        { method: 'DELETE', path: `/api/backups/${id}/${name}`, body: { confirm: GITEA_ARCHIVE } },
      ]);
    });

    test('one section failing', async ({ page, pageErrors }) => {
      const routes = await routeBackups(page, 'schedules-502');
      await openBackups(page);
      const scheds = page.locator('[data-bk-scheds]');
      const error = scheds.locator('[data-bk-section-error]');
      await expect(error).toContainText(SCHEDULES_ERROR);
      // The core card and the list are there.
      await expect(page.locator('#backups-core [data-bk-age]')).toHaveCount(2);
      await expect(rows(page)).toHaveCount(8);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Try again reads only the schedules again (the read and its one retry).
      const before = routes.reads('/api/backups/schedules');
      const core = routes.reads('/api/backups/core');
      await error.getByRole('button', { name: 'Try again' }).click();
      await expect.poll(() => routes.reads('/api/backups/schedules')).toBe(before + 2);
      await settle(page);
      await expect(scheds.locator('[data-bk-section-error]')).toBeVisible();
      expect(routes.reads('/api/backups/core')).toBe(core);
      // Each 502 answer is the browser's console line, none other.
      allowFailedLoad(pageErrors, 502);
    });

    test('core records error, the empty list and a running backup', async ({ page }) => {
      // One scenario after the other: the page's routes replaced, its polls settled.
      const next = async (scenario: Parameters<typeof routeBackups>[1]) => {
        await settle(page);
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        await routeBackups(page, scenario);
      };

      await routeBackups(page, 'core-states');
      await openBackups(page);
      await expect(page.locator('#backups-core [data-bk-core-error]')).toContainText(CORE_ERROR);
      await expect(page.locator('[data-bk-scheds] [data-bk-sched]')).toHaveCount(3);
      await expect(rows(page)).toHaveCount(8);
      await expectNoA11yViolations(page);

      await next('backing-up');
      await openBackups(page);
      const immich = row(page, 'immich/2026-12-22T0304.tar.zst');
      await expect(immich.locator('[data-bk-op]')).toHaveText('Backing up…');
      await immich.locator('[data-op-show=immich]').click();
      const sheet = page.locator('#op-panel');
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('[data-opp-volume]')).toHaveCount(2);
      await sheet.locator('[data-opp-close]').click();
      await expect(sheet).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      await next('empty');
      await openBackups(page);
      const none = page.locator('[data-bk-empty]');
      await expect(none).toContainText('No instance backups yet');
      await expect(none.getByRole('button', { name: 'Back up an instance…' })).toBeVisible();
      await expect(none.getByRole('link', { name: 'Turn on scheduled backups' })).toHaveAttribute(
        'href',
        '/settings/?section=servers'
      );
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('long ids on the phone', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await routeBackups(page, 'idle', { prepend: [LONG_ENTRY] });
      expect(LONG_ID).toHaveLength(63);
      await openBackups(page, `?instance=${LONG_ID}`);
      await expect(page.locator('[data-bk-f-chip]')).toContainText(LONG_ID);
      await expect(rows(page)).toHaveCount(1);
      const r = row(page, LONG_ENTRY.archive);
      await expect(r).toContainText(LONG_ID);
      await expectNoHorizontalScroll(page);
      const fits = async (l: Locator) => {
        const { scrollWidth, clientWidth } = await l.evaluate((e) => ({
          scrollWidth: e.scrollWidth,
          clientWidth: e.clientWidth,
        }));
        expect(scrollWidth, `scrollWidth ${scrollWidth} > clientWidth ${clientWidth}`).toBeLessThanOrEqual(
          clientWidth
        );
      };
      await fits(r);

      // Its delete panel, with the 85-character archive name.
      await r.locator('[data-bk-delete]').click();
      const del = panel(page, LONG_ENTRY.archive);
      await expect(del).toBeVisible();
      await expect(del).toContainText(LONG_ENTRY.archive);
      await fits(del);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('impersonating', async ({ page }) => {
      const routes = await routeBackups(page, 'impersonating');
      await openBackups(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();
      await expect(rows(page)).toHaveCount(8);

      // Every write: Back up an instance…, Restore here…, Restore as new… and Delete.
      await expectReadOnly(page.getByRole('button', { name: 'Back up an instance…' }));
      for (const hook of ['data-bk-restore', 'data-bk-restore-as', 'data-bk-delete']) {
        await expectReadOnly(page.locator(`[${hook}="${NEWEST}"]`));
      }
      await expectReadOnly(page.locator(`[data-bk-delete="${GITEA_ARCHIVE}"]`));
      await expect(page.locator('[data-bk-panel]')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // The filters still filter: an instance, a reason, deleted only.
      await page.locator('[data-bk-f-instance]').selectOption('immich');
      await expect(rows(page)).toHaveCount(2);
      await expect(page.locator('[data-bk-f-chip]')).toContainText('immich');
      expect(new URL(page.url()).searchParams.get('instance')).toBe('immich');
      await page.getByRole('button', { name: 'Show every instance' }).click();
      await expect(rows(page)).toHaveCount(8);
      const reason = page.locator('[data-bk-f-reason=delete]');
      await reason.click();
      await expect(reason).toHaveAttribute('aria-pressed', 'true');
      await expect(rows(page)).toHaveCount(1);
      await expect(rows(page).first()).toHaveAttribute('data-bk-row', GITEA_ARCHIVE);
      await reason.click();
      await page.locator('[data-bk-f-deleted]').check();
      await expect(rows(page)).toHaveCount(2);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Nothing was written.
      expect(routes.sent).toEqual([]);
    });
  });
}
