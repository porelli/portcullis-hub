/**
 * One's own Sign-in page (Plan 9e) in every project ({chromium, webkit,
 * firefox} × {phone 390×844, desktop 1440×900}) and both themes, against
 * the fixture Hub with people-signin-fixtures.ts' scenarios:
 * - the page: the six jump links, the seven rows, the apps, the mail card,
 *   the VPN and SSH pair (stacked at 390) and the history;
 * - change password: the sheet (full screen at 390), the rule inline,
 *   the fresh sign-in window, then the toast;
 * - authenticator add: Keycloak's action in the window, then one read
 *   with refresh=1 and the words;
 * - browser certificate: Create → the window → the shown-once dialog (a
 *   blob: link; Escape asks with Keep it open focused; nothing keeps the
 *   password after I've saved both); the D26 refusal before any window;
 * - mail: + New → the window → the password once; Revoke asks; the limit
 *   and a failed read;
 * - impersonating: the banner, the read-only note, no change anywhere,
 *   Show older still works;
 * - popup-blocked: the words inline.
 * Every test asserts axe, no horizontal scroll and (the helpers' guard) no
 * console or CSP error.
 */
import type { Page } from '@playwright/test';
import { PEOPLE_URL } from './fixtures-hub';
import { allowFailedLoad } from './apps-fixtures';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { IMP_REASON } from './people-fixtures';
import {
  FRESH_CODE,
  MAIL_DOWN,
  MAIL_SECRET,
  P12_PASSWORD,
  routeSignIn,
  STEP_UP_REFUSED,
  type SignInScenario,
} from './people-signin-fixtures';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** Opens /signin/ for the scenario; it is drawn once the method rows are there. */
async function openSignIn(page: Page, scenario: SignInScenario) {
  const routes = await routeSignIn(page, scenario);
  await page.goto(PEOPLE_URL + 'signin/');
  await expect(page.getByTestId('pc-session-loading')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Sign-in' })).toBeVisible();
  await expect(page.locator('[data-msi-method]')).toHaveCount(7);
  return routes;
}

async function checks(page: Page) {
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
}

/** Every storage value: none may hold a secret. */
async function storage(page: Page): Promise<string> {
  return page.evaluate(() => {
    const all: string[] = [];
    for (const s of [window.sessionStorage, window.localStorage])
      for (let i = 0; i < s.length; i++) all.push(`${s.key(i)}=${s.getItem(s.key(i) || '')}`);
    return all.join('\n');
  });
}

/** Clicks the button that opens the fresh sign-in window and waits for it to close. */
async function viaWindow(page: Page, click: () => Promise<void>) {
  const popup = page.waitForEvent('popup');
  await click();
  await (await popup).waitForEvent('close');
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('page: the jump links, the rows, the cards and the history', async ({ page }) => {
      const routes = await openSignIn(page, 'base');
      const jump = page.locator('a[href^="#msi-"], a[href="#myssh-root"]');
      await expect(jump).toHaveCount(6);
      expect(await jump.evaluateAll((as) => as.map((a) => a.getAttribute('href')))).toEqual([
        '#msi-methods',
        '#msi-apps',
        '#msi-mail-h',
        '#msi-vpn-h',
        '#myssh-root',
        '#msi-hist-h',
      ]);
      expect(
        await page.locator('[data-msi-method]').evaluateAll((r) => r.map((x) => x.getAttribute('data-msi-method')))
      ).toEqual([
        'password',
        'passkey_synced',
        'passkey_device',
        'security_key',
        'totp',
        'browser_cert',
        'yubikey_cert',
      ]);
      await expect(page.locator('#msi-apps')).toContainText('Nextcloud · Family');
      await expect(page.locator('#msi-apps')).toContainText('Paperless');
      await expect(page.locator('[data-msi-mail]')).toContainText('iPhone Mail');
      await expect(page.locator('[data-msi-mail]')).toContainText('reset by a restore');
      await expect(page.locator('#msi-vpn-h')).toBeVisible();
      // The VPN rows' hooks (the old mysignin.js:838 site of data-vpn-id / data-vpn-name).
      await expect(page.locator('[data-msi-vpn] [data-vpn-id="wg-1"]')).toHaveAttribute('data-vpn-name', 'bob-phone');
      await expect(page.locator('[data-msi-vpn] [data-vpn-id="nb-7"]')).toHaveAttribute('data-vpn-name', 'bob-laptop');
      await expect(page.locator('#myssh-root')).toBeVisible();
      await expect(page.locator('[data-msi-hist] li')).toHaveCount(7);
      // The VPN and SSH pair: side by side on a desktop, stacked at 390.
      const vpn = (await page.locator('section:has(#msi-vpn-h)').boundingBox())!;
      const ssh = (await page.locator('#myssh-root').boundingBox())!;
      if (isPhone(page)) expect(ssh.y).toBeGreaterThanOrEqual(vpn.y + vpn.height);
      else expect(Math.abs(ssh.y - vpn.y)).toBeLessThan(2);
      expect(routes.viewReads).toEqual(['']);
      await checks(page);
    });

    test('change password: the rule, the window, then the toast', async ({ page }) => {
      const routes = await openSignIn(page, 'base');
      await page.locator('[data-msi-act="pw-change"]').click();
      const sheet = page.getByRole('dialog', { name: 'Change your password' });
      await expect(sheet).toBeVisible();
      if (isPhone(page)) expect((await sheet.boundingBox())!.width).toBeGreaterThanOrEqual(389);
      await sheet.locator('#msi-pw1').fill('correct horse battery');
      await sheet.locator('#msi-pw2').fill('correct horse batterx');
      await sheet.locator('[data-msi-act="pw-go"]').click();
      await expect(sheet.getByRole('alert')).toHaveText('The two passwords differ.');
      await checks(page);
      await sheet.locator('#msi-pw2').fill('correct horse battery');
      await viaWindow(page, () => sheet.locator('[data-msi-act="pw-go"]').click());
      await expect(page.getByText('Your password is saved. You are signed out of your other sessions.')).toBeVisible();
      await expect(sheet).toBeHidden();
      const put = routes.sent.find((s) => s.method === 'PUT' && s.path === '/api/me/signin/password');
      const body = JSON.parse(put?.body || '{}');
      expect(Object.keys(body).sort()).toEqual(['code', 'code_verifier', 'nonce', 'password']);
      expect(body.code).toBe(FRESH_CODE);
      expect(await page.content()).not.toContain('correct horse battery');
    });

    test("authenticator add: Keycloak's action, then refresh=1 and the words", async ({ page }) => {
      const routes = await openSignIn(page, 'base');
      await viaWindow(page, () => page.locator('[data-msi-act="totp-add"]').click());
      expect(routes.authorizes[0]!.searchParams.get('kc_action')).toBe('CONFIGURE_TOTP');
      await expect(page.getByText('Authenticator app added.')).toBeVisible();
      await expect.poll(() => routes.viewReads).toContain('?refresh=1');
      expect(routes.sent).toEqual([]);
      await checks(page);
    });

    test('browser certificate: the window, then the file and its password once', async ({ page }) => {
      const routes = await openSignIn(page, 'base');
      await page.locator('[data-msi-act="bc-create"]').click();
      const sheet = page.getByRole('dialog', { name: 'Create a browser certificate' });
      await expect(sheet.locator('#msi-days')).toHaveValue('30');
      await sheet.locator('#msi-days').fill('7');
      await viaWindow(page, () => sheet.locator('[data-msi-act="bc-go"]').click());
      const once = page.getByRole('dialog', { name: 'Your new browser certificate' });
      await expect(once.locator('[data-msi-pw]')).toHaveText(P12_PASSWORD);
      await expect(once.locator('a[data-msi-dl]')).toHaveAttribute('href', /^blob:/);
      await expect(once.locator('a[data-msi-dl]')).toHaveAttribute('download', 'bob-browser.p12');
      const post = routes.sent.find((s) => s.path === '/api/me/signin/browser-certificates');
      expect(JSON.parse(post?.body || '{}')).toMatchObject({ days: 7, code: FRESH_CODE });
      await checks(page);
      // Escape asks, Keep it open has the focus and keeps it.
      await page.keyboard.press('Escape');
      const ask = page.getByRole('dialog', { name: 'The password won’t be shown again: close?' });
      await expect(ask.getByRole('button', { name: 'Keep it open' })).toBeFocused();
      await ask.getByRole('button', { name: 'Keep it open' }).click();
      await expect(ask).toBeHidden();
      await expect(once.locator('[data-msi-pw]')).toHaveText(P12_PASSWORD);
      await once.locator('[data-msi-dlg="done"]').click();
      await expect(once).toBeHidden();
      expect(await page.content()).not.toContain(P12_PASSWORD);
      expect(await storage(page)).not.toContain(P12_PASSWORD);
    });

    test('browser certificate: no fresh method of yours, no window', async ({ page }) => {
      await openSignIn(page, 'no-cert-method');
      let opened = false;
      page.on('popup', () => (opened = true));
      await page.locator('[data-msi-act="bc-create"]').click();
      const sheet = page.getByRole('dialog', { name: 'Create a browser certificate' });
      await expect(sheet.locator('[data-msi-bc-refusal]')).toContainText('Add a passkey first.');
      await expect(sheet.locator('[data-msi-act="bc-go"]')).toBeDisabled();
      expect(opened).toBe(false);
      await checks(page);
    });

    test('mail: a new password once, Revoke asks', async ({ page }) => {
      const routes = await openSignIn(page, 'base');
      const card = page.locator('[data-msi-mail]');
      await card.locator('[data-msi-act="mail-create"]').click();
      const sheet = page.getByRole('dialog', { name: 'New mail password' });
      await sheet.locator('#msi-maillabel').fill('Laptop');
      await viaWindow(page, () => sheet.locator('[data-msi-act="mail-create-go"]').click());
      const once = page.getByRole('dialog', { name: 'Your new mail password' });
      await expect(once.locator('[data-msi-mailsecret]')).toHaveText(MAIL_SECRET);
      await expect(once.locator('a[data-msi-dl]')).toHaveAttribute('download', 'mail.mobileconfig');
      const post = routes.sent.find((s) => s.path === '/api/me/mail/passwords');
      expect(JSON.parse(post?.body || '{}')).toMatchObject({ label: 'Laptop', expiry: '1y', code: FRESH_CODE });
      await checks(page);
      await once.locator('[data-msi-dlg="done"]').click();
      await expect(once).toBeHidden();
      expect(await page.content()).not.toContain(MAIL_SECRET);

      await card.locator('[data-msi-mailpw="mp-1"] [data-msi-act="mail-revoke"]').click();
      const ask = page.getByRole('dialog', { name: 'Revoke the mail password “iPhone Mail”?' });
      await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await ask.getByRole('button', { name: 'Revoke' }).click();
      await expect(card.locator('[data-msi-panel="mail"]')).toContainText('Revoked “iPhone Mail”.');
      expect(routes.sent.some((s) => s.method === 'DELETE' && s.path === '/api/me/mail/passwords/mp-1')).toBe(true);
    });

    test('mail: at the limit + New is locked', async ({ page }) => {
      await openSignIn(page, 'mail-full');
      const card = page.locator('[data-msi-mail]');
      await expect(card.locator('[data-msi-act="mail-create"]')).toBeDisabled();
      await expect(card).toContainText('At most 5 mail passwords: revoke one first.');
      await checks(page);
    });

    test('mail: the mail server is down', async ({ page, pageErrors }) => {
      await openSignIn(page, 'mail-down');
      await expect(page.locator('[data-msi-mail]')).toContainText(`Mail passwords aren’t available: ${MAIL_DOWN}`);
      await checks(page);
      allowFailedLoad(pageErrors, 502);
    });

    test('weak session: step-up 403 pages are refusals, the page stays usable', async ({ page, pageErrors }) => {
      // Every document load (a reload is another; the router's same-document
      // history updates are not) and every reply to the refused reads.
      let loads = 0;
      page.on('load', () => loads++);
      const refused: string[] = [];
      page.on('response', (r) => {
        const p = new URL(r.url()).pathname;
        if ((STEP_UP_REFUSED as readonly string[]).includes(p)) refused.push(`${p} ${r.status()}`);
      });
      // An aborted API call (the lost-session abort, Traefik's 499).
      const failed: string[] = [];
      page.on('requestfailed', (r) => {
        const p = new URL(r.url()).pathname;
        if (/^(?:\/vpn)?\/api\//.test(p)) failed.push(p);
      });

      const routes = await openSignIn(page, 'weak');
      // A reload would drop this.
      await page.evaluate(() => ((window as unknown as { pcWeakMark?: number }).pcWeakMark = 1));
      // The refusals arrive and show as refusals, never as success.
      await expect(page.locator('[data-msi-mail]')).toContainText(
        'Mail passwords aren’t available: Request failed (HTTP 403)'
      );
      await expect.poll(() => refused.some((x) => x === '/api/me/mail 403')).toBe(true);
      await expect.poll(() => refused.some((x) => x === '/vpn/api/devices 403')).toBe(true);
      // Not a lost session: no reload, no read aborted, the page goes on.
      await page.waitForTimeout(500);
      expect(failed).toEqual([]);
      await expect(page.locator('[data-msi-method]')).toHaveCount(7);
      await page.locator('[data-msi-act="pw-change"]').click();
      await expect(page.getByRole('dialog', { name: 'Change your password' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: 'Change your password' })).toHaveCount(0);
      expect(routes.viewReads.length).toBeGreaterThan(0);
      // No reload: one document load, the mark kept, and the client never
      // stamped a lost-session reload.
      expect(loads).toBe(1);
      expect(
        await page.evaluate(() => ({
          mark: (window as unknown as { pcWeakMark?: number }).pcWeakMark,
          stamp: window.sessionStorage.getItem('pc-session-lost-reload'),
        }))
      ).toEqual({ mark: 1, stamp: null });
      await checks(page);
      allowFailedLoad(pageErrors, 403);
    });

    test('impersonating: the banner, read-only, the history still pages', async ({ page }) => {
      const routes = await openSignIn(page, 'imp');
      await expect(page.locator('#pc-imp-banner')).toContainText(IMP_REASON);
      await expect(page.locator('[data-msi-readonly]')).toContainText(
        'Changes are off while alice is signed in as you.'
      );
      const acts = await page
        .locator('[data-msi-act]')
        .evaluateAll((b) =>
          b.map((x) => x.getAttribute('data-msi-act')).filter((a) => a !== 'hist-reload' && a !== 'hist-more')
        );
      expect(acts).toEqual([]);
      await expect(page.locator('[data-msi-mail]')).toContainText('Read-only while you are signed in as someone else.');
      await page.locator('[data-msi-act="hist-more"]').click();
      await expect(page.locator('[data-msi-hist] li')).toHaveCount(8);
      expect(routes.sent).toEqual([]);
      await checks(page);
    });

    test('popup blocked: the words inline', async ({ page }) => {
      const routes = await openSignIn(page, 'popup-blocked');
      await page.locator('[data-msi-act="pw-change"]').click();
      const sheet = page.getByRole('dialog', { name: 'Change your password' });
      await sheet.locator('#msi-pw1').fill('correct horse battery');
      await sheet.locator('#msi-pw2').fill('correct horse battery');
      await sheet.locator('[data-msi-act="pw-go"]').click();
      await expect(sheet.getByRole('alert')).toHaveText(
        'Allow pop-ups for this page: the fresh sign-in opens in a small window.'
      );
      expect(routes.sent).toEqual([]);
      await checks(page);
    });
  });
}
