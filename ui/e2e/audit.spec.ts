/**
 * The Audit page (Plan 8) in every project ({chromium, webkit, firefox} ×
 * {phone 390×844, desktop 1440×900}) and both themes, against the fixture
 * Hub with the scenarios of audit-confirm-fixtures.ts: the eight changes
 * (rows, or cards on a phone) under "Audit log (last 100 changes)", the
 * old #audit hash, the three filters (the access choice's tinted AI
 * request rows and incomplete note, the unavailable access log's note),
 * Older (appends the older page), Refresh (back to the first page, read
 * again) and a failed load. The helpers' guard fails any test on a console
 * error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import { AUDIT_500, AUDIT_NEXT, routeAuditConfirm } from './audit-confirm-fixtures';
import { isPhone } from './plan5-fixtures';

const ACCESS_CHOICE = 'Via AI, with the AI requests (access log)';

/** /audit/: the shell up, the heading drawn. */
async function openAudit(page: Page) {
  await page.goto(`${HUB_URL}audit/`);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await expect(page.locator('#audit-root h1')).toHaveText('Audit');
}

const rows = (page: Page, source?: 'audit' | 'access') =>
  page.locator('[data-audit-table]').locator(source ? `[data-audit-source="${source}"]` : '[data-audit-source]');

const choose = (page: Page, label: string) => page.locator('#pd-audit-filter').getByRole('radio', { name: label }).check();

/** An AI request's row is told apart: a tinted row on a desktop, a blue left border on a phone's card. */
async function expectTinted(page: Page, row: Locator) {
  if (isPhone(page)) {
    const border = await row.locator('[data-audit-card]').evaluate((n) => getComputedStyle(n).borderLeftWidth);
    expect(border).toBe('3px');
  } else {
    const [mine, change] = await Promise.all([
      row.evaluate((n) => getComputedStyle(n).backgroundColor),
      rows(page, 'audit').first().evaluate((n) => getComputedStyle(n).backgroundColor),
    ]);
    expect(mine).not.toBe('rgba(0, 0, 0, 0)');
    expect(mine).not.toBe(change);
  }
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('audit page', async ({ page }) => {
      const routes = await routeAuditConfirm(page, 'audit');
      await openAudit(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('#tab-audit #audit-root')).toHaveCount(1);
      await expect(page.locator('#pd-audit-h')).toHaveText('Audit log (last 100 changes)');
      await expect(page.locator('#pd-audit-filter').getByRole('radio', { name: 'All changes' })).toBeChecked();

      // The eight changes (rows, or cards on a phone), server text as text.
      await expect(rows(page)).toHaveCount(8);
      await expect(rows(page, 'access')).toHaveCount(0);
      const table = page.locator('[data-audit-table]');
      for (const action of ['instance.enable', 'group.add_member', 'ssh.certificate.revoke', 'user.password', 'signin.impersonation', 'settings.ai', 'group.sync', 'user.invite']) {
        await expect(table.getByText(action, { exact: true })).toHaveCount(1);
      }
      await expect(table).toContainText('not while you are signed in as someone else: Stop first');
      await expect(table).toContainText('lldap: connection refused');
      await expect(table.getByText('via AI', { exact: true })).toHaveCount(2);
      if (!isPhone(page)) {
        await expect(table.locator('th')).toHaveText(['Time', 'Who', 'Action', 'Target', 'Result']);
      }
      expect(routes.reads('/api/audit')).toEqual(['?filter=all']);
      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // The old #audit hash lands on /audit/ (the route line). The Hub's
      // root first, its link prefetches done, then the old link's hash.
      await page.goto(HUB_URL);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#audit`);
      await page.waitForURL(`${HUB_URL}audit/`);
      await expect(page.locator('#pd-audit-h')).toHaveText('Audit log (last 100 changes)');
      await expect(rows(page)).toHaveCount(8);
      expect(new URL(page.url()).hash).toBe('');
    });

    test('audit filters', async ({ page, pageErrors }) => {
      const routes = await routeAuditConfirm(page, 'audit-access');
      await openAudit(page);
      await expect(rows(page)).toHaveCount(8);

      // Changes made via AI: the two.
      await choose(page, 'Changes made via AI');
      await expect(page.locator('#pd-audit-h')).toHaveText('Audit log: changes made via AI (last 100)');
      await expect(rows(page)).toHaveCount(2);
      await expect(rows(page, 'access')).toHaveCount(0);

      // Via AI with the AI requests: six tinted AI requests merged with the two changes, and the incomplete note.
      await choose(page, ACCESS_CHOICE);
      await expect(page.locator('#pd-audit-h')).toHaveText('Audit log via AI and AI requests (last 100 of each)');
      await expect(rows(page)).toHaveCount(8);
      await expect(rows(page, 'access')).toHaveCount(6);
      await expect(rows(page, 'audit')).toHaveCount(2);
      await expect(page.locator('[data-audit-incomplete]')).toHaveText(
        'Some AI requests may be missing: a gate replica\u2019s access log couldn\u2019t all be read right now.'
      );
      const requests = rows(page, 'access');
      for (let i = 0; i < 6; i++) {
        await expect(requests.nth(i)).toContainText('AI request');
        await expectTinted(page, requests.nth(i));
      }
      await expect(requests.first()).toContainText('nextcloud__files_delete');
      await expect(requests.first()).toContainText('waiting for confirmation');
      const table = page.locator('[data-audit-table]');
      await expect(table).toContainText('denied: read-only tools');
      await expect(table).toContainText('denied: no token');
      await expect(table).toContainText('(no valid token)');
      await expect(table).toContainText('rate limited');
      await expect(table).toContainText('app answered 502');
      if (!isPhone(page)) {
        await expect(table.locator('th')).toHaveText([
          'Time',
          'Who (client)',
          'Action or AI request',
          'Target or resource',
          'Result or decision',
        ]);
      }
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // All changes again: Older appends the older page, then the end.
      await choose(page, 'All changes');
      await expect(rows(page)).toHaveCount(8);
      await page.locator('[data-audit-older]').click();
      await expect(rows(page)).toHaveCount(10);
      await expect(page.locator('#pd-audit-h')).toHaveText('Audit log (last 10 changes)');
      await expect(page.locator('[data-audit-table]').getByText('user.create', { exact: true })).toHaveCount(1);
      await expect(page.locator('[data-audit-end]')).toHaveText('That\u2019s the whole audit log.');
      await expect(page.locator('[data-audit-older]')).toHaveCount(0);

      // Refresh: back to the first page, read again.
      const before = routes.reads('/api/audit').filter((q) => q === '?filter=all').length;
      await page.locator('[data-act="audit-reload"]').click();
      await expect(rows(page)).toHaveCount(8);
      await expect(page.locator('#pd-audit-h')).toHaveText('Audit log (last 100 changes)');
      await expect(page.locator('[data-audit-older]')).toBeVisible();
      await expect.poll(() => routes.reads('/api/audit').filter((q) => q === '?filter=all').length).toBe(before + 1);
      expect(routes.reads('/api/audit')).toEqual([
        '?filter=all',
        '?filter=ai',
        '?filter=access',
        '?filter=all',
        `?filter=all&before=${AUDIT_NEXT}`,
        '?filter=all',
      ]);
      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);

      // The access log can't be read: its note, the two via-AI changes, the plain columns.
      await settle(page);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await page.context().unrouteAll({ behavior: 'ignoreErrors' });
      await routeAuditConfirm(page, 'audit-unavailable');
      await openAudit(page);
      await choose(page, ACCESS_CHOICE);
      await expect(page.locator('[data-audit-unavailable]')).toHaveText(
        'The AI access log can\u2019t be read right now (503 no gate data directory): showing the changes made via AI only.'
      );
      await expect(rows(page)).toHaveCount(2);
      await expect(rows(page, 'access')).toHaveCount(0);
      await expect(page.locator('[data-audit-incomplete]')).toHaveCount(0);
      if (!isPhone(page)) {
        await expect(page.locator('[data-audit-table] th')).toHaveText(['Time', 'Who', 'Action', 'Target', 'Result']);
      }
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // A failed load: the alert with Try again, no rows.
      await settle(page);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await page.context().unrouteAll({ behavior: 'ignoreErrors' });
      const failing = await routeAuditConfirm(page, 'audit-500');
      await openAudit(page);
      const failed = page.locator('[data-audit-error]');
      await expect(failed).toHaveText(`Failed to load the audit log: 500 ${AUDIT_500}.Try again`);
      await expect(failed).toHaveAttribute('role', 'alert');
      await expect(rows(page)).toHaveCount(0);
      // Try again reads the first page again (the query's own retries included).
      const tries = failing.reads('/api/audit').length;
      expect(failing.reads('/api/audit').every((q) => q === '?filter=all')).toBe(true);
      await failed.getByRole('button', { name: 'Try again' }).click();
      await expect.poll(() => failing.reads('/api/audit').length, { timeout: 20_000 }).toBe(2 * tries);
      await expect(page.locator('[data-audit-error]')).toBeVisible();
      await settle(page);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 500);
    });
  });
}
