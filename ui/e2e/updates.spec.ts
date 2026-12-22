/**
 * The Updates area (Plan 2) in every project ({chromium, webkit, firefox}
 * × {phone 390×844, desktop 1440×900}) and both themes, against the
 * fixture Hub with the scenarios of updates-fixtures.ts: /updates/ (the
 * fleet, the sidebar counts, immich's update into the progress sheet and
 * Stop, the typed database confirm with its fresh sign-in), the old
 * #updates link, and the instance Updates tab (wikijs's refusal inline,
 * nextcloud's held major and its confirm). Impersonating, every write is
 * disabled and says why, while Show progress still opens the sheet. The
 * helpers' guard fails any test on a console error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import {
  DB_PHRASE,
  DB_PLAN,
  FRESH_CLIENT,
  FRESH_CODE,
  IMMICH_OP_ID,
  IMMICH_PLAN,
  WIKIJS_REFUSAL,
  routeUpdates,
} from './updates-fixtures';

const READ_ONLY = 'Read-only while impersonating';
/** The 7 apps updates-list.html draws (_api_updates.json); 14 more are up to date. */
const WAITING = ['firefly-iii', 'immich', 'nextcloud', 'vaultwarden', 'gitea', 'wikijs', 'stalwart'];

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** The shell is up (the session read) and the page's first content shows. */
async function open(page: Page, path: string, ready: Locator) {
  await page.goto(new URL(path, HUB_URL).href);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await expect(ready).toBeVisible();
}

const openUpdates = (page: Page) => open(page, 'updates/', page.locator('[data-upd-fleet]'));
const openCard = (page: Page, id: string) =>
  open(page, `apps/instance/?id=${id}&tab=updates`, page.locator('[data-upd-box]'));

/** The progress sheet (the dialog with the sheet's footer: Close, or the Stop confirm's Keep going). */
const sheetOf = (page: Page) =>
  page.getByRole('dialog').filter({ has: page.locator('[data-opp-close], [data-opp-stop-cancel]') });

/** The sheet sits on the right edge at desktop size, on the bottom edge at phone size (once it slid in). */
async function expectSheetSide(page: Page, sheet: Locator) {
  const vp = page.viewportSize()!;
  await expect
    .poll(async () => {
      const b = await sheet.boundingBox();
      if (!b) return 'none';
      const right = Math.round(b.x + b.width) === vp.width;
      const bottom = Math.round(b.y + b.height) === vp.height;
      if (isPhone(page)) return right && bottom && Math.round(b.x) === 0 && b.y > 0 ? 'bottom' : 'moving';
      return right && bottom && Math.round(b.y) === 0 && b.x > 0 ? 'right' : 'moving';
    })
    .toBe(isPhone(page) ? 'bottom' : 'right');
}

/**
 * Just after a poll of the list (it polls every 3 s while an app updates)
 * and once nothing else is in flight: a navigation now cancels no request
 * (WebKit reports a cancelled fetch as a page error).
 */
async function betweenPolls(page: Page) {
  await page.waitForResponse((r) => new URL(r.url()).pathname === '/api/updates');
  await settle(page, 300);
}

/**
 * The sheet's steps, made to overflow (a shorter viewport): the scrolling
 * body is a named region in the tab order (axe scrollable-region-focusable,
 * as CI's fonts overflow it at 390×844).
 */
async function expectScrollableStepsReachable(page: Page, sheet: Locator) {
  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: vp.width, height: 420 });
  const body = sheet.getByRole('region', { name: 'Steps' });
  await expect
    .poll(() => body.evaluate((el) => el.scrollHeight > el.clientHeight))
    .toBe(true);
  await expect(body).toHaveAttribute('tabindex', '0');
  await expectNoA11yViolations(page);
  await page.setViewportSize(vp);
}

/** A write control: disabled, with the read-only reason next to it. */
async function expectReadOnly(page: Page, control: Locator) {
  await expect(control).toBeDisabled();
  await expect(control.locator('xpath=ancestor::*[@data-write-blocked][1]')).toContainText(READ_ONLY);
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('updates list', async ({ page }) => {
      await routeUpdates(page, 'idle');
      await openUpdates(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      // The sidebar's two counts (the drawer's at phone size).
      if (isPhone(page)) await page.getByRole('button', { name: 'Open navigation' }).click();
      const tab = page.locator(isPhone(page) ? '#pc-nav-drawer #updates-tab' : '#pc-sidebar #updates-tab');
      const minor = tab.locator('[data-badge=minor]');
      const major = tab.locator('[data-badge=major]');
      await expect(minor).toBeVisible();
      // 5, not the mockup's 4: firefly-iii, immich, vaultwarden, gitea and
      // stalwart wait (the old badgeCounts counts an updating app too).
      await expect(minor.locator('[aria-hidden=true]')).toHaveText('5');
      await expect(minor).toHaveAttribute('title', '5 patch or minor updates pending');
      await expect(major.locator('[aria-hidden=true]')).toHaveText('3');
      await expect(major).toHaveAttribute('title', '2 major updates, 1 database upgrade pending');
      if (isPhone(page)) {
        await page.keyboard.press('Escape');
        await expect(page.locator('#pc-nav-drawer')).toHaveCount(0);
      }

      const rows = page.locator('[data-upd-row]');
      await expect(rows).toHaveCount(WAITING.length);
      for (const [i, id] of WAITING.entries()) await expect(rows.nth(i)).toHaveAttribute('data-upd-row', id);
      await expect(page.locator('[data-upd-fleet]')).toContainText('14 apps are up to date (hidden).');
      await expect(page.locator('[data-upd-db]')).toHaveCount(2);
      await expect(page.locator('#upd-win-start')).toHaveValue('03:00');
      await settle(page);
      await expectNoA11yViolations(page);
      await expectNoHorizontalScroll(page);
    });

    test('old hash #updates lands on /updates/', async ({ page }) => {
      await routeUpdates(page, 'idle');
      // The Hub's root first, its link prefetches done (WebKit reports one
      // a navigation cancels as a page error), then the old link's hash.
      await page.goto(HUB_URL);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#updates`);
      await page.waitForURL(`${HUB_URL}updates/`);
      await expect(page.locator('[data-upd-fleet]')).toBeVisible();
      expect(new URL(page.url()).hash).toBe('');
    });

    test('update flow', async ({ page }) => {
      const routes = await routeUpdates(page, 'idle');
      await openUpdates(page);
      await settle(page);

      // Update… on immich → the confirm (Cancel focused) → Update immich.
      await page.locator('[data-upd-one=immich]').click();
      const dialog = page.getByRole('dialog', { name: 'Update immich?' });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Update immich (minor)?');
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await dialog.getByRole('button', { name: 'Update immich' }).click();
      await expect(dialog).toBeHidden();
      await expect
        .poll(() => routes.sent)
        .toEqual([{ method: 'POST', path: '/api/instances/immich/update', body: { plan_hash: IMMICH_PLAN } }]);

      // The progress sheet: right at desktop size, bottom on the phone.
      const sheet = sheetOf(page);
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole('heading')).toHaveText(/immich/);
      await expect(sheet).toContainText('Downloading the new images');
      await expectSheetSide(page, sheet);
      await expectNoA11yViolations(page);
      await expectScrollableStepsReachable(page, sheet);

      // Stop → Keep going focused → Yes, stop POSTs the op id.
      await sheet.locator('[data-opp-stop]').click();
      await expect(sheet.locator('[data-opp-stop-cancel]')).toBeFocused();
      await expect(sheet).toContainText('and undo what it did?');
      await sheet.locator('[data-opp-stop-go]').click();
      await expect(sheet.getByRole('button', { name: 'Stopping…' })).toBeVisible();
      // "Stopping…" shows while the POST is pending: wait for the route to see it.
      await expect
        .poll(() => routes.sent.at(-1))
        .toEqual({ method: 'POST', path: '/api/instances/immich/op/stop', body: { op_id: IMMICH_OP_ID } });

      // Closed, the sheet opens again from immich's row (Show progress).
      await sheet.locator('[data-opp-close]').click();
      await expect(sheet).toHaveCount(0);
      await page.locator('[data-upd-open-panel=immich]').click();
      await expect(sheetOf(page)).toBeVisible();
      await expect(sheetOf(page).getByRole('button', { name: 'Stopping…' })).toBeVisible();
      await expectNoHorizontalScroll(page);
    });

    test('refusal inline', async ({ page }) => {
      const routes = await routeUpdates(page, 'idle');
      await openCard(page, 'wikijs');
      const go = page.locator('[data-upd-go]');
      await expect(go).toHaveText('Update now…');
      await go.click();
      const alert = page.locator('[data-upd-result] [role=alert]');
      await expect(alert).toContainText(`Can't update wikijs now: ${WIKIJS_REFUSAL}`);
      await expect(alert.getByRole('link', { name: 'Open the Database tab' })).toHaveAttribute(
        'href',
        '/apps/instance/?id=wikijs&tab=database'
      );
      // A fresh preview was read for the click, and no dialog opened.
      await expect.poll(() => routes.previewReads.wikijs ?? 0).toBeGreaterThanOrEqual(2);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(go).toBeDisabled();
      expect(routes.sent).toEqual([]);
      await expectNoA11yViolations(page);
      await expectNoHorizontalScroll(page);
    });

    test('typed DB confirm', async ({ page }) => {
      const routes = await routeUpdates(page, 'idle');
      await openUpdates(page);
      await settle(page);

      await page.locator('[data-upd-db-all]').click();
      const dialog = page.locator('[data-upd-db-dialog]');
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('[data-upd-db-phrase]')).toHaveText(DB_PHRASE);
      await expect(dialog.locator('[data-upd-db-item]')).toHaveCount(3);
      await expect(dialog.locator('[data-upd-db-item=matomo]')).toContainText("won't run");
      const typed = dialog.locator('#cf-typed');
      const approve = dialog.locator('#cf-approve');
      await expect(typed).toBeFocused();
      await expect(approve).toHaveText('Upgrade 2 databases');
      await expect(approve).toBeDisabled();
      await typed.fill(DB_PHRASE.slice(0, -1));
      await expect(approve).toBeDisabled();
      await typed.fill(`${DB_PHRASE} `);
      await expect(approve).toBeDisabled();
      await typed.fill(DB_PHRASE.toUpperCase());
      await expect(approve).toBeDisabled();
      await typed.fill(DB_PHRASE);
      await expect(approve).toBeEnabled();
      await expectNoA11yViolations(page);

      // The approve click opens the fresh sign-in popup; its callback (the
      // real /freshauth-callback.js on the redirect URI) posts the code
      // back, then the proof is sent.
      const [popup] = await Promise.all([page.waitForEvent('popup'), approve.click()]);
      await expect(dialog).toBeHidden();
      await expect(page.getByText('Upgrading databases…')).toBeVisible();
      // The callback page closes the popup once it posted the code.
      await expect.poll(() => popup.isClosed()).toBe(true);

      await expect.poll(() => routes.authorizes.length).toBe(1);
      const q = routes.authorizes[0]!.searchParams;
      expect(q.get('client_id')).toBe(FRESH_CLIENT);
      expect(q.get('redirect_uri')).toBe(HUB_URL);
      expect(q.get('response_type')).toBe('code');
      expect(q.get('prompt')).toBe('login');
      expect(q.get('max_age')).toBe('0');
      expect(q.get('code_challenge_method')).toBe('S256');

      await expect.poll(() => routes.sent.length).toBe(1);
      const sent = routes.sent[0]!;
      expect(sent.method).toBe('POST');
      expect(sent.path).toBe('/api/updates/db-upgrades');
      const b = sent.body as Record<string, string>;
      expect(b).toMatchObject({ plan_hash: DB_PLAN, typed: DB_PHRASE, code: FRESH_CODE, nonce: q.get('nonce') });
      expect(b.code_verifier).toMatch(/^[A-Za-z0-9_-]{86}$/);
      expect(Object.keys(b).sort()).toEqual(['code', 'code_verifier', 'nonce', 'plan_hash', 'typed']);
    });

    test('impersonating', async ({ page }) => {
      const routes = await routeUpdates(page, 'impersonating');
      await openUpdates(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();

      // The list: Update…, the batch and database actions, the window's Save.
      for (const id of ['immich', 'nextcloud', 'vaultwarden']) {
        await expectReadOnly(page, page.locator(`[data-upd-one=${id}]`));
      }
      await expectReadOnly(page, page.locator('[data-upd-all]'));
      await expectReadOnly(page, page.locator('[data-upd-db-all]'));
      await expectReadOnly(page, page.locator('[data-upd-settings-save]'));
      if (isPhone(page)) {
        await page.getByRole('button', { name: 'More update actions' }).click();
        await expect(page.getByRole('dialog', { name: 'Update actions' })).toBeVisible();
      }
      await expectReadOnly(page, page.locator('[data-upd-check]'));
      await expectReadOnly(page, page.locator('[data-upd-all-major]'));
      if (isPhone(page)) {
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog', { name: 'Update actions' })).toHaveCount(0);
      }

      // Show progress still opens the sheet; its Stop is read-only.
      await page.locator('[data-upd-open-panel=firefly-iii]').click();
      const sheet = sheetOf(page);
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText('Downloading the new images');
      await expectReadOnly(page, sheet.locator('[data-opp-stop]'));
      await expectNoA11yViolations(page);
      await expectScrollableStepsReachable(page, sheet);
      await sheet.locator('[data-opp-close]').click();
      await expect(sheet).toHaveCount(0);
      await betweenPolls(page);

      // The card: the mode and Update now.
      await openCard(page, 'nextcloud');
      const mode = page.locator('#upd-mode');
      await expect(mode).toBeDisabled();
      await expect(mode).toHaveAttribute('title', READ_ONLY);
      await expect(page.locator('[data-upd-box]')).toContainText(READ_ONLY);
      await expectReadOnly(page, page.locator('[data-upd-go]'));
      await expectNoHorizontalScroll(page);
      await betweenPolls(page);

      // gitea's paused card: Resume automatic updates.
      await openCard(page, 'gitea');
      await expect(page.locator('[data-upd-failed]')).toContainText('gitea: not healthy within 10 min');
      await expectReadOnly(page, page.locator('[data-upd-resume]'));
      await expectReadOnly(page, page.locator('[data-upd-go]'));
      await expect(page.locator('#upd-mode')).toBeDisabled();
      expect(routes.sent).toEqual([]);
    });

    test('instance tab', async ({ page }) => {
      const routes = await routeUpdates(page, 'idle');
      await openCard(page, 'nextcloud');
      // The h1 is the display name (Nextcloud), with the id under it.
      await expect(page.locator('h1')).toHaveText('Nextcloud');
      const mono = page.locator('h1 + .font-mono, h1 ~ .font-mono').first();
      await expect(mono).toHaveText('nextcloud');
      await expect(page.locator('[data-upd-reason]')).toContainText(
        "Held for you. nextcloud's mode applies patch and minor updates only"
      );
      await expect(page.locator('[data-upd-changes]')).toContainText('nextcloud:33.0.1-apache');
      await expectNoHorizontalScroll(page);

      await page.locator('[data-upd-go]').click();
      const dialog = page.getByRole('dialog', { name: 'Major update of nextcloud' });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('This is a major update of nextcloud: it may change how the app behaves.');
      await expect(dialog).toContainText('app 32.0.4-apache → 33.0.1-apache');
      const cancel = dialog.getByRole('button', { name: 'Cancel' });
      await expect(cancel).toBeFocused();
      await expect(dialog.getByRole('button', { name: 'Update nextcloud' })).toBeVisible();
      await expectNoA11yViolations(page);
      await cancel.click();
      await expect(dialog).toHaveCount(0);
      expect(routes.sent).toEqual([]);
    });

    test('instance tab with long name at 390px has no sideways scroll', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const routes = await routeUpdates(page, 'idle');
      await openCard(page, 'nextcloud-long');
      // The h1 is truncated (80+ char name) with title attribute
      const h1 = page.locator('h1');
      await expect(h1).toBeVisible();
      const title = await h1.getAttribute('title');
      expect(title).toBe('Nextcloud · A Very Long Family Label That Should Truncate Properly At Narrow Widths');
      // The id shows under it
      const mono = page.locator('h1 + .font-mono, h1 ~ .font-mono').first();
      await expect(mono).toHaveText('nextcloud-long');
      // No horizontal scroll at 390px
      await expectNoHorizontalScroll(page);
    });
  });
}
