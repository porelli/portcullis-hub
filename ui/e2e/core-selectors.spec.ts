/**
 * Core's e2e selectors (the spec's "Tests" list), pinned on the Next UI in
 * every project and both themes, against the fixture Hub. Core's suite
 * drives these exact ids and attributes: each must be on the page exactly
 * once. Later plans add their own core selectors here.
 *
 * - The confirm page (Plan 8), in both apps: core opens /confirm/<id>
 *   (the Hub's 303 to /confirm/?id=<id>), fills #cf-typed, clicks
 *   #cf-approve (the fresh sign-in popup) and waits for
 *   #confirm[data-state="approved"].
 * - Plan 11 Task 4: the Hub header (#site-nav, #who, #who-name,
 *   #pn-sign-out after opening #who, #runtime-badge), and the pages core's
 *   e2e drives with the selectors Task 8 keeps: /my-apps/, /signin/ (self
 *   and read-only), /settings/?section=network and the Stalwart mail tab.
 *   Ids are on the page once; row hooks at least once.
 */
import type { Page } from '@playwright/test';
import { HUB_HEADER, HUB_URL, LONG_EMAIL, PEOPLE_URL, headerTitle } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { COMPANION, COMPANION_TYPED, PENDING, PENDING_TYPED, routeAuditConfirm } from './audit-confirm-fixtures';
import { routeApps } from './apps-fixtures';
import { routeMyApps } from './people-my-apps-fixtures';
import { routeSignIn } from './people-signin-fixtures';
import { routeNetwork } from './hub-settings-network-fixtures';
import { routeMailAIVPN } from './mail-ai-vpn-fixtures';

async function expectOnce(page: Page, selector: string) {
  await expect(page.locator(selector), selector).toHaveCount(1);
}

/** A row or item hook (one per row): drawn at least once. */
async function expectSome(page: Page, selector: string) {
  await expect(page.locator(selector).first(), selector).toBeAttached();
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** The site bar's ids on people.<domain> and the Hub: #site-nav around the chrome, the user name. */
async function expectSiteBar(page: Page, user: string) {
  await expectOnce(page, '#site-nav');
  await expectOnce(page, '#site-nav #who');
  await expectOnce(page, '#who-name');
  await expect(page.locator('#who-name')).toHaveText(user);
  await expect(page.locator('#site-nav')).toContainText(user);
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('confirm page keeps core\u2019s selectors', async ({ page }) => {
      const routes = await routeAuditConfirm(page, 'pending');
      for (const [root, id, typed] of [
        [HUB_URL, PENDING, PENDING_TYPED],
        [PEOPLE_URL, COMPANION, COMPANION_TYPED],
      ] as const) {
        await page.goto(`${root}confirm/${id}`);
        await page.waitForURL(`${root}confirm/?id=${id}`);
        await expect(page.locator('header').getByText(headerTitle(root))).toBeVisible();
        await expectOnce(page, '#confirm[data-state="pending"]');
        for (const sel of ['#cf-typed', '#cf-approve', '#confirm[data-state]']) await expectOnce(page, sel);
        await expectNoHorizontalScroll(page);
        await expectNoA11yViolations(page);

        await page.locator('#cf-typed').fill(typed);
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#cf-approve').click()]);
        await expect.poll(() => popup.isClosed()).toBe(true);
        await expectOnce(page, '[data-state="approved"]');
        await expectOnce(page, '#confirm[data-state="approved"]');
        await expectNoHorizontalScroll(page);
        await expectNoA11yViolations(page);
      }
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual([
        `POST /api/me/confirmations/${PENDING}`,
        `POST /api/me/confirmations/${COMPANION}`,
      ]);
    });

    test('Hub header keeps core\u2019s selectors (#site-nav, #who, #pn-sign-out, #runtime-badge)', async ({ page }) => {
      await routeApps(page, 'idle');
      await page.goto(`${HUB_URL}apps/`);
      await expect(page.locator('header').getByText(HUB_HEADER)).toBeVisible();
      await expectSiteBar(page, LONG_EMAIL);
      // The fixture's /api/runtime: rootless Podman, verified.
      await expectOnce(page, '#runtime-badge');
      await expect(page.locator('#runtime-badge')).toHaveText('Podman');
      await expect(page.locator('#site-nav [data-site]')).toHaveText(['Portal', 'Hub', 'People', 'Sign-in']);
      await expect(page.locator('#site-nav [data-site="hub"]')).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('#pn-sign-out')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      // Before the menu opens: Radix's modal menu hides the page behind it (people-shell.spec's menuChecks).
      await expectNoA11yViolations(page);
      await page.locator('#who').click();
      await expectOnce(page, '#pn-sign-out');
      await expect(page.locator('form[data-pn-signout] #pn-sign-out')).toHaveCount(1);
      await expectNoHorizontalScroll(page);
    });

    test('My apps keeps core\u2019s selectors', async ({ page }) => {
      const routes = await routeMyApps(page, 'bob');
      await page.goto(PEOPLE_URL + 'my-apps/');
      await expect(page.getByRole('heading', { level: 1, name: 'My apps' })).toBeVisible();
      await expectSiteBar(page, 'bob');
      for (const sel of [
        '[data-ma-cred]',
        '[data-ma-app]',
        '[data-ma-key]',
        '[data-ma-status-kind]',
        '[data-ma-cred-status]',
      ])
        await expectSome(page, sel);
      const row = page.locator('[data-ma-list] > article[data-ma-app="samba"] [data-ma-cred]');
      const [popup] = await Promise.all([
        page.waitForEvent('popup'),
        row.getByRole('button', { name: 'Create password…' }).click(),
      ]);
      await expect.poll(() => popup.isClosed()).toBe(true);
      await expectOnce(page, '[data-ma-pw]');
      await expectOnce(page, '[data-ma-pw-act=done]');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      await page.locator('[data-ma-pw-act=done]').click();
      await expect(page.locator('[data-ma-pw]')).toHaveCount(0);
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual([
        'POST /api/me/apps/samba/credentials/smb_password',
      ]);
    });

    for (const scenario of ['base', 'imp'] as const) {
      test(`Sign-in (${scenario === 'base' ? 'self' : 'read-only'}) keeps core\u2019s selectors`, async ({ page }) => {
        await routeSignIn(page, scenario);
        await page.goto(PEOPLE_URL + 'signin/');
        await expect(page.getByRole('heading', { level: 1, name: 'Sign-in' })).toBeVisible();
        await expectSome(page, '[data-msi-method]');
        await expectSiteBar(page, 'bob');
        if (scenario === 'base') {
          for (const sel of ['[data-msi-act^="totp-"]', '[data-msi-act^="mail-"]', '[data-cred]'])
            await expectSome(page, sel);
          await expect(page.locator('#pc-imp-banner')).toHaveCount(0);
        } else {
          await expectOnce(page, '#pc-imp-banner');
          await expectOnce(page, '[data-msi-readonly]');
        }
        await expectNoHorizontalScroll(page);
        await expectNoA11yViolations(page);
      });
    }

    test('Settings → Network keeps core\u2019s selectors', async ({ page }) => {
      await routeNetwork(page, 'base');
      await page.goto(`${HUB_URL}settings/?section=network`);
      await expect(page.locator('header').getByText(HUB_HEADER)).toBeVisible();
      await expectOnce(page, '#settings-network');
      await expect(page.locator('#settings-network')).toBeVisible();
      // Core opens a domain's DNS plan at 1280 px: [data-domain-dns] opens the
      // detail row. The phone has no table: the card's DNS… opens the plan sheet.
      const team = 'team-b.example.org';
      if (isPhone(page)) {
        await page.locator(`#domains-root [data-domain-row="${team}"]`).getByRole('button', { name: 'DNS…' }).click();
        await expect(page.getByRole('dialog', { name: `DNS plan of ${team}` })).toBeVisible();
      } else {
        await expectSome(page, '[data-domain-dns]');
        await page.locator(`[data-domain-dns="${team}"]`).click();
        await expectOnce(page, `[data-dns-row="${team}"]`);
      }
      await expectSome(page, '[data-dns-item^="caa:"]');
      await expectOnce(page, '[data-dns-caa]');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('the Stalwart mail tab keeps core\u2019s selectors', async ({ page }) => {
      await routeMailAIVPN(page, 'mail-wired');
      await page.goto(`${HUB_URL}apps/instance/?id=stalwart&tab=mail`);
      await expect(page.locator('header').getByText(HUB_HEADER)).toBeVisible();
      await expect(page.locator('[data-ipane=mail]')).toBeVisible();
      await expectOnce(page, '[data-mail-admin-view-open]');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });
  });
}
