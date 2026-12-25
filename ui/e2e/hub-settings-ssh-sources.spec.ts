/**
 * Settings → SSH and Settings → Template sources (Plan 7g) in every
 * project ({chromium, webkit, firefox} × {phone 390×844, desktop
 * 1440×900}) and both themes, against the fixture Hub with
 * hub-settings-ssh-sources-fixtures.ts' scenarios: the SSH card, its
 * status line and Copy; switching SSH on through the fresh sign-in
 * (Review Focus 5); the sources table (cards on a phone), the last sync
 * and the missing apps; the old #settings/sources hash; Add, a slow Sync
 * all (Review Focus 3) and Remove; the mail provider's source refused
 * (Review Focus 2); no sources and no sync (Review Focus 4); long values
 * at 390 px; and an impersonating admin (Review Focus 6). The helpers'
 * guard fails any test on a console error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad, readRecorded } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import { isPhone, openSettings } from './hub-settings-fixtures';
import { READ_ONLY, expectReadOnly } from './plan5-fixtures';
import {
  DEFAULT_URL,
  FRESH_CODE,
  LONG_CA_KEY,
  LONG_URL,
  MAIL_IN_USE,
  MINE_ERROR,
  MINE_URL,
  NOW,
  RECORDED_SOURCES,
  RECORDED_SSH,
  routeSSHSources,
} from './hub-settings-ssh-sources-fixtures';

const sshRoot = (page: Page) => page.locator('#ssh-settings-root');
const srcRoot = (page: Page) => page.locator('[data-sources-root]');
const status = (page: Page) => page.locator('[data-settings-status]');
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });
const row = (page: Page, name: string) => srcRoot(page).locator(`[data-name="${name}"]`);
const writes = (sent: { method: string; path: string; body: unknown }[]) => sent.map((s) => `${s.method} ${s.path}`);

/** The two summaries the recorded sync draws (the Hub's Europe/Rome: 06:00 UTC is 07:00). */
const RECORDED_SUMMARY =
  'Last sync (start-up): incomplete · 22 Dec, 07:00 · portcullis updated to 3f4edb3e1a2c; my-templates kept the previous version.';
const MISSING = 'Enabled apps without a valid template (denied until fixed): recipes.';

/** /settings/?section=ssh with the card drawn. */
async function openSSH(page: Page) {
  await openSettings(page, '?section=ssh');
  await expect(sshRoot(page).locator('#ssh')).toBeVisible();
  await expect(sshRoot(page).locator('[data-ssh-enabled]')).toBeVisible();
}

/** /settings/?section=sources with the list and the last sync drawn. */
async function openSources(page: Page) {
  await openSettings(page, '?section=sources');
  await expect(srcRoot(page).locator('#sources-list')).toBeVisible();
  await expect(srcRoot(page).locator('#source-sync-status')).toBeVisible();
}

/** The element's box never scrolls sideways. */
async function expectFits(el: Locator) {
  const { sw, cw } = await el.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
  expect(sw, `scrollWidth ${sw} > clientWidth ${cw}`).toBeLessThanOrEqual(cw);
}

/**
 * axe once the colour transitions running now have ended: a Badge's
 * transition-colors measured mid-way reads as low contrast (seen once in
 * 48 runs on chromium-phone light, right after a navigation).
 */
async function a11y(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished.catch(() => undefined))
    )
  );
  await expectNoA11yViolations(page);
}

/** A click that opens the fresh sign-in popup from the click itself; the popup posts the code back and closes. */
async function clickFresh(page: Page, control: Locator) {
  const [popup] = await Promise.all([page.waitForEvent('popup'), control.click()]);
  await expect.poll(() => popup.isClosed()).toBe(true);
}

test('the SSH and sources recorded fixtures match their data', () => {
  for (const [name, want] of Object.entries(RECORDED_SOURCES)) expect(readRecorded(name), name).toEqual(want);
  // Plan 6's file, reused: one key of each, SSH on.
  expect(RECORDED_SSH.enabled).toBe(true);
  expect(RECORDED_SSH.user_cas).toHaveLength(1);
  expect(RECORDED_SSH.host_cas).toHaveLength(1);
  expect(LONG_CA_KEY).toHaveLength(700);
  expect(LONG_URL).toHaveLength(120);
});

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
      await page.clock.setFixedTime(new Date(NOW));
    });

    test('ssh tab', async ({ page, browserName, context }) => {
      if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: HUB_URL });
      const routes = await routeSSHSources(page, 'base');
      await openSSH(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const card = sshRoot(page).locator('#ssh');
      await expect(status(page)).toHaveText('SSH access is on · certificates last 8 h by default');
      await expect(card.locator('[data-ssh-enabled]')).toBeChecked();
      await expect(card).toContainText('SSH access is on');
      await expect(card.getByLabel('Default certificate lifetime')).toHaveValue('8');
      await expect(card.locator('[data-ssh-problems]')).toHaveText(RECORDED_SSH.problems![0]!);
      await expect(card.getByRole('link', { name: 'Access → SSH access' })).toHaveAttribute('href', /\/access\/\?section=ssh$/);
      await expect(card.locator('[data-card-changes]')).toHaveText('No changes');
      await expect(card.getByText(RECORDED_SSH.user_cas![0]!, { exact: true })).toBeVisible();
      await expect(card.getByText(RECORDED_SSH.host_cas![0]!, { exact: true })).toBeVisible();
      await expect(card.getByText('not ready')).toBeVisible();

      // Copy: the exact user CA key (Chromium reads the clipboard back; the others say "Copied.").
      const copy = card.getByRole('button', { name: 'Copy the user CA public key 1' });
      await copy.click();
      await expect(copy.locator('xpath=ancestor::li[1]').getByRole('status')).toHaveText('Copied.');
      if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(RECORDED_SSH.user_cas![0]);

      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await a11y(page);
    });

    test('ssh switch on', async ({ page, pageErrors }) => {
      const routes = await routeSSHSources(page, 'ssh-fresh');
      await openSSH(page);
      const card = sshRoot(page).locator('#ssh');
      const sw = card.locator('[data-ssh-enabled]');
      await expect(status(page)).toHaveText('SSH access is off');
      await expect(sw).not.toBeChecked();
      await expect(card).toContainText('SSH access is off');

      // Switch on, Save: no proof yet; the refusal is the inline note, the draft kept.
      await sw.check();
      await expect(card.locator('[data-card-changes]')).toHaveText('SSH access switched on');
      await card.getByRole('button', { name: /^Save/ }).click();
      const note = card.locator('[role="status"] [data-ssh-fresh]');
      await expect(note).toContainText('Turning SSH access on needs a fresh sign-in.');
      await expect(sw).toBeChecked();
      await expect(card.locator('[data-card-changes]')).toHaveText('SSH access switched on');
      expect(routes.authorizes).toEqual([]);
      await expectNoHorizontalScroll(page);
      await a11y(page);

      // Confirm with a fresh sign-in: the sign-in page opens from the click, then the same PUT with the proof.
      await clickFresh(page, note.getByRole('button', { name: 'Confirm with a fresh sign-in' }));
      await expect(toast(page, 'SSH settings saved.')).toBeVisible();
      await expect(note).toHaveCount(0);
      await expect(status(page)).toHaveText('SSH access is on · certificates last 8 h by default');
      await expect(card.locator('[data-card-changes]')).toHaveText('No changes');
      expect(routes.authorizes).toHaveLength(1);
      const puts = routes.sent.filter((s) => s.path === '/api/ssh/settings');
      expect(puts).toHaveLength(2);
      expect(puts[0]!.body).toEqual({ enabled: true, default_ttl_hours: 8 });
      expect(puts[1]!.body).toMatchObject({ enabled: true, default_ttl_hours: 8, code: FRESH_CODE });
      allowFailedLoad(pageErrors, 403);
    });

    test('sources tab', async ({ page }) => {
      const routes = await routeSSHSources(page, 'base');
      await openSources(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(status(page)).toHaveText('2 template sources · last sync 22 Dec, 07:00: incomplete');

      // Both rows: a table at md and up, stacked cards below.
      if (isPhone(page)) await expect(srcRoot(page).locator('table')).toHaveCount(0);
      else await expect(srcRoot(page).locator('thead th')).toHaveText(['Source', 'Git URL', 'Last sync', 'Actions']);
      const def = row(page, 'portcullis');
      await expect(def).toContainText('portcullis');
      await expect(def).toContainText('default');
      await expect(def).toContainText(DEFAULT_URL);
      await expect(def).toContainText('updated to 3f4edb3e1a2c');
      await expect(def.locator('[data-src-remove]')).toHaveCount(0);
      const mine = row(page, 'my-templates');
      await expect(mine).toContainText(MINE_URL);
      await expect(mine).toContainText('credentials stay on the Hub');
      await expect(mine).toContainText('kept the previous version');
      await expect(mine).toContainText(MINE_ERROR);
      await expect(mine.locator('[data-src-remove="my-templates"]')).toBeVisible();
      // The URL is only text, never a link.
      await expect(srcRoot(page).locator('#sources-list a')).toHaveCount(0);

      // The last sync and the missing apps.
      await expect(srcRoot(page).locator('[data-src-summary]')).toHaveText(RECORDED_SUMMARY);
      await expect(srcRoot(page).locator('[data-src-state]')).toHaveText('incomplete');
      await expect(srcRoot(page).locator('[data-src-missing]')).toHaveText(MISSING);

      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await a11y(page);

      // The old #settings/sources link lands here.
      await settle(page);
      await page.goto(HUB_URL);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#settings/sources`);
      await page.waitForURL(`${HUB_URL}settings/?section=sources`);
      await expect(srcRoot(page).locator('#sources-list')).toBeVisible();
      await settle(page);
    });

    test('add, sync and remove', async ({ page }) => {
      const routes = await routeSSHSources(page, 'sync-slow');
      await openSources(page);
      const name = srcRoot(page).locator('#source-name');
      const url = srcRoot(page).locator('#source-url');
      const otherURL = 'https://git.example.org/me/other.git';

      // Add my-other: the toast (its name, never the URL), the fields emptied, the new row.
      await name.fill('my-other');
      await url.fill(otherURL);
      await srcRoot(page).locator('[data-src-add]').click();
      await expect(toast(page, 'Source "my-other" added')).toBeVisible();
      await expect(toast(page, otherURL)).toHaveCount(0);
      await expect(name).toHaveValue('');
      await expect(url).toHaveValue('');
      await expect(row(page, 'my-other')).toContainText(otherURL);
      await expect(row(page, 'my-other')).toContainText('—');
      await expect(status(page)).toHaveText('3 template sources · last sync 22 Dec, 07:00: incomplete');
      expect(page.url()).not.toContain('other.git');
      expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toContain(
        'other.git'
      );
      expect(routes.sent.filter((s) => s.path === '/api/sources/add').map((s) => s.body)).toEqual([{ name: 'my-other', url: otherURL }]);

      // Sync all: busy and off while the POST runs (minutes), the status running…; then the toast.
      const sync = srcRoot(page).locator('[data-src-sync]');
      await sync.click();
      await expect(sync).toHaveText('Syncing…');
      await expect(sync).toBeDisabled();
      await expect(sync).toHaveAttribute('aria-busy', 'true');
      await expect(srcRoot(page).locator('[data-src-state]')).toHaveText('running…');
      await sync.click({ force: true });
      expect(routes.sent.filter((s) => s.path === '/api/sources/sync')).toHaveLength(1);
      routes.releaseSync();
      await expect(toast(page, 'All sources synced')).toBeVisible();
      await expect(sync).toHaveText('Sync all sources');
      await expect(sync).toBeEnabled();
      await expect(srcRoot(page).locator('[data-src-state]')).toHaveText('ok');
      await expect(srcRoot(page).locator('[data-src-missing]')).toHaveCount(0);
      await expect(srcRoot(page).locator('[data-src-sync-error]')).toHaveCount(0);
      await expect(status(page)).toHaveText('3 template sources · last sync 24 Dec, 13:00: ok');

      // Remove… on my-templates: the apps it disables, Cancel focused; Cancel sends nothing.
      await row(page, 'my-templates').locator('[data-src-remove="my-templates"]').click();
      const dlg = page.getByRole('dialog', { name: 'Remove the source my-templates?' });
      await expect(dlg).toBeVisible();
      await expect(dlg).toContainText('Apps from this source are disabled: recipes, wiki-team. Their data stays.');
      await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await a11y(page);
      await dlg.getByRole('button', { name: 'Cancel' }).click();
      await expect(dlg).toHaveCount(0);
      expect(routes.sent.filter((s) => s.path === '/api/sources/remove')).toEqual([]);

      // Again, and Remove: the toast, the row gone.
      await row(page, 'my-templates').locator('[data-src-remove="my-templates"]').click();
      await expect(dlg).toBeVisible();
      await dlg.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(toast(page, 'Source "my-templates" removed')).toBeVisible();
      await expect(dlg).toHaveCount(0);
      await expect(row(page, 'my-templates')).toHaveCount(0);

      expect(writes(routes.sent)).toEqual(['POST /api/sources/add', 'POST /api/sources/sync', 'POST /api/sources/remove']);
      expect(routes.sent[2]!.body).toEqual({ name: 'my-templates' });
      await expectNoHorizontalScroll(page);
    });

    test('a credentialed URL leaves no trace', async ({ page }) => {
      const consoleLines: string[] = [];
      page.on('console', (m) => consoleLines.push(m.text()));
      const routes = await routeSSHSources(page, 'base');
      await openSources(page);
      const secret = 'tok-7g-secret';
      const typed = `https://bob:${secret}@git.example.org/me/t.git`;
      await srcRoot(page).locator('#source-name').fill('my-private');
      await srcRoot(page).locator('#source-url').fill(typed);
      await srcRoot(page).locator('[data-src-add]').click();
      await expect(toast(page, 'Source "my-private" added')).toBeVisible();
      await expect(srcRoot(page).locator('#source-url')).toHaveValue('');
      // The row shows the Hub's cleaned URL only.
      await expect(row(page, 'my-private')).toContainText('https://git.example.org/me/t.git');
      // The typed URL went to the Hub once, and nowhere else: the DOM, storage, the page URL, the console.
      expect(routes.sent.filter((s) => s.path === '/api/sources/add').map((s) => s.body)).toEqual([{ name: 'my-private', url: typed }]);
      expect(await page.content()).not.toContain(secret);
      expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toContain(secret);
      expect(page.url()).not.toContain(secret);
      expect(consoleLines.filter((l) => l.includes(secret))).toEqual([]);
    });

    test('remove refused in use', async ({ page, pageErrors }) => {
      const routes = await routeSSHSources(page, 'remove-in-use');
      await openSources(page);
      await row(page, 'mail').locator('[data-src-remove="mail"]').click();
      const dlg = page.getByRole('dialog', { name: 'Remove the source mail?' });
      await expect(dlg).toContainText('Apps from this source are disabled: stalwart. Their data stays.');
      await dlg.getByRole('button', { name: 'Remove', exact: true }).click();
      // The refusal stays in the dialog, its user linked; nothing is removed.
      await expect(dlg.getByRole('alert')).toContainText(MAIL_IN_USE);
      await expect(dlg.getByRole('link', { name: /stalwart/ })).toHaveAttribute('href', /\/apps\/instance\/\?id=stalwart/);
      await expect(dlg).toBeVisible();
      await expect(toast(page, 'removed')).toHaveCount(0);
      await expect(row(page, 'mail')).toBeVisible();
      await a11y(page);
      expect(writes(routes.sent)).toEqual(['POST /api/sources/remove']);
      allowFailedLoad(pageErrors, 409);
    });

    test('empty and no sync', async ({ page }) => {
      await routeSSHSources(page, 'no-sources');
      await openSources(page);
      await expect(srcRoot(page).locator('#no-sources')).toContainText('No template sources configured.');
      await expect(srcRoot(page).locator('[data-src-remove]')).toHaveCount(0);
      await expect(status(page)).toHaveText('0 template sources · last sync 22 Dec, 07:00: incomplete');
      await a11y(page);

      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await page.context().unrouteAll({ behavior: 'ignoreErrors' });
      await routeSSHSources(page, 'no-sync');
      await openSources(page);
      await expect(srcRoot(page).locator('[data-src-summary]')).toHaveText('No sync since the Hub started.');
      await expect(srcRoot(page).locator('[data-src-state]')).toHaveCount(0);
      await expect(status(page)).toHaveText('2 template sources · no sync since the Hub started');
      for (const name of ['portcullis', 'my-templates']) {
        await expect(row(page, name)).toContainText('—');
        await expect(row(page, name)).not.toContainText('failed');
      }
      await a11y(page);
    });

    test('phone: long values', async ({ page }) => {
      test.skip(!isPhone(page), 'the 390 px check');
      await routeSSHSources(page, 'long');
      await openSSH(page);
      await expect(sshRoot(page).getByText(LONG_CA_KEY, { exact: true })).toBeVisible();
      await expectFits(sshRoot(page).locator('#ssh'));
      await expectNoHorizontalScroll(page);

      await openSources(page);
      const long = row(page, 'long-url');
      await expect(long).toContainText(LONG_URL);
      await expectFits(long);
      await expectNoHorizontalScroll(page);
      await a11y(page);
    });

    test('impersonating', async ({ page, browserName, context }) => {
      if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: HUB_URL });
      const routes = await routeSSHSources(page, 'impersonating');

      // SSH: the switch, the lifetime, Save and Discard off with the reason; Copy still works.
      await openSSH(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();
      const card = sshRoot(page).locator('#ssh');
      await expect(card).toContainText(READ_ONLY);
      await expectReadOnly(card.locator('[data-ssh-enabled]'));
      await expectReadOnly(card.getByLabel('Default certificate lifetime'));
      await expectReadOnly(card.getByRole('button', { name: /^Save/ }));
      await expectReadOnly(card.getByRole('button', { name: 'Discard' }));
      const copy = card.getByRole('button', { name: 'Copy the host CA public key 1' });
      await copy.click();
      await expect(copy.locator('xpath=ancestor::li[1]').getByRole('status')).toHaveText('Copied.');
      if (browserName === 'chromium') expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(RECORDED_SSH.host_cas![0]);
      await a11y(page);

      // Sources: Name, Git URL, Add, Sync all and Remove… off with the reason; the list and the last sync stay.
      await openSources(page);
      await expect(row(page, 'my-templates')).toContainText(MINE_URL);
      await expect(srcRoot(page).locator('[data-src-summary]')).toHaveText(RECORDED_SUMMARY);
      await expectReadOnly(srcRoot(page).locator('#source-name'));
      await expectReadOnly(srcRoot(page).locator('#source-url'));
      await expectReadOnly(srcRoot(page).locator('[data-src-add]'));
      await expectReadOnly(srcRoot(page).locator('[data-src-sync]'));
      await expectReadOnly(srcRoot(page).locator('[data-src-remove="my-templates"]'));
      // The form submitted from script (its fields can't take Enter now) and a forced click on Remove… send nothing either.
      await srcRoot(page)
        .locator('#source-url')
        .evaluate((el) => (el as HTMLInputElement).form!.requestSubmit());
      await page.locator('[data-src-remove="my-templates"]').click({ force: true });
      await expect(page.getByRole('dialog')).toHaveCount(0);

      expect(routes.sent).toEqual([]);
      await page.mouse.move(5, (page.viewportSize()?.height ?? 800) - 5);
      await expectNoHorizontalScroll(page);
      await a11y(page);
    });
  });
}
