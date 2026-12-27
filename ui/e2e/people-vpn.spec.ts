/**
 * The VPN page at people.<domain>/vpn/ (Plan 9g) off the VPN, in every
 * project ({chromium, webkit, firefox} × {phone 390×844, desktop
 * 1440×900}) and both themes, against the fixture Hub with
 * people-vpn-fixtures.ts' scenarios. In every test the page may reach only
 * <people>/vpn/ (anything else is aborted and recorded in `blocked`, which
 * stays empty):
 * - the first device end to end: the page styled with its chrome and
 *   intro; Add with a fresh sign-in in the popup (landing on /vpn/), the
 *   five-key body, the configuration and QR once, Copy, Download, Done;
 *   then Rename, Renew (dialog, popup, the four-key body) and Remove
 *   (dialog). An engine without X25519 shows the old line and posts
 *   nothing;
 * - the key leaves nothing behind: the shown private key is in no
 *   request's URL, headers or body, and after Done neither the page nor
 *   any storage holds it;
 * - impersonating: read-only (Add and Renew off with the reason), Stop a
 *   link to the people Stop page;
 * - adding off (no fresh sign-in) and at the device limit: the line, no
 *   field;
 * - phone: the rows are cards with every action, the Rename sheet full
 *   screen.
 * Every test asserts axe, no horizontal scroll and (the helpers' guard) no
 * console or CSP error (the page's CSP is dist/vpn/csp.json's, served by
 * the Hub).
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { PEOPLE_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { FRESH_CODE, VPN_URL, hasX25519, routeVPN, type VPNRoutes } from './people-vpn-fixtures';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

const INTRO =
  'Connect your own devices to the Portcullis VPN. A new device needs a fresh sign-in; its private key is made in this browser and never leaves it.';
const READ_ONLY = 'Read-only while impersonating';
const NAME = 'bob-work-laptop';

async function checks(page: Page) {
  await expectNoHorizontalScroll(page);
  await expectNoA11yViolations(page);
}

/** <people>/vpn/: the page is up, styled, with its intro. */
async function openVPN(page: Page) {
  await page.goto(VPN_URL);
  await expect(page.locator('main h1')).toHaveText('VPN devices');
  await expect(page.locator('#vpn-intro')).toHaveText(INTRO);
  // Styled: the export's stylesheet applied (the touch-size token is set).
  expect(
    await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--pc-touch').trim())
  ).not.toBe('');
}

/** The nav as drawn: the sidebar at desktop size, the open drawer at phone size. */
async function openNav(page: Page) {
  if (!isPhone(page)) return page.locator('#pc-sidebar');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  const drawer = page.getByRole('dialog', { name: 'Navigation' });
  await expect(drawer).toBeVisible();
  return drawer;
}

/** Runs fn (a click that opens the fresh sign-in popup) and waits for the popup to land and close. */
async function signInVia(page: Page, routes: VPNRoutes, fn: () => Promise<void>) {
  const before = routes.authorizes.length;
  const popupP = page.waitForEvent('popup');
  await fn();
  const popup = await popupP;
  await popup.waitForEvent('close');
  expect(routes.authorizes.length).toBe(before + 1);
  const authorize = routes.authorizes[before]!;
  // The popup lands on the VPN page itself (/vpn/ is the people VPN client's redirect URI).
  expect(authorize.searchParams.get('redirect_uri')).toBe(VPN_URL);
  expect(authorize.searchParams.get('prompt')).toBe('login');
}

/** The one-time configuration's private key, as the panel shows it. */
async function shownKey(page: Page): Promise<string> {
  const conf = (await page.locator('[data-vpn-conf]').textContent()) ?? '';
  const m = /PrivateKey = (\S+)/.exec(conf);
  expect(m, 'a PrivateKey line').not.toBeNull();
  return m![1]!;
}

const keysOf = (body: string | null) => Object.keys(JSON.parse(body ?? '{}')).sort();

/** Adds NAME through the popup; the configuration panel then shows. */
async function addDevice(page: Page, routes: VPNRoutes) {
  await page.locator('#vpn-name').fill(NAME);
  await signInVia(page, routes, () => page.locator('[data-vpn-act="add"]').click());
  await expect(page.locator('#vpn-config')).toBeVisible();
}

/** Every kind of storage the page could use: none holds anything but the theme. */
async function expectNoStorage(page: Page) {
  const got = await page.evaluate(async () => {
    const idb = 'databases' in indexedDB ? (await indexedDB.databases()).map((d) => d.name ?? '') : [];
    const caches_ = 'caches' in window ? await caches.keys() : [];
    return {
      local: Object.keys(localStorage).filter((k) => k !== 'pc-theme'),
      session: Object.keys(sessionStorage),
      idb,
      caches: caches_,
      cookie: document.cookie,
    };
  });
  expect(got).toEqual({ local: [], session: [], idb: [], caches: [], cookie: '' });
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('off the VPN: the first device, end to end', async ({ page, context, browserName }) => {
      if (browserName === 'chromium')
        await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: PEOPLE_URL });
      const routes = await routeVPN(page, 'offvpn');
      await openVPN(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      // The chrome: VPN devices is the current item; the others are native links into people.<domain>.
      const nav = await openNav(page);
      await expect(nav.getByRole('link', { name: 'VPN devices' })).toHaveAttribute('aria-current', 'page');
      await expect(nav.getByRole('link', { name: 'People' })).toHaveAttribute('href', PEOPLE_URL);
      await expect(nav.getByRole('link', { name: 'Groups' })).toHaveAttribute('href', PEOPLE_URL + 'groups/');
      if (isPhone(page)) await page.keyboard.press('Escape');
      await expect(page.locator('#vpn-list')).toContainText('No VPN devices yet.');
      await checks(page);

      if (!(await hasX25519(page))) {
        // No X25519 here: the sign-in completes, then the old line; nothing is posted.
        await page.locator('#vpn-name').fill(NAME);
        await signInVia(page, routes, () => page.locator('[data-vpn-act="add"]').click());
        await expect(page.locator('#vpn-add [role="alert"]')).toContainText(
          "This browser can't make WireGuard keys (X25519):"
        );
        await expect(page.locator('#vpn-add [role="alert"]')).toContainText('Try a current Chrome, Firefox or Safari.');
        await expect(page.locator('#vpn-config')).toHaveCount(0);
        expect(routes.sent).toEqual([]);
        await checks(page);
        expect(routes.blocked).toEqual([]);
        return;
      }

      // Add: the popup from the click, then the five-key body.
      await addDevice(page, routes);
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /vpn/api/devices']);
      const add = JSON.parse(routes.sent[0]!.body ?? '{}');
      expect(Object.keys(add).sort()).toEqual(['code', 'code_verifier', 'name', 'nonce', 'public_key']);
      expect(add.name).toBe(NAME);
      expect(add.code).toBe(FRESH_CODE);
      expect(add.public_key).toMatch(/^[A-Za-z0-9+/]{43}=$/);

      // The configuration and its QR, once.
      const panel = page.locator('#vpn-config');
      const key = await shownKey(page);
      expect(key).toMatch(/^[A-Za-z0-9+/]{43}=$/);
      await expect(panel.locator('[data-vpn-conf]')).toContainText('Address = 10.213.0.5');
      await expect(panel.locator('[data-vpn-conf]')).toContainText('Endpoint = portcullis.example.com:51820');
      await expect(panel.locator('[data-vpn-qr] svg')).toBeVisible();
      await checks(page);

      // Copy (Chromium reads it back; the others say "Copied.").
      await panel.locator('[data-act="copy-secret"]').click();
      await expect(page.getByText('Copied.')).toBeVisible();
      if (browserName === 'chromium')
        expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`PrivateKey = ${key}`);
      // Download: <name>.conf.
      const downloadP = page.waitForEvent('download');
      await panel.getByRole('button', { name: 'Download' }).click();
      const conf = await downloadP;
      expect(conf.suggestedFilename()).toBe(`${NAME}.conf`);
      // The bytes arrive although the blob URL is revoked right after the click.
      expect(readFileSync(await conf.path(), 'utf8')).toContain(`PrivateKey = ${key}`);
      // Done drops it; the list is read again (the mockup's devices now).
      await panel.locator('[data-vpn-act="close"]').click();
      await expect(page.locator('#vpn-config')).toHaveCount(0);
      await expect(page.locator('#vpn-list [data-vpn-id]:visible')).toHaveCount(3);
      await checks(page);

      // Rename bob-phone in the sheet.
      await page.getByRole('button', { name: 'Rename bob-phone' }).click();
      const sheet = page.getByRole('dialog', { name: 'Rename bob-phone' });
      await expect(sheet).toBeVisible();
      await sheet.locator('#vpn-rename').fill('bob-phone-2');
      await checks(page);
      await sheet.getByRole('button', { name: 'Rename' }).click();
      await expect(sheet).toBeHidden();
      await expect(page.getByText('Renamed.')).toBeVisible();
      expect(routes.sent.at(-1)).toMatchObject({
        method: 'PUT',
        path: '/vpn/api/devices/d1',
        body: '{"name":"bob-phone-2"}',
      });

      // Renew bob-laptop: the dialog, then the popup from its Renew, the four-key body and a new configuration.
      await page.getByRole('button', { name: 'Renew bob-laptop' }).click();
      const renew = page.getByRole('dialog', { name: 'Renew bob-laptop?' });
      await expect(renew).toBeVisible();
      await expect(renew.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await checks(page);
      await signInVia(page, routes, () => renew.getByRole('button', { name: 'Renew' }).click());
      await expect(page.locator('#vpn-config')).toBeVisible();
      const ren = routes.sent.at(-1)!;
      expect(`${ren.method} ${ren.path}`).toBe('POST /vpn/api/devices/d2/renew');
      expect(keysOf(ren.body)).toEqual(['code', 'code_verifier', 'nonce', 'public_key']);
      await page.locator('[data-vpn-act="close"]').click();
      await expect(page.locator('#vpn-config')).toHaveCount(0);

      // Remove bob-laptop: the dialog with Cancel focused, then the DELETE.
      await page.getByRole('button', { name: 'Remove bob-laptop…' }).click();
      const remove = page.getByRole('dialog', { name: 'Remove bob-laptop?' });
      await expect(remove).toBeVisible();
      await expect(remove.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await checks(page);
      await remove.getByRole('button', { name: 'Remove' }).click();
      await expect(remove).toBeHidden();
      await expect
        .poll(() => routes.sent.at(-1) && `${routes.sent.at(-1)!.method} ${routes.sent.at(-1)!.path}`)
        .toBe('DELETE /vpn/api/devices/d2');
      await checks(page);

      expect(routes.blocked).toEqual([]);
    });

    test('the key leaves nothing behind', async ({ page }) => {
      const routes = await routeVPN(page, 'offvpn');
      await openVPN(page);
      test.skip(!(await hasX25519(page)), 'this engine makes no X25519 keys (the first test checks its line)');
      await addDevice(page, routes);
      const key = await shownKey(page);
      await checks(page);
      await page.locator('[data-vpn-act="close"]').click();
      await expect(page.locator('#vpn-config')).toHaveCount(0);
      await expect(page.locator('#vpn-list [data-vpn-id]:visible')).toHaveCount(3);
      // In no request of the page or the popup: URL, headers or body.
      expect(routes.all.length).toBeGreaterThan(0);
      for (const r of routes.all) {
        expect(r.url, `${r.method} ${r.path}`).not.toContain(key);
        expect(JSON.stringify(r.headers), `${r.method} ${r.path} headers`).not.toContain(key);
        expect(r.body ?? '', `${r.method} ${r.path} body`).not.toContain(key);
      }
      // Nowhere on the page, nowhere stored.
      expect(await page.content()).not.toContain(key);
      await expectNoStorage(page);
      expect(routes.blocked).toEqual([]);
    });

    test('impersonating: read-only, Stop is a link', async ({ page }) => {
      const routes = await routeVPN(page, 'impersonating');
      await openVPN(page);
      const banner = page.locator('#pc-imp-banner');
      await expect(banner).toBeVisible();
      await expect(banner).toContainText('checking his calendar sync');
      await expect(banner).toContainText(READ_ONLY);
      const stop = banner.locator('#pc-imp-stop');
      await expect(stop).toHaveAttribute('href', PEOPLE_URL + 'impersonation/stop/');
      // Add and Renew are off, with the reason.
      const add = page.locator('[data-vpn-act="add"]');
      await expect(add).toBeDisabled();
      await expect(add).toHaveAttribute('title', READ_ONLY);
      const renew = page.getByRole('button', { name: 'Renew bob-phone' });
      await expect(renew).toBeDisabled();
      await expect(renew).toHaveAttribute('title', READ_ONLY);
      await checks(page);
      expect(routes.sent).toEqual([]);
      expect(routes.blocked).toEqual([]);
    });

    for (const [scenario, line] of [
      ['empty', null],
      ['full', 'You have the most devices allowed (3). Remove one to add another.'],
    ] as const) {
      test(`adding off: ${scenario}`, async ({ page }) => {
        const routes = await routeVPN(page, scenario);
        await openVPN(page);
        await expect(page.locator('#vpn-add')).toBeVisible();
        await expect(page.locator('#vpn-name')).toHaveCount(0);
        if (line) await expect(page.locator('#vpn-add')).toHaveText(line);
        if (scenario === 'empty') await expect(page.locator('#vpn-list')).toContainText('No VPN devices yet.');
        else await expect(page.locator('#vpn-list [data-vpn-id]:visible')).toHaveCount(3);
        await checks(page);
        expect(routes.sent).toEqual([]);
        expect(routes.blocked).toEqual([]);
      });
    }

    test('phone: cards with every action, the Rename sheet full screen', async ({ page }) => {
      test.skip(!isPhone(page), 'phone projects only');
      const routes = await routeVPN(page, 'base');
      await openVPN(page);
      const rows = page.locator('#vpn-list [data-vpn-id]:visible');
      await expect(rows).toHaveCount(3);
      // Cards, not table rows.
      await expect(page.locator('#vpn-list table:visible')).toHaveCount(0);
      for (const name of ['bob-phone', 'bob-laptop']) {
        const card = page.locator(`#vpn-list [data-vpn-name="${name}"]:visible`);
        for (const act of [`Rename ${name}`, `Renew ${name}`, `Remove ${name}…`])
          await expect(card.getByRole('button', { name: act })).toBeVisible();
      }
      await expect(page.locator('#vpn-list [data-vpn-name="bob-tablet"]:visible')).toContainText('NetBird');
      await checks(page);
      await page.getByRole('button', { name: 'Rename bob-laptop' }).click();
      const sheet = page.getByRole('dialog', { name: 'Rename bob-laptop' });
      await expect(sheet).toBeVisible();
      const box = await sheet.boundingBox();
      const vp = page.viewportSize()!;
      expect(box && Math.round(box.width)).toBe(vp.width);
      expect(box && Math.round(box.height)).toBe(vp.height);
      await checks(page);
      expect(routes.sent).toEqual([]);
      expect(routes.blocked).toEqual([]);
    });
  });
}
