/**
 * The setup form and the delete dialog (Plan 3d) in every project
 * ({chromium, webkit, firefox} × {phone 390×844, desktop 1440×900}) and
 * both themes, against the fixture Hub with the scenarios of
 * setup-fixtures.ts: Marketplace → Install… → the form (a bottom sheet on
 * the phone) → Start → the progress sheet with per-image lines → Stop
 * asks, Keep going focused; the mockup's four refusals, each next to its
 * field with every value kept; a double Start sending one POST (Review
 * Focus 1); Save without starting; the typed delete with the opt-in
 * "Delete without a backup" row, its sheet and the result page; the
 * retry wording; the old #apps/<id>/delete link; and impersonation
 * (Review Focus 6). The helpers' guard fails any test on a console error
 * or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad, readRecorded } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import { FAMILY, FAMILY_NAME, RECORDED_SETUP, REFUSALS, TEAM, TEAM_LABEL, routeSetup } from './setup-fixtures';

const READ_ONLY = 'Read-only while impersonating';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

async function openMarketplace(page: Page) {
  await page.goto(new URL('apps/marketplace/', HUB_URL).href);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await expect(page.locator('#mkt-root [data-mkt-card]').first()).toBeVisible();
}

async function openPage(page: Page, id = FAMILY) {
  await page.goto(new URL(`apps/instance/?id=${id}`, HUB_URL).href);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await expect(page.locator('[data-page-head] h1')).toBeVisible();
}

const setupForm = (page: Page) => page.locator('#inst-modal');
/** The progress sheet (the dialog with the sheet's footer). */
const sheetOf = (page: Page) => page.locator('#op-panel');

/** Opens the setup form from a Marketplace card's button (Install… or Add instance). */
async function openSetup(page: Page, button: string) {
  await openMarketplace(page);
  await page.locator(`#mkt-root ${button}`).click();
  const form = setupForm(page);
  await expect(form).toBeVisible();
  await expect(page.locator('#setup-label')).toBeFocused();
  return form;
}

/** Add instance of Nextcloud, labelled Team (the id derives as nextcloud-team, the hosts fill in). */
async function openTeam(page: Page) {
  const form = await openSetup(page, '[data-add-instance=nextcloud]');
  await expect(form).toContainText('Set up Nextcloud (another instance)');
  await page.locator('#setup-label').fill(TEAM_LABEL);
  await expect(page.locator('#setup-id')).toHaveValue(TEAM);
  await expect(page.locator('#setup-sub-web')).toHaveValue(/cloud-team/);
  return form;
}

/** The form fills the screen from the bottom on the phone, sits centred at desktop size (once it slid in). */
async function expectFormSide(page: Page, form: Locator) {
  const vp = page.viewportSize()!;
  await expect
    .poll(async () => {
      const b = await form.boundingBox();
      if (!b) return 'none';
      if (isPhone(page)) return Math.round(b.y + b.height) === vp.height && Math.round(b.x) === 0 ? 'bottom' : 'moving';
      return b.x > 0 && Math.round(b.x + b.width) < vp.width ? 'centre' : 'moving';
    })
    .toBe(isPhone(page) ? 'bottom' : 'centre');
}

/** A write control: disabled, and described by a "Read-only while impersonating" line. */
async function expectReadOnly(control: Locator) {
  await expect(control).toBeDisabled();
  const ids = ((await control.getAttribute('aria-describedby')) || '').split(/\s+/).filter(Boolean);
  const reasons = await control.page().evaluate((list) => list.map((id) => document.getElementById(id)?.textContent || ''), ids);
  expect(reasons, 'the read-only reason it points at').toContain(READ_ONLY);
}

test('the recorded answers are the shared fixtures', () => {
  for (const [name, want] of Object.entries(RECORDED_SETUP)) expect(readRecorded(name), name).toEqual(want);
});

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('setup: Install… → the form → Start → the sheet with per-image lines → Stop asks', async ({ page }) => {
      const routes = await routeSetup(page, 'setup-running');
      const form = await openSetup(page, '[data-install=kanboard]');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expectFormSide(page, form);
      await expect(form).toContainText('Set up Kanboard');
      // The first instance keeps the app's id: read-only, and said why.
      await expect(page.locator('#setup-id')).toHaveValue('kanboard');
      await expect(page.locator('#setup-id')).toHaveAttribute('readonly', '');
      await expect(form).toContainText("The first instance of Kanboard keeps the app's id.");
      await expect(page.locator('#setup-sub-kanboard')).toHaveValue(/kanboard/);
      await expect(form).toContainText('Nothing starts until you press Start.');
      // Phone: the footer stacked, Start on top.
      const start = page.locator('[data-setup-go=start]');
      const save = page.locator('[data-setup-go=save]');
      if (isPhone(page)) {
        const [a, b] = [await start.boundingBox(), await save.boundingBox()];
        expect(a!.y).toBeLessThan(b!.y);
        expect(Math.round(a!.width)).toBe(Math.round(b!.width));
      }
      await expectNoA11yViolations(page);
      await expectNoHorizontalScroll(page);

      await page.locator('#setup-label').fill('Chores');
      await start.click();
      await expect(form).toBeHidden();
      const sheet = sheetOf(page);
      await expect(sheet).toBeVisible();
      await expect(page.locator('#opp-title')).toHaveText(/^Setting up /);
      const images = sheet.locator('[data-opp-step="enable:images"] [data-opp-image]');
      await expect(images).toHaveCount(3);
      await expect(images.nth(0)).toContainText('docker.io/library/nextcloud:30-apache');
      await expect(images.nth(0)).toContainText('402 of 660 MB');
      await expect(images.nth(1)).toContainText('done');
      await expect(images.nth(2)).toContainText('waiting');
      expect(routes.creates()).toBe(1);
      const post = routes.sent.find((s) => s.method === 'POST' && s.path === '/api/instances');
      expect(post?.body).toMatchObject({ template: 'kanboard', label: 'Chores' });
      await expectNoA11yViolations(page);
      await expectNoHorizontalScroll(page);

      // Stop asks inline; the safe choice has the focus.
      await sheet.locator('[data-opp-stop]').click();
      await expect(page.locator('#opp-confirm-q')).toContainText('and undo what it did?');
      await expect(sheet.locator('[data-opp-stop-cancel]')).toBeFocused();
      await expect(sheet.locator('[data-opp-stop-go]')).toBeVisible();
      await expectNoA11yViolations(page);
      await sheet.locator('[data-opp-stop-cancel]').click();
      await expect(sheet.locator('[data-opp-stop]')).toBeFocused();
      // Nothing was stopped.
      expect(routes.sent.filter((s) => s.path.endsWith('/stop'))).toEqual([]);
    });

    test('refusals: each lands next to its field, every value kept', async ({ page, pageErrors }) => {
      await routeSetup(page, 'refusals');
      const form = await openTeam(page);
      const office = await page.locator('#setup-sub-office').inputValue();
      for (const ref of REFUSALS) {
        await page.locator('[data-setup-go=start]').click();
        const slot = form.locator(`[data-setup-err="${ref.slot}"]`);
        await expect(slot).toBeVisible();
        await expect(slot).toHaveAttribute('role', 'alert');
        await expect(slot).toContainText(ref.body.error);
        await expect(slot).toBeFocused();
        // Only this refusal shows; nothing typed is lost.
        await expect(form.locator('[data-setup-err]:visible')).toHaveCount(1);
        await expect(page.locator('#setup-label')).toHaveValue(TEAM_LABEL);
        await expect(page.locator('#setup-id')).toHaveValue(TEAM);
        await expect(page.locator('#setup-sub-office')).toHaveValue(office);
        await expect(page.locator('[data-setup-go=start]')).toBeEnabled();
      }
      await expect(form.locator('[data-setup-err=general]')).toContainText('Not created: the template source is syncing');
      await expectNoA11yViolations(page);
      await expectNoHorizontalScroll(page);
      // Editing a field clears its error: the label clears the label slot, the general one stays until the next Start.
      await page.locator('#setup-label').fill('Team two');
      await expect(page.locator('#setup-id')).toHaveValue('nextcloud-team-two');
      allowFailedLoad(pageErrors, 409);
      allowFailedLoad(pageErrors, 400);
    });

    test('double Start sends one POST', async ({ page }) => {
      const routes = await routeSetup(page, 'setup-running');
      await openSetup(page, '[data-install=kanboard]');
      await page.locator('#setup-label').fill('Chores');
      await page.locator('[data-setup-go=start]').dblclick();
      await expect(sheetOf(page)).toBeVisible();
      await expect(setupForm(page)).toBeHidden();
      await page.waitForTimeout(500);
      expect(routes.creates()).toBe(1);
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('Save without starting: created, never enabled', async ({ page }) => {
      const routes = await routeSetup(page, 'add-instance');
      await openTeam(page);
      await page.locator('[data-setup-go=save]').click();
      await expect(sheetOf(page)).toBeVisible();
      await page.waitForURL((u) => u.pathname === '/apps/instance/' && u.searchParams.get('id') === TEAM);
      await expect(page.getByText('Created. Not started.')).toBeVisible();
      expect(routes.sent.filter((s) => s.path === '/api/templates/enable')).toEqual([]);
      expect(routes.creates()).toBe(1);
      await sheetOf(page).locator('[data-opp-close]').click();
      await expect(sheetOf(page)).toBeHidden();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('delete: typed id, the no-backup row, the sheet, the result page', async ({ page }) => {
      const routes = await routeSetup(page, 'delete');
      await openPage(page);
      await page.getByRole('button', { name: `More actions for ${FAMILY_NAME}` }).click();
      await page.getByRole('menuitem', { name: /Delete instance…/ }).click();
      const dialog = page.getByRole('dialog', { name: `Delete ${FAMILY_NAME}?` });
      await expect(dialog).toBeVisible();
      const approve = dialog.locator('#cf-approve');
      const typed = dialog.locator('#cf-typed');
      await expect(typed).toHaveAttribute('data-inst-del-confirm', '');
      await expect(approve).toHaveAttribute('data-inst-delete', '1');
      await expect(approve).toHaveText(`Back up and delete ${FAMILY}`);
      await expect(approve).toBeDisabled();
      await typed.fill(FAMILY.slice(0, -1));
      await expect(approve).toBeDisabled();
      await typed.fill(FAMILY.toUpperCase());
      await expect(approve).toBeDisabled();
      await typed.fill(FAMILY);
      await expect(approve).toBeEnabled();
      await expectNoA11yViolations(page);
      await expectNoHorizontalScroll(page);

      // The opt-in row: off by default; ticked, the label and the note change.
      const box = dialog.locator('[data-inst-del-nobackup]');
      await expect(box).not.toBeChecked();
      await expect(dialog.locator('[data-inst-del-nobackup-warn]')).toHaveCount(0);
      await box.check();
      await expect(approve).toHaveText(`Delete ${FAMILY} without a backup`);
      await expect(dialog.locator('[data-inst-del-nobackup-warn]')).toContainText('is gone for good');
      await expectNoA11yViolations(page);
      await approve.click();
      await expect(dialog).toBeHidden();
      expect(routes.sent.filter((s) => s.method === 'DELETE')).toEqual([
        { method: 'DELETE', path: `/api/instances/${FAMILY}`, body: { confirm: FAMILY, backup: false } },
      ]);

      // The sheet follows the delete; once it ended, the page says what happened.
      const sheet = sheetOf(page);
      await expect(sheet).toBeVisible();
      await expect(page.locator('#opp-title')).toContainText(FAMILY_NAME);
      const result = page.locator('#inst-del-result');
      await expect(result).toContainText(`Deleted ${FAMILY_NAME} (${FAMILY}).`, { timeout: 15_000 });
      await expect(result).toContainText('No backup was taken (as you chose): its data is gone for good.');
      await expect(result).toContainText('Group users_nextcloud-family is kept');
      await sheet.locator('[data-opp-close]').click();
      await expect(sheet).toBeHidden();
      const back = result.getByRole('link', { name: 'Back to Apps' });
      await expect(back).toBeVisible();
      expect((await back.boundingBox())!.height, 'a 44 px touch target').toBeGreaterThanOrEqual(44);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('a delete stopped part-way: the retry wording', async ({ page }) => {
      await routeSetup(page, 'delete-retry');
      await openPage(page);
      await page.locator('[data-inst-notice=deleting] [data-page-tab-go=delete]').click();
      const dialog = page.getByRole('dialog', { name: `Delete ${FAMILY_NAME}?` });
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('[data-inst-del-retry]')).toContainText('A previous delete stopped part-way');
      await expect(dialog.locator('[data-cf-option]')).toContainText('Continue without a backup');
      await expect(dialog.locator('[data-inst-del-nobackup]')).not.toBeChecked();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
    });

    test('old hash #apps/nextcloud-family/delete opens the dialog', async ({ page }) => {
      const routes = await routeSetup(page, 'delete');
      await page.goto(HUB_URL);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#apps/${FAMILY}/delete`);
      await page.waitForURL((u) => u.pathname === '/apps/instance/' && u.searchParams.get('tab') === 'delete');
      const dialog = page.getByRole('dialog', { name: `Delete ${FAMILY_NAME}?` });
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('#cf-approve')).toBeDisabled();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
      expect(routes.sent).toEqual([]);
    });

    test('impersonating: Install…, Add instance, Delete and Stop are read-only; the sheet and Close work', async ({ page }) => {
      const routes = await routeSetup(page, 'impersonating');
      await openMarketplace(page);
      await expectReadOnly(page.locator('#mkt-root [data-install=kanboard]'));
      await expectReadOnly(page.locator('#mkt-root [data-add-instance=nextcloud]'));
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // The instance page: Delete instance… (menu and danger zone) is read-only.
      await openPage(page);
      await expectReadOnly(page.locator('[data-overview-card=danger-zone] [data-page-tab-go=delete]'));
      await page.getByRole('button', { name: `More actions for ${FAMILY_NAME}` }).click();
      const item = page.getByRole('menuitem', { name: /Delete instance…/ });
      await expect(item).toHaveAttribute('data-disabled', '');
      await expect(item).toContainText(READ_ONLY);
      await page.keyboard.press('Escape');

      // The restart's sheet opens and reads; Stop is read-only; Close works.
      await page.getByRole('button', { name: /show progress/i }).first().click();
      const sheet = sheetOf(page);
      await expect(sheet).toBeVisible();
      await expectReadOnly(sheet.locator('[data-opp-stop]'));
      await expectNoA11yViolations(page);
      await sheet.locator('[data-opp-close]').click();
      await expect(sheet).toBeHidden();

      // A delete stopped part-way: the notice's Delete opens the dialog to read; its approve stays read-only.
      await openPage(page, 'immich');
      await page.locator('[data-inst-notice=deleting] [data-page-tab-go=delete]').click();
      const del = page.getByRole('dialog', { name: 'Delete immich?' });
      await expect(del).toBeVisible();
      await del.locator('#cf-typed').fill('immich');
      await expectReadOnly(del.locator('#cf-approve'));
      await expectNoHorizontalScroll(page);
      await del.getByRole('button', { name: 'Cancel' }).click();
      await expect(del).toBeHidden();
      expect(routes.sent).toEqual([]);
    });
  });
}
