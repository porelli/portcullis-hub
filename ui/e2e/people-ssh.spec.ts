/**
 * Delegated SSH access at people.<domain>/ssh/ (Plan 9g) in every project
 * ({chromium, webkit, firefox} × {phone 390×844, desktop 1440×900}) and
 * both themes, against the fixture Hub with people-ssh-fixtures.ts'
 * scenarios:
 * - dana grants, previews and reaches: the grants with their hooks (g3
 *   privileged: administrators only), Who can reach lab, Edit grant with
 *   Preview in data-ssh-preview and Save (the body), Delete asks with
 *   Cancel focused, then the DELETE;
 * - bob (no ssh_access): the note, and no SSH access in the nav;
 * - no delegable host group: the line, no New grant;
 * - impersonating: every write off with the reason (Edit too, the sheet's
 *   only way in: the sheet's own Preview-while-impersonating is
 *   grant-sheet.test.tsx's); Who can reach works.
 * Every test asserts axe, no horizontal scroll and (the helpers' guard) no
 * console or CSP error.
 */
import type { Page } from '@playwright/test';
import { allowFailedLoad } from './apps-fixtures';
import { PEOPLE_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { routeSSH } from './people-ssh-fixtures';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

const NO_PERMISSION = 'Granting SSH access needs the ssh_access permission. Ask an administrator.';
const READ_ONLY = 'Read-only while impersonating';

async function checks(page: Page) {
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
}

async function openSSH(page: Page) {
  await page.goto(PEOPLE_URL + 'ssh/');
  await expect(page.getByTestId('pc-session-loading')).toHaveCount(0);
  await expect(page.locator('main h1')).toHaveText('SSH access');
}

/** The nav as drawn: the sidebar at desktop size, the open drawer at phone size. */
async function openNav(page: Page) {
  if (!isPhone(page)) return page.locator('#pc-sidebar');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  const drawer = page.getByRole('dialog', { name: 'Navigation' });
  await expect(drawer).toBeVisible();
  return drawer;
}

const grantRows = (page: Page) => page.locator('[data-ssh-grant]:visible');

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('dana grants, previews and reaches', async ({ page }) => {
      const routes = await routeSSH(page, 'dana');
      await openSSH(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const form = page.locator('[data-ssh-delegate-form]');
      await expect(grantRows(page)).toHaveCount(3);
      await expect(page.locator('[data-ssh-grant="g3"]:visible')).toContainText('administrators only');
      await expect(page.locator('[data-ssh-grant="g3"]:visible').getByRole('button')).toHaveCount(0);
      await checks(page);

      // Who can reach lab.
      await form.getByRole('button', { name: 'Who can reach lab' }).click();
      await expect(form.getByRole('heading', { name: 'Who can reach lab' })).toBeVisible();
      for (const who of ['bob', 'carol', 'dana', 'alice', 'erin']) await expect(form).toContainText(who);
      await expect(form).toContainText('no sign-in method');
      await checks(page);

      // Edit grant kids → lab: Preview, then Save.
      await page.getByRole('button', { name: 'Edit the grant kids → lab' }).click();
      const sheet = page.getByRole('dialog', { name: 'Edit grant' });
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('#ssh-grant-ttl')).toHaveValue('8');
      await sheet.getByRole('button', { name: 'Preview' }).click();
      const preview = sheet.locator('[data-ssh-preview]');
      await expect(preview.getByRole('heading', { name: 'Who could reach what with this grant' })).toBeVisible();
      await expect(preview).toContainText('carol');
      await checks(page);
      expect(routes.sent.at(-1)).toMatchObject({ method: 'POST', path: '/api/ssh/delegated/grants/preview' });
      await sheet.locator('#ssh-grant-ttl').fill('6');
      // A changed form drops the shown preview.
      await expect(preview.getByRole('heading')).toHaveCount(0);
      await sheet.getByRole('button', { name: 'Save' }).click();
      await expect(sheet).toBeHidden();
      await expect(page.getByText('Grant saved.')).toBeVisible();
      const save = routes.sent.at(-1)!;
      expect(`${save.method} ${save.path}`).toBe('PUT /api/ssh/delegated/grants/g1');
      const body = JSON.parse(save.body ?? '{}');
      expect(body).toMatchObject({
        group: 'kids',
        host_group: 'lab',
        accounts: ['{username}'],
        sudo: 'none',
        ttl_hours: 6,
      });

      // Delete asks, Cancel focused; then the DELETE.
      await page.getByRole('button', { name: 'Delete the grant helpers → lab…' }).click();
      const dlg = page.getByRole('dialog', { name: 'Delete the grant helpers → lab?' });
      await expect(dlg).toBeVisible();
      await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await checks(page);
      await dlg.getByRole('button', { name: 'Delete' }).click();
      await expect(dlg).toBeHidden();
      await expect
        .poll(() => routes.sent.map((s) => `${s.method} ${s.path}`).at(-1))
        .toBe('DELETE /api/ssh/delegated/grants/g2');
      await checks(page);
    });

    test('bob: the note, no SSH access in the nav', async ({ page, pageErrors }) => {
      const routes = await routeSSH(page, 'bob-403');
      await openSSH(page);
      await expect(page.getByRole('note')).toHaveText(NO_PERMISSION);
      // The 403 is the scenario's (Chromium and WebKit log it).
      allowFailedLoad(pageErrors, 403);
      await expect(page.locator('[data-ssh-delegate-form]')).toHaveCount(0);
      await checks(page);
      const nav = await openNav(page);
      await expect(nav.getByRole('link', { name: 'VPN devices' })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'SSH access' })).toHaveCount(0);
      expect(routes.sent).toEqual([]);
    });

    test('no delegable host group', async ({ page }) => {
      const routes = await routeSSH(page, 'empty');
      await openSSH(page);
      await expect(page.locator('[data-ssh-delegate-form]')).toHaveText('No host group is delegable yet.');
      await expect(page.getByRole('button', { name: 'New grant' })).toHaveCount(0);
      await checks(page);
      expect(routes.sent).toEqual([]);
    });

    test('impersonating: writes off, the reads work', async ({ page }) => {
      const routes = await routeSSH(page, 'impersonating');
      await openSSH(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();
      // New grant, Edit and Delete (the sheet's only way in) are off, with the reason.
      for (const name of ['New grant', 'Edit the grant kids → lab', 'Delete the grant kids → lab…']) {
        const b = page.getByRole('button', { name, exact: true });
        await expect(b).toBeDisabled();
        await expect(b).toHaveAttribute('title', READ_ONLY);
      }
      await checks(page);
      // Who can reach (a read) works.
      const form = page.locator('[data-ssh-delegate-form]');
      await form.getByRole('button', { name: 'Who can reach lab' }).click();
      await expect(form.getByRole('heading', { name: 'Who can reach lab' })).toBeVisible();
      await expect(form).toContainText('carol');
      await checks(page);
      expect(routes.sent).toEqual([]);
    });
  });
}
