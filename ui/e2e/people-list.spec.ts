/**
 * Plan 9a: people.<domain>'s People list, Invite and Import CSV in every
 * project ({chromium, webkit, firefox} × {phone 390×844, desktop
 * 1440×900}) and both themes, against the fixture Hub with
 * people-list-fixtures.ts' scenarios:
 * - list by role: bob, dana and alice see what the mockups draw; a phone
 *   gets cards, and a tap opens /people/?name=bob;
 * - search: no match, and the count;
 * - states: the three warnings; off with Try again; empty with Invite;
 * - stale: the typed removal (the name box focused, Remove disabled until
 *   typed), then the DELETE and the record is gone;
 * - invite: a link opens the sheet pre-filled with only the safe group;
 *   Create lands on the person's page and the link isn't in any request;
 * - import: the grid (desktop) or the cards (phone), Apply blocked by the
 *   issues, unticking, the removal dialog, the results with zoe's link
 *   and Done;
 * - impersonating: Invite and Import CSV disabled with the reason, the
 *   list still reads.
 * Every test asserts axe, no horizontal scroll and (the helpers' guard) no
 * console or CSP error.
 */
import type { Page } from '@playwright/test';
import { PEOPLE_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import { CREATED_URL, INVITE_URL, routeList } from './people-list-fixtures';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;
const READ_ONLY = 'Read-only while impersonating';

async function openList(page: Page, path = '') {
  await page.goto(PEOPLE_URL + path);
  await expect(page.getByTestId('pc-session-loading')).toHaveCount(0);
  await expect(page.locator('main h1').first()).toBeVisible();
}

async function checks(page: Page) {
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
}

const CSV = 'username,display_name,email,city,team,shoe_size\nzoe,Zoe Park,zoe@example.org,Oslo,work,42\n';

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    for (const who of ['bob', 'dana', 'alice'] as const) {
      test(`list by role: ${who}`, async ({ page }) => {
        const routes = await routeList(page, 'base', who);
        await openList(page);
        await expect(page.locator('main h1')).toHaveText('People');
        const status = {
          bob: '7 people in example.org’s directory',
          dana: '7 people · you can invite people, edit their details, remove people and help them sign in',
          alice: '7 people · 1 not signed in yet · 1 without a passkey · 1 stale Keycloak record',
        }[who];
        await expect(page.getByText(status, { exact: true })).toBeVisible();
        await expect(page.locator('[data-act="invite-open"]')).toHaveCount(who === 'bob' ? 0 : 1);
        await expect(page.locator('[data-act="import-pick"]')).toHaveCount(who === 'bob' ? 0 : 1);
        await expect(page.locator('[data-act="remove-stale"]')).toHaveCount(who === 'alice' ? 1 : 0);
        if (isPhone(page)) {
          await expect(page.locator('table')).toHaveCount(0);
          await expect(page.locator('[data-user]:not(a)')).toHaveCount(who === 'alice' ? 8 : 7);
          await checks(page);
          await page.locator('div[data-user="bob"]').getByText('Bob Rossi').click();
        } else {
          await expect(page.locator('tr[data-user]')).toHaveCount(7);
          await expect(page.getByRole('columnheader', { name: 'Sign-in' })).toHaveCount(who === 'alice' ? 1 : 0);
          await checks(page);
          await page.locator('tr[data-user="bob"]').getByText('Bob Rossi').click();
        }
        await expect(page).toHaveURL(`${PEOPLE_URL}people/?name=bob`);
        expect(routes.sent).toEqual([]);
      });
    }

    test('search', async ({ page }) => {
      await routeList(page, 'base', 'alice');
      await openList(page);
      await page.locator('#pd-search').fill('zoe');
      await expect(page.getByText('Nobody matches “zoe”.')).toBeVisible();
      await expect(page.locator('.pd-people-count')).toHaveText('0 of 7');
      await page.locator('#pd-search').fill('lyon');
      await expect(page.locator('.pd-people-count')).toHaveText('2 of 7');
      await checks(page);
    });

    test('states', async ({ page }) => {
      await routeList(page, 'warnings');
      await openList(page);
      const notes = page.getByRole('note');
      await expect(notes).toHaveCount(3);
      await expect(notes.nth(0)).toContainText('Keycloak status unavailable');
      await expect(notes.nth(1)).toContainText('Invite links unavailable');
      await expect(notes.nth(2)).toContainText('Custom fields unavailable');
      await checks(page);

      await page.unrouteAll({ behavior: 'ignoreErrors' });
      const off = await routeList(page, 'off', 'bob');
      await openList(page);
      await expect(page.getByText('The directory is temporarily unavailable')).toBeVisible();
      await expect(page.getByText('This page tries again in 30 s.', { exact: false })).toBeVisible();
      await checks(page);
      off.healDirectory();
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByText('7 people in example.org’s directory')).toBeVisible();

      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await routeList(page, 'empty', 'dana');
      await openList(page);
      await expect(page.getByRole('heading', { name: 'No people yet' })).toBeVisible();
      await expect(page.locator('[data-act="invite-open"]').last()).toBeEnabled();
      await checks(page);
    });

    test('stale', async ({ page }) => {
      const routes = await routeList(page, 'base', 'alice');
      await openList(page);
      await page.locator('[data-act="remove-stale"][data-user="oldtom"]').click();
      const dlg = page.getByRole('dialog', { name: 'Remove the stale Keycloak copy of oldtom?' });
      await expect(dlg).toBeVisible();
      const box = dlg.getByRole('textbox');
      await expect(box).toBeFocused();
      const remove = dlg.getByRole('button', { name: 'Remove the copy' });
      await expect(remove).toBeDisabled();
      await checks(page);
      await box.fill('oldtom');
      await expect(remove).toBeEnabled();
      await remove.click();
      await expect(dlg).toBeHidden();
      await expect(page.locator('[data-act="remove-stale"]')).toHaveCount(0);
      expect(routes.sent).toEqual([
        { method: 'DELETE', path: '/api/directory/keycloak-stale/oldtom', body: '{"confirm":"oldtom"}' },
      ]);
    });

    test('invite', async ({ page }) => {
      const routes = await routeList(page, 'base', 'alice');
      await openList(page, 'people/?action=new&username=zoe&groups=lldap_admin,family');
      const sheet = page.getByRole('dialog', { name: 'Invite someone' });
      await expect(sheet).toBeVisible();
      await expect(page.locator('#nu-username')).toHaveValue('zoe');
      await expect(sheet.getByText('Filled in from a link', { exact: false })).toBeVisible();
      await expect(sheet.locator('input[name="nu-group"]:checked')).toHaveCount(1);
      await expect(sheet.locator('input[name="nu-group"][value="family"]')).toBeChecked();
      await expect(sheet.locator('input[name="nu-group"][value="lldap_admin"]')).not.toBeChecked();
      if (isPhone(page)) {
        const box = await sheet.boundingBox();
        const vp = page.viewportSize()!;
        expect(Math.round(box!.width)).toBe(vp.width);
        expect(Math.round(box!.height)).toBe(vp.height);
      }
      await checks(page);
      await sheet.locator('[data-act="invite-create"]').click();
      await expect(page).toHaveURL(`${PEOPLE_URL}people/?name=zoe`);
      expect(routes.sent).toHaveLength(1);
      expect(JSON.parse(routes.sent[0]!.body!)).toEqual({
        username: 'zoe',
        email: '',
        display_name: '',
        groups: ['family'],
        onboarding: 'invite',
      });
      expect(JSON.stringify(routes.sent)).not.toContain(CREATED_URL);
      await expect(page.evaluate(() => location.href)).resolves.not.toContain('NEWzoe');
    });

    test('import', async ({ page }) => {
      const routes = await routeList(page, 'import');
      await openList(page);
      await page
        .locator('input.pd-import-file')
        .setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
      await expect(page.getByRole('heading', { name: 'Import review: people.csv' })).toBeVisible();
      await expect(page).toHaveURL(`${PEOPLE_URL}?import=1`);
      const upload = routes.sent[0]!;
      expect(upload.method).toBe('POST');
      expect(upload.path).toBe('/api/directory/import/review');
      await expect(page.getByText('1 new · 2 changed · 1 not in file · 3 unchanged (hidden)')).toBeVisible();
      const apply = page.locator('[data-act="imp-apply"]');
      await expect(apply).toBeDisabled();
      await expect(page.locator('.pd-imp-foot [role="status"]')).toContainText('2 problems to fix first');
      if (isPhone(page)) {
        await expect(page.locator('table.pd-imp')).toHaveCount(0);
        await expect(page.locator('.pd-imp-cards > div')).toHaveCount(4);
      } else {
        // The grid scrolls inside its own wrapper.
        const wrap = page.locator('.pd-scroll');
        await expect(wrap).toHaveCSS('overflow-x', 'auto');
      }
      await checks(page);

      // Untick gina; tick frank for removal.
      const gina = page.locator('[data-on="imp-tick"][data-key="2"]');
      await gina.uncheck();
      await expect(apply).toHaveText('Apply 2 changes');
      await expect(apply).toBeEnabled();
      await page.locator('[data-on="imp-tick"][data-key="m:frank"]').check();
      await expect(apply).toHaveText('Apply 3 changes');
      await apply.click();
      const dlg = page.getByRole('dialog', { name: 'Apply also removes 1 person?' });
      await expect(dlg).toBeVisible();
      await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await dlg.getByRole('button', { name: 'Apply and remove 1' }).click();

      await expect(page.getByRole('heading', { name: 'Import applied: people.csv' })).toBeVisible();
      await expect(page.locator('#pd-inv-0')).toHaveValue(INVITE_URL);
      await expect(page.getByText('frank is in a permission group: only an admin removes him')).toBeVisible();
      await checks(page);
      const sentApply = routes.sent.filter((s) => s.path === '/api/directory/import/apply');
      expect(sentApply).toHaveLength(1);
      expect(JSON.parse(sentApply[0]!.body!).rows.map((r: { user: string }) => r.user)).toEqual([
        'zoe',
        'bob',
        'frank',
      ]);
      await page.locator('[data-act="imp-done"]').click();
      await expect(page.locator('main h1')).toHaveText('People');
      await expect(page).toHaveURL(PEOPLE_URL);
      await expect(page.locator('input[readonly]')).toHaveCount(0);
      await settle(page);
    });

    test('impersonating', async ({ page }) => {
      const routes = await routeList(page, 'impersonating');
      await openList(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();
      for (const act of ['invite-open', 'import-pick']) {
        const b = page.locator(`[data-act="${act}"]`);
        await expect(b).toBeDisabled();
        await expect(b).toHaveAttribute('title', READ_ONLY);
      }
      await expect(page.locator(isPhone(page) ? 'div[data-user="bob"]' : 'tr[data-user="bob"]')).toBeVisible();
      await checks(page);
      expect(routes.sent).toEqual([]);
    });
  });
}
