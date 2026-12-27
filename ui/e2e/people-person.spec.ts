/**
 * The person page (Plan 9b) in every project ({chromium, webkit, firefox}
 * × {phone 390×844, desktop 1440×900}) and both themes, against the fixture
 * Hub with people-person-fixtures.ts' scenarios:
 * - alice on bob: every card in order, the jump links reach their card,
 *   every action visible at phone size;
 * - viewers (Review Focus 1): dana on carol, dana on alice, bob on
 *   himself, bob on alice;
 * - a setup link and a password shown once (Review Focus 3): nothing keeps
 *   them after Done;
 * - sign in as: the reason, the fresh sign-in popup, the POST, then the
 *   top window at the start link;
 * - issue a YubiKey certificate: the sheet, the popup, the PEM, Download;
 * - the running, refused and built-in administrator states;
 * - impersonating: every write blocked with the reason, the reads shown.
 * Every test asserts axe, no horizontal scroll and (the helpers' guard) no
 * console or CSP error.
 */
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { PEOPLE_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import { IMP_REASON } from './people-fixtures';
import {
  FRESH_CODE,
  NEW_PASSWORD,
  PEM,
  SETUP_LINK,
  START_URL,
  routePerson,
  type PersonScenario,
} from './people-person-fixtures';

const READ_ONLY = 'Read-only while impersonating';
const CSR =
  '-----BEGIN CERTIFICATE REQUEST-----\nMIHzMIGbAgEAMDkxFTATBgNVBAMMDGJvYg==\n-----END CERTIFICATE REQUEST-----';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** Opens the scenario's person page; it is drawn once its h1 is there. */
async function openPerson(page: Page, scenario: PersonScenario, heading: RegExp) {
  const routes = await routePerson(page, scenario);
  await page.goto(PEOPLE_URL + routes.path);
  await expect(page.getByTestId('pc-session-loading')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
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

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('alice on bob: every card in order, the jump links reach their card', async ({ page }) => {
      await openPerson(page, 'alice-on-bob', /Bob Rossi/);
      await expect(page.locator('[data-msi-person="bob"] [data-msi-method="password"]')).toBeVisible();
      await expect(page.locator('[data-pp-mail="bob"] [data-pp-aliases]')).toBeVisible();
      await expect(page.locator('[data-ssh-card="bob"]')).toBeVisible();
      await expect(page.locator('#pp-history ol li').first()).toBeVisible();
      const ids = await page
        .locator('#pp-details, #pp-groups, #pp-signin, #pp-mail, #pp-access, #pp-history, #pp-delete')
        .evaluateAll((els) => els.map((e) => e.id));
      expect(ids).toEqual(['pp-details', 'pp-groups', 'pp-signin', 'pp-mail', 'pp-access', 'pp-history', 'pp-delete']);
      await expect(page.locator('#pd-pp-apps-h')).toBeVisible();

      const jump = page.getByRole('navigation', { name: 'On this page' });
      await jump.getByRole('link', { name: 'Mail' }).click();
      await expect(page).toHaveURL(/#pp-mail$/);
      await expect(page.locator('#pp-mail')).toBeInViewport();

      // Every action is there (and reachable) at both sizes.
      for (const sel of [
        '[data-act="edit-details"]',
        '[data-act="add-to-group"]',
        '[data-act="invite"]',
        '[data-act="reset-passkeys"]',
        '[data-act="reset-authenticators"]',
        '[data-act="password"]',
        '[data-msi-act="yk-issue"]',
        '[data-msi-act="imp-open"]',
        '[data-act="mail-aliases-save"]',
        '[data-msi-act="vpn-remove"]',
        '[data-act="delete-user"]',
      ]) {
        const el = page.locator(sel).first();
        await el.scrollIntoViewIfNeeded();
        await expect(el, sel).toBeVisible();
        await expect(el, sel).toBeEnabled();
      }
      if (isPhone(page)) {
        // Stacked: the cards are one column, each as wide as the page's content.
        const widths = await page
          .locator('#pp-details, #pp-signin, #pp-mail')
          .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
        expect(new Set(widths).size).toBe(1);
      }
      await checks(page);
    });

    test('viewers: dana on carol and on alice, bob on himself and on alice', async ({ page }) => {
      await openPerson(page, 'dana-on-carol', /Carol Diaz/);
      await expect(page.locator('[data-act="edit-details"]')).toBeEnabled();
      await expect(page.locator('[data-act="delete-user"]')).toBeEnabled();
      await expect(page.locator('[data-msi-person="carol"]')).toBeVisible();
      await expect(page.locator('#pd-pp-apps-h')).toHaveCount(0);
      await expect(page.locator('#pp-history')).toHaveCount(0);
      await expect(page.locator('[data-msi-act="imp-open"]')).toHaveCount(0);
      await expect(page.locator('[data-act="password"]')).toHaveCount(0);
      await checks(page);

      await openPerson(page, 'dana-on-alice', /Alice Martin/);
      await expect(page.locator('#pp-details .locked9').first()).toContainText(
        'Only an admin can change alice: delegates never act on administrators or members of a permission group.'
      );
      await expect(page.locator('main button[data-act], main button[data-msi-act]')).toHaveCount(0);
      await expect(page.locator('#pp-signin')).toHaveCount(0);
      await checks(page);

      await openPerson(page, 'bob-self', /Bob Rossi/);
      await expect(page.locator('[data-act="email-verify-send"]')).toBeEnabled();
      await expect(page.locator('#pp-signin a[href="/signin/"]')).toBeVisible();
      await expect(page.locator('[data-msi-person]')).toHaveCount(0);
      await checks(page);

      await openPerson(page, 'bob-on-alice', /Alice Martin/);
      const shown = await page.locator('main section[id^="pp-"]').evaluateAll((els) => els.map((e) => e.id));
      expect(shown).toEqual(['pp-details', 'pp-groups']);
      await expect(page.locator('main button[data-act], main button[data-msi-act]')).toHaveCount(0);
      await checks(page);
    });

    test('a setup link and a password are shown once', async ({ page }) => {
      const routes = await openPerson(page, 'alice-on-bob', /Bob Rossi/);
      await page.locator('[data-act="invite"]').click();
      const dlg = page.getByRole('dialog', { name: 'Send a setup link to bob' });
      await dlg.locator('[data-pp-invite-auth]').check();
      await dlg.locator('[data-act="invite-go"]').click();
      await expect(page.locator('#pd-secret-value')).toHaveValue(SETUP_LINK);
      await expect(page.getByText('One-time setup link for bob: send it to them now')).toBeVisible();
      await checks(page);
      await page.getByRole('button', { name: 'Done' }).click();
      await expect(page.locator('#pd-secret-value')).toHaveCount(0);
      expect(await page.content()).not.toContain('S3CR3T');
      expect(routes.sent.find((s) => s.path === '/api/directory/users/bob/invite')?.body).toBe(
        '{"authenticator":true}'
      );

      await page.locator('[data-msi-method="password"] [data-act="password"]').click();
      const sheet = page.getByRole('dialog', { name: 'Reset the password of bob' });
      await sheet.locator('[data-act="password"]').click();
      await expect(page.locator('#pd-secret-value')).toHaveValue(NEW_PASSWORD);
      await page.getByRole('button', { name: 'Done' }).click();
      await expect(page.locator('#pd-secret-value')).toHaveCount(0);
      expect(await page.content()).not.toContain(NEW_PASSWORD);
      const kept = await storage(page);
      expect(kept).not.toContain('S3CR3T');
      expect(kept).not.toContain(NEW_PASSWORD);
      await checks(page);
    });

    test('sign in as: the reason, the fresh sign-in, then the start link', async ({ page }) => {
      const routes = await openPerson(page, 'alice-on-bob', /Bob Rossi/);
      const row = page.locator('[data-msi-imp]');
      await expect(row).toContainText('ends after at most 30 min');
      await row.locator('[data-msi-act="imp-open"]').click();
      const dlg = page.getByRole('dialog', { name: 'Sign in as bob' });
      const go = dlg.locator('[data-msi-imp="go"]');
      await expect(go).toBeDisabled();
      await dlg.locator('[data-msi-imp-reason]').fill(IMP_REASON);
      await expect(go).toBeEnabled();
      const popup = page.waitForEvent('popup');
      await go.click();
      await (await popup).waitForEvent('close');
      await page.waitForURL(START_URL);
      await expect(page.getByRole('heading', { name: 'Signing in as bob' })).toBeVisible();
      expect(routes.starts()).toBe(1);
      expect(routes.authorizes).toHaveLength(1);
      const sent = routes.sent.find((s) => s.path === '/api/directory/users/bob/impersonation');
      const body = JSON.parse(sent?.body || '{}') as Record<string, string>;
      expect(body.reason).toBe(IMP_REASON);
      expect(body.code).toBe(FRESH_CODE);
      expect(Object.keys(body).sort()).toEqual(['code', 'code_verifier', 'nonce', 'reason']);
    });

    test('issue a YubiKey certificate: the sheet, the fresh sign-in, the PEM and Download', async ({ page }) => {
      const routes = await openPerson(page, 'alice-on-bob', /Bob Rossi/);
      await page.locator('[data-msi-act="yk-issue"]').click();
      const sheet = page.getByRole('dialog', { name: 'Issue a YubiKey certificate for bob' });
      await expect(sheet.locator('[data-msi-cmds]')).toContainText('CN=bob');
      await sheet.locator('#msi-csr').fill(CSR);
      const popup = page.waitForEvent('popup');
      await sheet.locator('[data-msi-act="yk-issue-go"]').click();
      await (await popup).waitForEvent('close');
      const pem = page.locator('[data-msi-pem]');
      await expect(pem).toHaveValue(PEM);
      const sent = routes.sent.find((s) => s.path === '/api/directory/users/bob/certificates');
      expect(JSON.parse(sent?.body || '{}')).toMatchObject({ csr: CSR, code: FRESH_CODE });
      const download = page.waitForEvent('download');
      await page.locator('[data-msi-act="pem-download"]').click();
      const crt = await download;
      expect(crt.suggestedFilename()).toBe('client.crt');
      // The bytes arrive although the blob URL is revoked right after the click.
      expect(readFileSync(await crt.path(), 'utf8')).toBe(PEM);
      await expectNoHorizontalScroll(page);
    });

    test('running, refused and the built-in administrator', async ({ page }) => {
      await openPerson(page, 'imp-running', /Bob Rossi/);
      const run = page.locator('[data-msi-imp-running]');
      await expect(run.locator('[data-msi-imp-line]')).toContainText(`alice is signed in as bob since `);
      await expect(run.locator('[data-msi-imp-line]')).toContainText(`· reason “${IMP_REASON}” · 20 min left (until `);
      await expect(run.locator('[data-msi-imp-line]')).toContainText(' UTC)');
      await expect(run.locator('[data-msi-act="imp-stop"]')).toBeEnabled();
      await checks(page);

      await openPerson(page, 'imp-refused', /Gina Bauer/);
      await expect(page.locator('[data-msi-imp-refusal]')).toHaveText(
        'Signing in as gina isn’t possible: gina is an administrator.'
      );
      await expect(page.locator('[data-msi-act="imp-open"]')).toHaveCount(0);
      await checks(page);

      await openPerson(page, 'core-admin', /admin/);
      await expect(page.locator('#pd-core-admin-why')).toBeVisible();
      await expect(page.locator('button[aria-describedby="pd-core-admin-why"]')).toBeDisabled();
      await expect(page.locator('[data-act="add-to-group"]')).toHaveCount(0);
      await checks(page);
    });

    test('impersonating: every write blocked, the reads shown', async ({ page }) => {
      await openPerson(page, 'impersonating', /Bob Rossi/);
      await expect(page.locator('#pp-details [data-field-value]').first()).toBeVisible();
      for (const sel of ['[data-act="edit-details"]', '[data-act="email-verify-send"]']) {
        const b = page.locator(sel);
        await expect(b, sel).toBeDisabled();
        await expect(b, sel).toHaveAttribute('title', READ_ONLY);
      }
      await expect(page.getByText(READ_ONLY).first()).toBeVisible();
      await checks(page);
    });
  });
}
