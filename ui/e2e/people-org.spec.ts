/**
 * people.<domain>'s Org chart and Setup (Plan 9d) in every project
 * ({chromium, webkit, firefox} × {phone 390×844, desktop 1440×900}) and
 * both themes, against the fixture Hub with people-org-fixtures.ts:
 * - the org chart as bob: the tree, the people alone, the loop card,
 *   Chart by, a node opens the person;
 * - no person field: alice gets Open Setup, bob the shorter text;
 * - Setup as alice: the service account, the fields and the permissions;
 *   a field saved from its row (desktop) or its Edit sheet (phone);
 * - New field: the sheet (full screen on a phone), Kind person locks
 *   Several values, Add field posts;
 * - Delete a field a rule uses: the refusal with its group linked, the
 *   dialog stays;
 * - Setup as bob and while impersonating: the note, no directory read; the
 *   org tree still opens people;
 * - the phone: fields are cards, and nothing scrolls sideways.
 * Every test asserts axe, no horizontal scroll and (the helpers' guard) no
 * console or CSP error.
 */
import type { Page } from '@playwright/test';
import { allowFailedLoad } from './apps-fixtures';
import { PEOPLE_HEADER, PEOPLE_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import { answer, onPeople, peopleFixture } from './people-fixtures';
import { IN_USE_TEXT, routeOrg } from './people-org-fixtures';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

async function open(page: Page, path: string) {
  await page.goto(PEOPLE_URL + path);
  await expect(page.getByTestId('pc-session-loading')).toHaveCount(0);
  await expect(page.locator('header').getByText(PEOPLE_HEADER, { exact: true })).toBeVisible();
}

async function checks(page: Page) {
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
}

/** Every request the page made to the people listener's directory routes (GETs too). */
function directoryReads(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.href.startsWith(PEOPLE_URL) && u.pathname.startsWith('/api/directory'))
      seen.push(`${r.method()} ${u.pathname}`);
  });
  return seen;
}

const FIELD_NAMES = ['city', 'manager', 'mentor', 'office', 'phone', 'team'];

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('org chart', async ({ page }) => {
      const routes = await routeOrg(page, 'org', 'bob');
      await open(page, 'org/');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.getByRole('heading', { level: 1, name: 'Org chart' })).toBeVisible();
      await expect(page.getByText('Who reports to whom, by the Manager field')).toBeVisible();
      const tree = page.locator('[data-panel="org"] section.pd-orgtree');
      const alice = tree.locator('li', { has: page.locator('a[data-user="alice"]') }).first();
      await expect(alice.locator('> span')).toContainText('3 reports');
      await expect(alice.locator('a[data-act="open-user"]')).toHaveText([
        'alice',
        'bob',
        'erin',
        'dana',
        'carol',
        'gina',
        'frank',
      ]);
      await expect(tree.locator('a[data-user="hugo"]')).toHaveCount(0);
      const alone = page.getByRole('region', { name: 'No manager, no reports' });
      await expect(alone.locator('a[data-act="open-user"]')).toHaveText(['zoe']);
      const loops = page.getByRole('region', { name: 'Manager loops' });
      await expect(loops).toContainText('hugo → ines → hugo');
      await expect(loops.getByText('manager loop', { exact: true })).toHaveCount(2);
      await expect(loops).toContainText('reports to ines');
      // Every node is a 44 px target.
      const box = await tree.locator('a[data-user="bob"]').boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      await checks(page);

      // Chart by: Mentor, charted in the browser.
      const chartBy = page.locator('#pd-orgfield[data-on="org-field"]');
      await expect(chartBy).toBeVisible();
      await chartBy.selectOption('mentor');
      await expect(page.getByText('Who reports to whom, by the Mentor field')).toBeVisible();
      await expect(
        tree
          .locator('li', { has: page.locator('a[data-user="dana"]') })
          .first()
          .locator('a')
      ).toHaveText(['dana', 'bob']);
      await checks(page);
      await chartBy.selectOption('manager');

      // A node opens the person.
      await tree.locator('a[data-user="bob"]').click();
      await expect(page).toHaveURL(`${PEOPLE_URL}people/?name=bob`);
      expect(routes.sent).toEqual([]);
    });

    test('no person field', async ({ page }) => {
      await routeOrg(page, 'no-fields', 'alice');
      await open(page, 'org/');
      await expect(page.getByRole('heading', { level: 2, name: 'No org chart yet' })).toBeVisible();
      await expect(page.getByText('Add a “manager” field of kind person under Setup.', { exact: false })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Open Setup' })).toHaveAttribute('href', '/setup/');
      await checks(page);
      await page.unrouteAll({ behavior: 'ignoreErrors' });

      await routeOrg(page, 'no-fields', 'bob');
      await open(page, 'org/');
      await expect(page.getByRole('heading', { level: 2, name: 'No org chart yet' })).toBeVisible();
      await expect(page.getByText('No person field yet, so there is no org chart.', { exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Open Setup' })).toHaveCount(0);
      await checks(page);
    });

    test('setup as admin', async ({ page }) => {
      const routes = await routeOrg(page, 'org', 'alice');
      await open(page, 'setup/');
      await expect(page.getByRole('heading', { level: 1, name: 'Setup' })).toBeVisible();
      await expect(page.locator('.pd-service-account')).toContainText(
        'Service account: portcullis-hub — used by the Hub to manage users and groups; it can’t sign in.'
      );
      await expect(page.locator('#pd-fields-h')).toHaveText('Fields');
      await expect(page.locator('[data-fieldrow]')).toHaveCount(FIELD_NAMES.length);
      await expect(page.locator('#pd-perms-h')).toHaveText('Permissions');
      await expect(page.locator('select[data-perm]')).toHaveCount(5);
      await expect(page.locator('#pd-perm-invite')).toHaveValue('helpers');
      await checks(page);

      if (!isPhone(page)) {
        const row = page.locator('tr[data-fieldrow="phone"]');
        const save = row.locator('[data-act="field-save"]');
        await expect(save).toBeDisabled();
        await row.getByRole('checkbox', { name: 'phone is admin-only' }).check();
        await expect(save).toBeEnabled();
        await save.click();
      } else {
        await page.locator('li[data-fieldrow="phone"]').getByRole('button', { name: 'Edit…' }).click();
        const sheet = page.getByRole('dialog', { name: 'Edit phone' });
        await expect(sheet).toBeVisible();
        await sheet.getByRole('checkbox', { name: 'Admin-only' }).check();
        await sheet.getByRole('button', { name: 'Save' }).click();
        await expect(sheet).toBeHidden();
      }
      await expect(page.getByText('Field phone saved')).toBeVisible();
      expect(routes.sent).toEqual([
        { method: 'PUT', path: '/api/directory/fields/phone', body: JSON.stringify({ admin_only: true }) },
      ]);

      // A permission: Save on change, then PUT {group}.
      await page.locator('#pd-perm-remove').selectOption('family');
      await page.locator('[data-act="perm-save"][data-perm="remove"]').click();
      await expect(page.getByText('Permission saved')).toBeVisible();
      expect(routes.sent[1]).toEqual({
        method: 'PUT',
        path: '/api/directory/permissions/remove',
        body: JSON.stringify({ group: 'family' }),
      });
      await checks(page);
    });

    test('new field', async ({ page }) => {
      const routes = await routeOrg(page, 'org', 'alice');
      await open(page, 'setup/');
      await page.locator('[data-act="field-new"]').click();
      const sheet = page.getByRole('dialog', { name: 'New field' });
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('form[data-form="new-field"]')).toBeVisible();
      if (isPhone(page)) {
        const vp = page.viewportSize()!;
        await expect.poll(async () => (await sheet.boundingBox())!.height).toBeGreaterThanOrEqual(vp.height - 1);
      }
      await sheet.locator('#nf-name').fill('boss');
      await sheet.locator('#nf-label').fill('Boss');
      const several = sheet.getByRole('checkbox', { name: 'Several values' });
      await several.check();
      await sheet.locator('#nf-kind').selectOption('person');
      await expect(several).toBeDisabled();
      await expect(several).not.toBeChecked();
      await expect(sheet.getByText('Not for a person field.')).toBeVisible();
      await expect(sheet.locator('#nf-values')).toHaveCount(0);
      await settle(page);
      await checks(page);
      await sheet.getByRole('button', { name: 'Add field' }).click();
      await expect(page.getByText('Field boss added')).toBeVisible();
      await expect(sheet).toBeHidden();
      expect(routes.sent).toEqual([
        {
          method: 'POST',
          path: '/api/directory/fields',
          body: JSON.stringify({
            name: 'boss',
            label: 'Boss',
            kind: 'person',
            multi: false,
            share_with_apps: true,
            admin_only: false,
          }),
        },
      ]);
    });

    test('delete in use', async ({ page, pageErrors }) => {
      const routes = await routeOrg(page, 'field-in-use');
      await open(page, 'setup/');
      await page.locator('[data-fieldrow="city"] [data-act="field-delete"]').click();
      const dlg = page.getByRole('dialog', { name: 'Delete the field city?' });
      await expect(dlg).toBeVisible();
      const del = dlg.locator('[data-act="field-delete"]');
      await expect(del).toBeDisabled();
      await dlg.getByRole('textbox').fill('city');
      await del.click();
      const alert = dlg.getByRole('alert');
      await expect(alert).toHaveText('city is used by the rule of users_nextcloud-family: change the rule first.');
      await expect(alert.getByRole('link', { name: 'users_nextcloud-family' })).toHaveAttribute(
        'href',
        '/groups/?name=users_nextcloud-family'
      );
      await expect(dlg).toBeVisible();
      expect(IN_USE_TEXT).not.toContain('change the rule first');
      expect(routes.sent).toEqual([
        { method: 'DELETE', path: '/api/directory/fields/city', body: JSON.stringify({ confirm: 'city' }) },
      ]);
      await checks(page);
      // The refused DELETE's own 409, as the browser logs it.
      allowFailedLoad(pageErrors, 409);
    });

    test('setup as bob', async ({ page }) => {
      const reads = directoryReads(page);
      await routeOrg(page, 'org', 'bob');
      await open(page, 'setup/');
      await expect(page.getByRole('note')).toHaveText('Setup is for administrators.');
      await settle(page);
      expect(reads).toEqual([]);
      await checks(page);
    });

    test('impersonating', async ({ page }) => {
      const reads = directoryReads(page);
      const routes = await routeOrg(page, 'impersonating');
      // Administrators can't be signed in as: Setup is the note, nothing is read.
      await open(page, 'setup/');
      await expect(page.getByRole('note')).toHaveText('Setup is for administrators.');
      await settle(page);
      expect(reads).toEqual([]);
      // The tree still opens people.
      await open(page, 'org/');
      const bob = page.locator('section.pd-orgtree a[data-user="bob"]');
      await expect(bob).toBeVisible();
      await checks(page);
      await bob.click();
      await expect(page).toHaveURL(`${PEOPLE_URL}people/?name=bob`);
      expect(routes.sent.filter((s) => s.path.startsWith('/api/directory'))).toEqual([]);
    });

    test('a deep chain never scrolls sideways', async ({ page }) => {
      await routeOrg(page, 'org', 'bob');
      // 60 people in one chain under the recorded directory (registered later: wins).
      const view = peopleFixture<{ users: { username: string; attrs: Record<string, string[]> }[] }>(
        '_api_directory_org_bob.json'
      );
      const first = view.users[0]!;
      const chain = Array.from({ length: 60 }, (_, i) => ({
        ...first,
        username: `deep${i}`,
        display_name: `Deep person number ${i}`,
        self: undefined,
        admin: undefined,
        attrs: { manager: [i ? `deep${i - 1}` : 'zoe'] },
      }));
      await page.route(onPeople('/api/directory'), (r) =>
        r.request().method() === 'GET' ? answer(r, { ...view, users: [...view.users, ...chain] }) : r.fallback()
      );
      await open(page, 'org/');
      await expect(page.locator('a[data-user="deep59"]')).toBeVisible();
      await checks(page);
    });

    test('phone', async ({ page }) => {
      test.skip(!isPhone(page), 'the phone layout');
      await routeOrg(page, 'org', 'alice');
      await open(page, 'setup/');
      await expect(page.locator('table')).toHaveCount(0);
      const cards = page.locator('li[data-fieldrow]');
      await expect(cards).toHaveCount(FIELD_NAMES.length);
      for (const n of FIELD_NAMES) {
        const card = page.locator(`li[data-fieldrow="${n}"]`);
        for (const name of ['Edit…', 'Delete…']) {
          const b = await card.getByRole('button', { name }).boundingBox();
          expect(b!.height).toBeGreaterThanOrEqual(44);
        }
      }
      const sel = await page.locator('#pd-perm-invite').boundingBox();
      const card = await page.locator('#pd-perms').boundingBox();
      expect(sel!.width).toBeGreaterThan(card!.width * 0.8);
      await checks(page);
      const sw = await page.evaluate(
        () => document.scrollingElement!.scrollWidth <= document.scrollingElement!.clientWidth
      );
      expect(sw).toBe(true);
      // The deepest org chain stops indenting after 4 levels: nothing scrolls sideways.
      await open(page, 'org/');
      await expect(page.locator('section.pd-orgtree')).toBeVisible();
      await checks(page);
    });
  });
}
