/**
 * Settings → Storage (Plan 7c) in every project ({chromium, webkit,
 * firefox} × {phone 390×844, desktop 1440×900}) and both themes, against
 * the fixture Hub with hub-settings-storage-fixtures.ts' scenarios: the
 * shared folders (cards at 390 px), the status line and the ⋯ menu;
 * adding a folder (Check path, Create it, Save); the assignment preview
 * opened from an app's folder setting (a subfolder, Apply, the progress,
 * Esc does nothing while it runs: Review Focus 2; the ok result with the
 * snapshot); a refused apply (Preview again) and a failed op (the
 * snapshot, Output: Review Focus 3); Undo last fix and Re-check identity;
 * the typed removal and a folder in use (Review Focus 4); long values on
 * the phone (Review Focus 5) and an impersonating admin (Review Focus 6).
 * The helpers' guard fails any test on a console error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad, readRecorded } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { isPhone, openSettings } from './hub-settings-fixtures';
import {
  APPLY_ERROR,
  APPLY_OUTPUT,
  ASSIGN_HASH,
  FAMILY_PHOTOS,
  LONG_PATH,
  MEDIA,
  MEALIE,
  MEALIE_LINE,
  NEW_SNAPSHOT,
  NOW,
  RECHECK_HASH,
  RECORDED_STORAGE,
  ROW_IDS,
  SCANS,
  SCANS_IN_USE,
  SETUP_CHANGED,
  SNAPSHOT,
  STATUS,
  UNDO_HASH,
  UNDO_SNAPSHOT,
  routeMealie,
  routeStorage,
  type StorageRoutes,
} from './hub-settings-storage-fixtures';
import { expectReadOnly } from './plan5-fixtures';
import { e2eFolders } from './settings-fixtures';

const READ_ONLY = 'Read-only while impersonating';
const ASSIGN_TITLE = 'Assign Mealie to Family photos';
const ASSIGN_OK_TEXT = `Verified: 0 entries differ. 1,284 entries changed, 1 use added, 0 removed. Snapshot ${NEW_SNAPSHOT} can undo it.`;

const status = (page: Page) => page.locator('[data-settings-status]');
const dialog = (page: Page, name: string | RegExp) =>
  page.getByRole('alertdialog', { name }).or(page.getByRole('dialog', { name }));
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });
const row = (page: Page, id: string) => page.locator(`#folders-root [data-fd-row="${id}"]`);
const writes = (routes: StorageRoutes) => routes.sent.filter((s) => s.path.startsWith('/api/folders'));

/** /settings/?section=storage with the folders read. */
async function openStorage(page: Page) {
  await openSettings(page, '?section=storage');
  await expect(page.locator('#folders-root #folders')).toBeVisible();
  await expect(row(page, 'scans')).toBeVisible();
}

/** A folder's ⋯ menu item (the dropdown at md and up, the bottom sheet below). */
async function menuItem(page: Page, id: string, name: string, item: string): Promise<Locator> {
  await row(page, id).getByRole('button', { name: `More actions for ${name}` }).click();
  const it = isPhone(page)
    ? page.getByRole('dialog', { name }).getByRole('button', { name: item })
    : page.getByRole('menuitem', { name: new RegExp('^' + item) });
  await expect(it).toBeVisible();
  return it;
}

/** Opens a folder dialog from the ⋯ menu. */
async function openFromMenu(page: Page, id: string, name: string, item: string, title: string): Promise<Locator> {
  await (await menuItem(page, id, name, item)).click();
  const dlg = dialog(page, title);
  await expect(dlg).toBeVisible();
  return dlg;
}

/** The element never scrolls sideways. */
async function expectFits(el: Locator) {
  const { sw, cw } = await el.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
  expect(sw, `scrollWidth ${sw} > clientWidth ${cw}`).toBeLessThanOrEqual(cw);
}

/** mealie's Settings tab: Images → Shared folder: Family photos opens the assignment preview. */
async function assignFromMealie(page: Page): Promise<Locator> {
  await page.goto(new URL(`apps/instance/?id=${MEALIE}&tab=settings`, HUB_URL).href);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await expect(page.locator('form[data-ps-form]')).toBeVisible();
  const pick = page.locator('[data-folder-pick][data-key="images"]');
  await pick.locator('[data-action="folder-change"]').click();
  await pick.getByRole('button', { name: /Shared folder: Family photos/ }).click();
  const dlg = dialog(page, ASSIGN_TITLE);
  await expect(dlg).toBeVisible();
  await expect(dlg).toHaveAttribute('id', 'folder-modal-box');
  return dlg;
}

test('the Storage recorded fixtures match their data', () => {
  for (const [name, want] of Object.entries(RECORDED_STORAGE)) expect(readRecorded(name), name).toEqual(want);
  // 3c's list, extended with the mockup's three (settings-tab.spec.ts checks it equals e2eFolders).
  expect(readRecorded('_api_folders.json')).toEqual(e2eFolders);
  expect(e2eFolders.folders).toEqual(expect.arrayContaining([FAMILY_PHOTOS, MEDIA, SCANS]));
  expect(e2eFolders.folders.map((f) => f.id)).toEqual(ROW_IDS);
  expect(LONG_PATH).toHaveLength(4096);
});

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
      await page.clock.setFixedTime(new Date(NOW));
    });

    test('storage tab', async ({ page }) => {
      const routes = await routeStorage(page, 'base');
      await openStorage(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('#folders-root [data-fd-panel] #folders')).toBeVisible();
      await expect(status(page)).toHaveText(STATUS);

      // Every folder in the recorded order: a table row at md and up, a card below.
      expect(await page.locator('#folders-root [data-fd-row]').evaluateAll((r) => r.map((e) => e.getAttribute('data-fd-row')))).toEqual(ROW_IDS);
      const fp = row(page, 'family-photos');
      for (const t of [
        'Family photos',
        'family-photos',
        'primary',
        '/srv/family-photos',
        '60001',
        'immich → Library (read/write)',
        'nextcloud-family → External storage phones (read-only)',
        '22 Dec, 04:10',
        'apply ok',
      ]) {
        await expect(fp).toContainText(t);
      }
      const media = row(page, 'media');
      for (const t of ['nas-garage', '/tank/media', '1500', 'adopted', '21 Dec, 23:02', 'partial', 'qbittorrent → Downloads incoming (read/write)']) {
        await expect(media).toContainText(t);
      }
      await expect(row(page, 'scans')).toContainText('no apps');
      await expect(row(page, 'scans')).toContainText('never');
      if (isPhone(page)) {
        await expect(page.locator('#folders-root table')).toHaveCount(0);
        await expect(media).toContainText('group 1500 (adopted) · last check 21 Dec, 23:02');
        await expect(row(page, 'scans')).toContainText('not checked');
      } else {
        await expect(fp).toContainText('Everything from the phones, sorted by Immich.');
        await expect(page.locator('#folders-root thead th')).toHaveText(['Name', 'Server', 'Path', 'Group (gid)', 'Apps', 'Last check', 'Actions']);
      }
      // Edit… stays visible on every row.
      for (const id of ROW_IDS) await expect(row(page, id).locator(`[data-fd-edit="${id}"]`)).toBeVisible();

      // The ⋯ menu: Undo last fix only where the last apply saved a snapshot.
      await menuItem(page, 'family-photos', 'Family photos', 'Re-check identity…');
      const fpUndo = page.locator('[data-fd-undo="family-photos"]');
      await expect(fpUndo).toBeVisible();
      await expect(page.locator('[data-fd-remove="family-photos"]')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(fpUndo).toBeHidden();
      await menuItem(page, 'media', 'Media', 'Re-check identity…');
      await expect(page.locator('[data-fd-undo]')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(page.locator('[data-fd-recheck="media"]')).toBeHidden();

      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('empty', async ({ page }) => {
      await routeStorage(page, 'empty');
      await openSettings(page, '?section=storage');
      await expect(page.locator('#folders-root')).toContainText('No shared folders yet');
      await expect(status(page)).toHaveText('No shared folders');
      await expect(page.locator('#folders-root [data-fd-add]')).toHaveCount(1);
      await expect(page.locator('#folders-root [data-fd-row]')).toHaveCount(0);
      await expectNoA11yViolations(page);
    });

    test('add a folder', async ({ page }) => {
      const routes = await routeStorage(page, 'missing-path');
      await openStorage(page);
      const before = routes.folderReads();
      await page.locator('#folders [data-fd-add]').click();
      const sheet = dialog(page, 'Add a shared folder');
      await expect(sheet).toBeVisible();
      await expect(sheet.locator('[data-fd-form]')).toBeVisible();
      await expect(page.locator('#fd-name')).toBeFocused();
      await page.locator('#fd-name').fill('Recipes');
      await expect(page.locator('#fd-id')).toHaveValue('recipes');
      // A ready worker: the server can be chosen.
      await expect(page.locator('#fd-server')).toBeVisible();
      await page.locator('#fd-path').fill('/srv/recipes');

      // Check path: missing, Create it asks, Create creates it.
      await sheet.locator('[data-fd-check]').click();
      await expect(sheet.locator('[data-fd-summary]')).toHaveText('missing');
      await sheet.locator('[data-fd-create]').click();
      const ask = sheet.locator('[data-fd-create-ask]');
      await expect(ask).toContainText('Create /srv/recipes on the host (an empty directory, nothing else changes)?');
      await expect(ask.locator('[data-fd-create-cancel]')).toBeVisible();
      await expectNoA11yViolations(page);
      await ask.locator('[data-fd-create-go]').click();
      await expect(sheet.locator('[data-fd-summary]')).toContainText('created · ext4');
      await expect(sheet.locator('[data-fd-create-ask]')).toHaveCount(0);

      // Save: the toast, the sheet closes, the list is read again.
      await sheet.locator('[data-fd-save]').click();
      await expect(toast(page, 'Shared folder Recipes saved.')).toBeVisible();
      await expect(sheet).toBeHidden();
      await expect(row(page, 'recipes')).toBeVisible();
      expect(routes.folderReads()).toBeGreaterThan(before);
      expect(writes(routes)).toEqual([
        { method: 'POST', path: '/api/folders/check', body: { path: '/srv/recipes', create: false, server: '' } },
        { method: 'POST', path: '/api/folders/check', body: { path: '/srv/recipes', create: true, server: '' } },
        {
          method: 'POST',
          path: '/api/folders',
          body: { id: 'recipes', name: 'Recipes', path: '/srv/recipes', description: '', create: false },
        },
      ]);
      await expectNoHorizontalScroll(page);
    });

    test("assign from an app's settings", async ({ page }) => {
      const routes = await routeMealie(page, 'base');
      const dlg = await assignFromMealie(page);
      await expect(dlg).toContainText('family-photos · /srv/family-photos');
      await expect(dlg.locator('[data-fd-actions]')).toContainText('Opened from Mealie’s Settings: Images → Shared folder.');
      expect(await dlg.locator('[data-fd-auses]').evaluateAll((r) => r.map((e) => e.getAttribute('data-fd-auses')))).toEqual([
        'immich/library',
        'nextcloud-family/external',
        'mealie/images',
      ]);
      // The preview on open; Cancel (the safe choice) has the focus.
      await expect(dlg.locator('[data-fd-plan]')).toContainText('Mealie mounts it read-only ("Images").');
      await expect(dlg.locator('[data-fd-actions] [data-fd-close]')).toBeFocused();
      await expect(dlg.locator('[data-fd-actions] [data-fd-close]')).toHaveText('Cancel');

      // A subfolder: the plan goes at once (Apply off), then the new plan.
      const apply = dlg.locator('[data-fd-apply]');
      await expect(apply).toBeEnabled();
      await dlg.locator('[data-fd-auses="mealie/images"] [data-fd-asub]').fill('recipes');
      await expect(apply).toBeDisabled();
      await expect(dlg.locator('[data-fd-plan]')).toContainText(MEALIE_LINE);
      await expect(dlg.locator('[data-fd-plan]')).toContainText('Downtime: immich, mealie stopped for about 40 s, then started.');
      await expect(dlg.locator('[data-fd-auses="mealie/images"] [data-fd-awrite]')).toBeVisible();
      await expect(apply).toBeEnabled();
      await expectNoA11yViolations(page);

      // Apply: the progress line; nothing closes it while it runs (Review Focus 2).
      routes.holdOp();
      await apply.click();
      await expect(dlg.locator('[data-fd-progress]')).toContainText('Applying…');
      await expect(dlg).toHaveAttribute('aria-busy', 'true');
      await expect(dlg.locator('[data-fd-actions] [data-fd-close]')).toBeDisabled();
      await expect(dlg.locator('[data-fd-asub]').first()).toBeDisabled();
      await page.keyboard.press('Escape');
      await page.mouse.click(5, 5);
      await expect(dlg).toBeVisible();
      await expect(dlg.locator('[data-fd-progress]')).toBeVisible();

      // The op ends: the ok result with the snapshot; it stays until closed.
      routes.opRelease();
      const result = dlg.locator('[data-fd-result="ok"]');
      await expect(result).toHaveText(ASSIGN_OK_TEXT);
      await expect(dlg.locator('[data-fd-progress]')).toHaveCount(0);
      await expect(apply).toHaveCount(0);
      await expect(dlg.locator('[data-fd-actions] [data-fd-close]')).toHaveText('Close');
      await expectNoA11yViolations(page);

      const applies = writes(routes).filter((s) => s.path.endsWith('/assign/apply'));
      expect(applies).toEqual([
        {
          method: 'POST',
          path: '/api/folders/family-photos/assign/apply',
          body: {
            plan_hash: ASSIGN_HASH,
            uses: [
              { instance: 'immich', key: 'library' },
              { instance: 'nextcloud-family', key: 'external', subpath: 'phones' },
              { instance: MEALIE, key: 'images', subpath: 'recipes' },
            ],
          },
        },
      ]);
      // The previews: on open, then once after the subfolder.
      expect(writes(routes).filter((s) => s.path.endsWith('/assign/preview')).length).toBeGreaterThanOrEqual(2);

      // Close: the panel is read again.
      const reads = routes.mealieReads();
      await dlg.locator('[data-fd-actions] [data-fd-close]').click();
      await expect(dlg).toBeHidden();
      await expect.poll(() => routes.mealieReads()).toBeGreaterThan(reads);
      await expectNoHorizontalScroll(page);
    });

    test('apply refused', async ({ page, pageErrors }) => {
      const routes = await routeMealie(page, 'apply-409');
      const dlg = await assignFromMealie(page);
      const apply = dlg.locator('[data-fd-apply]');
      await expect(apply).toBeEnabled();
      await apply.click();
      // Refused: nothing changed; the refusal inline, Preview again, never a silent retry.
      const op = dlg.locator('[data-fd-op]');
      await expect(op.getByRole('alert')).toHaveText(SETUP_CHANGED);
      await expect(apply).toBeDisabled();
      await expect(dlg.locator('[data-fd-asub]').first()).toBeEnabled();
      const previews = () => writes(routes).filter((s) => s.path.endsWith('/assign/preview')).length;
      const n = previews();
      await expectNoA11yViolations(page);
      await op.locator('[data-fd-repreview]').click();
      await expect(op.getByRole('alert')).toHaveCount(0);
      await expect(apply).toBeEnabled();
      expect(previews()).toBe(n + 1);
      expect(writes(routes).filter((s) => s.path.endsWith('/assign/apply'))).toHaveLength(1);
      await dlg.locator('[data-fd-actions] [data-fd-close]').click();
      await expect(dlg).toBeHidden();
      allowFailedLoad(pageErrors, 409);
    });

    test('apply failed', async ({ page }) => {
      const routes = await routeMealie(page, 'apply-failed');
      const dlg = await assignFromMealie(page);
      await dlg.locator('[data-fd-apply]').click();
      // Failed: rolled back, the snapshot named, the output folded (Review Focus 3).
      const res = dlg.locator('[data-fd-result="failed"]');
      await expect(res).toContainText(`apply failed: ${APPLY_ERROR}. Rolled back.`);
      await expect(res.locator('[data-fd-snapshot]')).toHaveText(`Permissions snapshot ${NEW_SNAPSHOT} was saved before anything changed.`);
      await expect(dlg.locator('[data-fd-result="ok"]')).toHaveCount(0);
      await res.getByText('Output', { exact: true }).click();
      await expect(res.locator('pre')).toHaveText(APPLY_OUTPUT);
      await expectNoA11yViolations(page);

      // Preview again in the footer: a fresh preview, Apply waits for it.
      const again = dlg.locator('[data-fd-actions] [data-fd-repreview]');
      await expect(again).toHaveText('Preview again');
      await again.click();
      await expect(res).toHaveCount(0);
      await expect(dlg.locator('[data-fd-apply]')).toBeEnabled();
      expect(writes(routes).filter((s) => s.path.endsWith('/assign/apply'))).toHaveLength(1);
      await dlg.locator('[data-fd-actions] [data-fd-close]').click();
      await expect(dlg).toBeHidden();
    });

    test('undo and re-check', async ({ page }) => {
      const routes = await routeStorage(page, 'base');
      await openStorage(page);

      // Undo last fix: the snapshot and its time, the plan, Apply, the result.
      const undo = await openFromMenu(page, 'family-photos', 'Family photos', 'Undo last fix…', 'Undo the last fix of Family photos');
      await expect(undo).toContainText(`From snapshot ${SNAPSHOT} (the apply of 22 Dec, 12:04).`);
      await expect(undo.locator('[data-fd-plan]')).toContainText('3 changed since the fix and are left alone.');
      await expect(undo.locator('[data-fd-plan]')).toContainText(`Snapshot: ${SNAPSHOT}`);
      await expect(undo.locator('[data-fd-plan]')).toContainText('No app is stopped.');
      await expectNoA11yViolations(page);
      await undo.locator('[data-fd-apply]').click();
      await expect(undo.locator('[data-fd-result="ok"]')).toHaveText(
        `Undone: 1,284 entries are back as they were before the fix; 3 changed since the fix and were left alone. Safety copy: ${UNDO_SNAPSHOT}.`
      );
      await undo.locator('[data-fd-actions] [data-fd-close]').click();
      await expect(undo).toBeHidden();

      // Re-check identity on Media: another directory, Use this directory off until the box is ticked.
      const rc = await openFromMenu(page, 'media', 'Media', 'Re-check identity…', 'Re-check the identity of Media?');
      await expect(rc).toContainText('media · /tank/media on nas-garage');
      await expect(rc).toContainText('It isn’t the directory recorded: device 52 inode 3 (recorded 48 inode 3).');
      const use = rc.getByRole('button', { name: 'Use this directory' });
      await expect(use).toBeDisabled();
      await expect(rc.locator('[data-fd-actions] [data-fd-close]')).toBeFocused();
      await expectNoA11yViolations(page);
      await rc.locator('[data-fd-recheck-confirm]').check();
      await expect(use).toBeEnabled();
      await rc.locator('[data-fd-recheck-confirm]').uncheck();
      await expect(use).toBeDisabled();
      await rc.locator('[data-fd-recheck-confirm]').check();
      await use.click();
      await expect(rc.locator('[data-fd-op]')).toHaveText('The folder’s new identity is stored.');
      await rc.locator('[data-fd-actions] [data-fd-close]').click();
      await expect(rc).toBeHidden();

      expect(writes(routes)).toEqual([
        { method: 'POST', path: '/api/folders/family-photos/undo/preview', body: {} },
        { method: 'POST', path: '/api/folders/family-photos/undo/apply', body: { plan_hash: UNDO_HASH } },
        { method: 'POST', path: '/api/folders/media/recheck/preview', body: {} },
        { method: 'POST', path: '/api/folders/media/recheck/apply', body: { plan_hash: RECHECK_HASH, confirm_different_directory: true } },
      ]);
    });

    test('remove', async ({ page }) => {
      const routes = await routeStorage(page, 'base');
      await openStorage(page);

      // Scans: Remove only once "scans" is typed.
      await (await menuItem(page, 'scans', 'Scans', 'Remove…')).click();
      const rm = dialog(page, 'Remove the shared folder Scans?');
      await expect(rm).toBeVisible();
      await expect(rm).toContainText('Only the definition goes: its files and permissions on disk stay as they are.');
      const go = rm.locator('[data-fd-del-go="scans"]');
      const input = rm.locator('#fd-del-scans');
      await expect(input).toHaveAttribute('data-fd-del-input', 'scans');
      await expect(rm.locator('[data-fd-del-cancel="scans"]')).toBeVisible();
      await expect(go).toBeDisabled();
      await input.fill('scan');
      await expect(go).toBeDisabled();
      await input.fill('scans');
      await expect(go).toBeEnabled();
      await expectNoA11yViolations(page);
      await go.click();
      await expect(toast(page, 'Shared folder scans removed.')).toBeVisible();
      await expect(rm).toBeHidden();
      await expect(row(page, 'scans')).toHaveCount(0);

      // Media (in use): the refusal and only Close; nothing is sent (Review Focus 4).
      await (await menuItem(page, 'media', 'Media', 'Remove…')).click();
      const refused = dialog(page, 'Remove the shared folder Media?');
      await expect(refused).toBeVisible();
      await expect(refused.getByRole('alert')).toHaveText(
        'Refused while apps use it: jellyfin, qbittorrent. Remove the uses in their Settings first.'
      );
      await expect(refused.locator('[data-fd-del-go], [data-fd-del-input], [data-fd-apply]')).toHaveCount(0);
      await expect(refused.locator('[data-fd-actions]').getByRole('button')).toHaveText(['Close']);
      await expectNoA11yViolations(page);
      await refused.locator('[data-fd-actions] [data-fd-close]').click();
      await expect(refused).toBeHidden();

      expect(writes(routes)).toEqual([{ method: 'DELETE', path: '/api/folders/scans', body: null }]);
    });

    test('remove refused in use', async ({ page, pageErrors }) => {
      await routeStorage(page, 'in-use');
      await openStorage(page);
      await (await menuItem(page, 'scans', 'Scans', 'Remove…')).click();
      const rm = dialog(page, 'Remove the shared folder Scans?');
      await rm.locator('#fd-del-scans').fill('scans');
      await rm.locator('[data-fd-del-go="scans"]').click();
      // The refusal stays in the dialog, its user linked.
      const res = rm.locator('[data-fd-del-result]');
      await expect(res.getByRole('alert')).toContainText(SCANS_IN_USE);
      await expect(res.getByRole('link', { name: 'paperless' })).toHaveAttribute('href', /\/apps\/instance\/\?id=paperless/);
      await expect(rm).toBeVisible();
      await expect(toast(page, 'removed')).toHaveCount(0);
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 409);
    });

    test('long values on the phone', async ({ page }) => {
      test.skip(!isPhone(page), 'the 390 px check');
      await routeStorage(page, 'long');
      await openStorage(page);
      const card = row(page, 'family-photos');
      await expect(card).toContainText(LONG_PATH);
      for (const id of ROW_IDS) await expectFits(row(page, id));
      await expectNoHorizontalScroll(page);

      // The sheet.
      await card.locator('[data-fd-edit="family-photos"]').click();
      const sheet = dialog(page, 'Edit shared folder');
      await expect(page.locator('#fd-path')).toHaveValue(LONG_PATH);
      await expectFits(sheet);
      await expectNoHorizontalScroll(page);
      await sheet.locator('[data-fd-close]').click();
      await expect(sheet).toBeHidden();

      // The dialog.
      const undo = await openFromMenu(page, 'family-photos', 'Family photos', 'Undo last fix…', 'Undo the last fix of Family photos');
      await expect(undo).toContainText(LONG_PATH);
      await expect(undo.locator('[data-fd-plan]')).toContainText('Snapshot:');
      await expectFits(undo);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('impersonating', async ({ page }) => {
      const routes = await routeStorage(page, 'impersonating');
      await openStorage(page);

      // Add and Remove… are off with the reason.
      await expectReadOnly(page.locator('#folders [data-fd-add]'));
      const remove = await menuItem(page, 'scans', 'Scans', 'Remove…');
      if (isPhone(page)) await expectReadOnly(remove);
      else {
        await expect(remove).toHaveAttribute('aria-disabled', 'true');
        await expect(remove).toContainText(READ_ONLY);
      }
      await page.keyboard.press('Escape');
      await expect(remove).toBeHidden();

      // Edit opens read only; Check path still works.
      await row(page, 'family-photos').locator('[data-fd-edit="family-photos"]').click();
      const sheet = dialog(page, 'Edit shared folder');
      await expect(sheet).toBeVisible();
      await expect(page.locator('#fd-name')).toHaveAttribute('readonly', '');
      await expect(page.locator('#fd-path')).toHaveAttribute('readonly', '');
      await expectReadOnly(sheet.locator('[data-fd-save]'));
      await sheet.locator('[data-fd-check]').click();
      await expect(sheet.locator('[data-fd-summary]')).toContainText('exists · ext4');
      await sheet.locator('[data-fd-close]').click();
      await expect(sheet).toBeHidden();

      // Undo's and Re-check's previews still work; their Apply doesn't.
      const undo = await openFromMenu(page, 'family-photos', 'Family photos', 'Undo last fix…', 'Undo the last fix of Family photos');
      await expect(undo.locator('[data-fd-plan]')).toContainText(`Snapshot: ${SNAPSHOT}`);
      await expectReadOnly(undo.locator('[data-fd-apply]'));
      await undo.locator('[data-fd-actions] [data-fd-close]').click();
      await expect(undo).toBeHidden();
      const rc = await openFromMenu(page, 'media', 'Media', 'Re-check identity…', 'Re-check the identity of Media?');
      await rc.locator('[data-fd-recheck-confirm]').check();
      await expectReadOnly(rc.getByRole('button', { name: 'Use this directory' }));
      await rc.locator('[data-fd-actions] [data-fd-close]').click();
      await expect(rc).toBeHidden();

      // Only reads went out (Check path and the previews are POSTs that change nothing).
      expect(routes.sent.map((s) => s.path)).toEqual([
        '/api/folders/check',
        '/api/folders/family-photos/undo/preview',
        '/api/folders/media/recheck/preview',
      ]);
      // The pointer off the banner (its Stop's hover tint is the shell's, not this section's).
      await page.mouse.move(5, (page.viewportSize()?.height ?? 800) - 5);
      await expectNoA11yViolations(page);
    });
  });
}
