/**
 * Settings → Network (Plan 7b) in every project ({chromium, webkit,
 * firefox} × {phone 390×844, desktop 1440×900}) and both themes, against
 * the fixture Hub with hub-settings-network-fixtures.ts' scenarios: the
 * three cards and the status line, a domain's DNS plan (Fix, Check again,
 * signing asked with Cancel focused), the main domain's read-only plan
 * (the account switch, DS Copy), adding a domain (credentials empty before
 * the request is answered; a refusal keeps the sheet, Review Focus 1), the
 * old #settings/network deep links, removing (in use, a warning), local
 * networks judged by the server, the domains service down (Review Focus 2),
 * the VPN down, long and hostile values on a phone (Review Focus 6) and an
 * impersonating admin. The helpers' guard fails any test on a console
 * error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad, readRecorded } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import { isPhone, openSettings } from './hub-settings-fixtures';
import {
  ADD_REFUSED,
  CAA_ERROR,
  DEFAULT_LOCAL_NETWORKS,
  DISABLED_ERROR,
  DS_DIGEST,
  HOSTILE_ERROR,
  HOSTILE_STEP,
  IN_USE,
  LONG_TXT,
  MAIN,
  NOW,
  PHOTOS,
  RECORDED_NETWORK,
  REMOVE_WARNING,
  TEAM_B,
  WG_ERROR,
  routeLongPlan,
  routeNetwork,
} from './hub-settings-network-fixtures';
import { expectReadOnly } from './plan5-fixtures';

const CLEAN_URL = `${HUB_URL}settings/?section=network`;
const DOWN_TEXT =
  "The domains service isn't answering (503): showing the last known status. New hostnames on these domains are refused until it answers.";
const FROM_LINK =
  "Opened from your AI assistant's link: the domain and provider are filled in. Type the token here; it never goes through the assistant.";
const SAVED_TEXT = 'Saved. The doctor uses these from its next run.';
const FIX_RED = 'Fix the line marked in red first';
const STATUS = `${MAIN} and 2 added domains, 1 needs attention · 4 local networks · VPN: server mode, built-in VPN up`;

const status = (page: Page) => page.locator('[data-settings-status]');
const dialog = (page: Page, name: string | RegExp) =>
  page.getByRole('alertdialog', { name }).or(page.getByRole('dialog', { name }));
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });
const row = (page: Page, name: string) => page.locator(`#domains-root [data-domain-row="${name}"]`);
const lnText = (page: Page) => page.locator('#ln-text');
const lnSave = (page: Page) => page.locator('[data-ln-save]');

/** /settings/?section=network with the three cards read. */
async function openNetwork(page: Page) {
  await openSettings(page, '?section=network');
  await expect(row(page, TEAM_B)).toBeVisible();
  await expect(lnText(page)).toBeVisible();
  await expect(page.locator('#vpn-settings-root [data-vpn-facts]')).toBeVisible();
}

/** team-b's DNS plan: the detail row (desktop) or the plan sheet (phone). */
async function openTeamBPlan(page: Page): Promise<Locator> {
  if (isPhone(page)) {
    await row(page, TEAM_B).getByRole('button', { name: 'DNS…' }).click();
    const sheet = dialog(page, `DNS plan of ${TEAM_B}`);
    await expect(sheet).toBeVisible();
    return sheet;
  }
  const btn = page.locator(`[data-domain-dns="${TEAM_B}"]`);
  await btn.click();
  await expect(btn).toHaveAttribute('aria-expanded', 'true');
  const det = page.locator(`[data-dns-row="${TEAM_B}"]`);
  await expect(det).toBeVisible();
  return det;
}

/** A domain's Remove… (the dropdown at md and up, the bottom sheet below). */
async function openRemove(page: Page, name: string) {
  await row(page, name).getByRole('button', { name: `More actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: /Remove…/ }).or(page.getByRole('button', { name: 'Remove…' })).click();
  const dlg = dialog(page, `Remove ${name}?`);
  await expect(dlg).toBeVisible();
  return dlg;
}

/** The old UI's link (#settings/network?…) from the Hub's root, as the shell redirects it. */
async function oldLink(page: Page, hash: string) {
  await page.goto(HUB_URL);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await settle(page);
  await page.goto(`${HUB_URL}#${hash}`);
}

/** The element never scrolls sideways. */
async function expectFits(el: Locator) {
  const { sw, cw } = await el.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
  expect(sw, `scrollWidth ${sw} > clientWidth ${cw}`).toBeLessThanOrEqual(cw);
}

/** Nothing typed into a credential is anywhere the page keeps text (Review Focus 1). */
async function expectNoSecret(page: Page, secret: string) {
  const where = await page.evaluate(
    (s) => ({
      dom: document.documentElement.outerHTML.includes(s),
      inputs: [...document.querySelectorAll('input')].some((i) => i.value.includes(s)),
      storage: JSON.stringify({ ...localStorage }).includes(s) || JSON.stringify({ ...sessionStorage }).includes(s),
      url: location.href.includes(s),
    }),
    secret
  );
  expect(where).toEqual({ dom: false, inputs: false, storage: false, url: false });
}

test('the Network recorded fixtures match their data', () => {
  for (const [name, want] of Object.entries(RECORDED_NETWORK)) expect(readRecorded(name), name).toEqual(want);
});

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
      await page.clock.setFixedTime(new Date(NOW));
    });

    test('network tab', async ({ page }) => {
      const routes = await routeNetwork(page, 'base');
      await openNetwork(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      // The three roots and their cards in order, the jump links, the status line.
      expect(
        await page.locator('#domains-root, #localnets-root, #vpn-settings-root').evaluateAll((s) => s.map((e) => e.id))
      ).toEqual(['domains-root', 'localnets-root', 'vpn-settings-root']);
      for (const [root, card] of [
        ['domains-root', 'domains'],
        ['localnets-root', 'localnets'],
        ['vpn-settings-root', 'vpn'],
      ]) {
        await expect(page.locator(`#${root} #${card}`)).toBeVisible();
      }
      await expect(
        page.locator('#settings-network').getByRole('navigation', { name: 'On this page' }).getByRole('link')
      ).toHaveText(['Domains', 'Local networks', 'VPN']);
      await expect(status(page)).toHaveText(STATUS);

      // Domains: the main domain first, then the mockup's two.
      if (!isPhone(page)) {
        expect(await page.locator('#domains-root [data-domain-row]').evaluateAll((r) => r.map((e) => e.getAttribute('data-domain-row')))).toEqual([
          MAIN,
          TEAM_B,
          PHOTOS,
        ]);
        await expect(page.locator('[data-domain-dns-main]')).toBeVisible();
      } else {
        await expect(page.locator(`[data-domain-card="${MAIN}"]`)).toContainText('Records set on the server');
      }
      await expect(row(page, TEAM_B)).toContainText(CAA_ERROR);
      await expect(row(page, TEAM_B)).toContainText('waiting for records');
      await expect(row(page, PHOTOS)).toContainText('19 Mar 2027');

      // Local networks and VPN as recorded.
      await expect(lnText(page)).toHaveValue('192.168.1.0/24\n10.8.0.0/24\nfd00:1::/64\n100.64.0.0/10');
      await expect(page.locator('[data-ln-notes] li')).toHaveCount(0);
      await expect(page.locator('#vpn-settings-root [data-vpn-provider]')).toHaveCount(3);
      await expect(page.locator('#vpn-settings-root [data-vpn-facts]')).toContainText('10.77.0.0/24, UDP port 51820, 3 devices');
      await expect(page.locator('[data-vpn-provider="headscale"]')).toContainText('stale');

      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('dns plan', async ({ page }) => {
      const routes = await routeNetwork(page, 'base');
      await openNetwork(page);
      const plan = await openTeamBPlan(page);
      await expect(plan).toContainText(`DNS plan of ${TEAM_B}`);
      await expect(plan).toContainText('checked 22 Dec, 11:52');
      await expect(plan.locator('[data-dns-item]')).toHaveCount(4);
      await expect(plan.locator('[data-dns-caa]')).toContainText('acme-v02…/acct/2184');
      await expectNoA11yViolations(page);

      // Fix only where the server says can_fix: caa and nomail.
      expect(await plan.locator('[data-dns-fix]').evaluateAll((b) => b.map((e) => e.getAttribute('data-dns-fix')))).toEqual(['caa', 'nomail']);
      await plan.locator('[data-dns-fix="caa"]').click();
      await expect(toast(page, `Writing the caa records of ${TEAM_B}.`)).toBeVisible();
      await expect.poll(() => routes.reads.filter((r) => r === `/api/domains/${TEAM_B}/dns?refresh=1`).length).toBe(1);

      // Check again reads it once more with refresh=1.
      await plan.locator('[data-dns-refresh]').click();
      await expect.poll(() => routes.reads.filter((r) => r === `/api/domains/${TEAM_B}/dns?refresh=1`).length).toBe(2);
      await expect(plan.locator('[data-dns-refresh]')).not.toHaveAttribute('aria-busy', 'true');

      // Turn on DNSSEC signing… asks with Cancel focused; Cancel sends nothing.
      await plan.locator('[data-dnssec-sign]').click();
      // team-b is its own delegated zone (the main zone is signed already).
      const ask = dialog(page, `Turn on DNSSEC signing for ${TEAM_B}?`);
      await expect(ask).toBeVisible();
      await expect(ask).toContainText(`Cloudflare signs the whole zone ${TEAM_B}. Then add the DS record`);
      await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await expectNoA11yViolations(page);
      await ask.getByRole('button', { name: 'Cancel' }).click();
      await expect(ask).toBeHidden();
      expect(routes.sent.some((s) => s.path.endsWith('/dnssec'))).toBe(false);

      // Approved: {"enable": true}, the only body there is.
      await plan.locator('[data-dnssec-sign]').click();
      await ask.getByRole('button', { name: 'Turn on signing' }).click();
      await expect(ask).toBeHidden();
      await expect(toast(page, `Turning on DNSSEC signing for ${TEAM_B}`)).toBeVisible();
      expect(routes.sent).toEqual([
        { method: 'POST', path: `/api/domains/${TEAM_B}/dns/apply`, body: { sets: ['caa'] } },
        { method: 'POST', path: `/api/domains/${TEAM_B}/dnssec`, body: { enable: true } },
      ]);
      await expectNoHorizontalScroll(page);
    });

    // M8 (user ruling 2026-12-25): a subdomain in the main domain's zone
    // signs that zone; the note says so before the click and the dialog
    // needs the zone confirmed, which the request then names.
    test('signing the main domain’s zone needs its confirmation', async ({ page }) => {
      const routes = await routeNetwork(page, 'sign-main-zone');
      await openNetwork(page);
      const plan = await openTeamBPlan(page);
      await expect(plan.locator('[data-dnssec-would-sign]')).toHaveText(
        `Turning on signing for ${TEAM_B} signs the whole zone ${MAIN}, not only ${TEAM_B}. That is your main domain's zone: ${MAIN} is signed too.`
      );
      await expectNoA11yViolations(page);

      await plan.locator('[data-dnssec-sign]').click();
      const ask = dialog(page, `Turn on DNSSEC signing for ${MAIN}?`);
      await expect(ask).toBeVisible();
      await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
      const approve = ask.getByRole('button', { name: 'Turn on signing' });
      await expect(approve).toBeDisabled();
      const ack = ask.getByLabel(`I confirm turning on DNSSEC signing for the whole zone ${MAIN}.`);
      await expect(ack).not.toBeChecked();
      await expectNoA11yViolations(page);
      // Cancel sends nothing.
      await ask.getByRole('button', { name: 'Cancel' }).click();
      await expect(ask).toBeHidden();
      expect(routes.sent.some((s) => s.path.endsWith('/dnssec'))).toBe(false);

      // Ticked: the request names the zone, and the server accepts it.
      await plan.locator('[data-dnssec-sign]').click();
      await expect(ack).not.toBeChecked();
      await ack.check();
      await expect(approve).toBeEnabled();
      await approve.click();
      await expect(ask).toBeHidden();
      await expect(toast(page, `Turning on DNSSEC signing for ${MAIN}`)).toBeVisible();
      expect(routes.sent).toEqual([
        { method: 'POST', path: `/api/domains/${TEAM_B}/dnssec`, body: { enable: true, confirm_zone_signing: MAIN } },
      ]);
      await expectNoHorizontalScroll(page);
    });

    test('signing the main domain’s zone: a zone moved meanwhile stays in the dialog', async ({ page, pageErrors }) => {
      const routes = await routeNetwork(page, 'sign-zone-moved');
      await openNetwork(page);
      const plan = await openTeamBPlan(page);
      await plan.locator('[data-dnssec-sign]').click();
      const ask = dialog(page, `Turn on DNSSEC signing for ${MAIN}?`);
      await ask.getByLabel(`I confirm turning on DNSSEC signing for the whole zone ${MAIN}.`).check();
      await ask.getByRole('button', { name: 'Turn on signing' }).click();
      // The service refuses the stale zone: a short sentence, the dialog stays.
      await expect(ask.getByRole('alert')).toHaveText(
        `Signing for ${TEAM_B} turns on a zone this dialog didn't name. Cancel and check its DNS plan again.`
      );
      expect(routes.sent).toEqual([
        { method: 'POST', path: `/api/domains/${TEAM_B}/dnssec`, body: { enable: true, confirm_zone_signing: MAIN } },
      ]);
      await expectNoA11yViolations(page);
      await ask.getByRole('button', { name: 'Cancel' }).click();
      await expect(ask).toBeHidden();
      allowFailedLoad(pageErrors, 409);
    });

    test('signing the main domain’s zone while impersonating: the note, no signing', async ({ page }) => {
      const routes = await routeNetwork(page, 'sign-main-zone-impersonating');
      await openNetwork(page);
      const plan = await openTeamBPlan(page);
      await expect(plan.locator('[data-dnssec-would-sign]')).toBeVisible();
      await expectReadOnly(plan.locator('[data-dnssec-sign]'));
      expect(routes.sent).toEqual([]);
    });

    test('main domain', async ({ page, context, browserName }) => {
      if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const routes = await routeNetwork(page, 'base');
      await openNetwork(page);
      await page.locator('[data-domain-dns-main]').click();
      const sheet = dialog(page, `DNS plan of ${MAIN}`);
      await expect(sheet).toBeVisible();
      const plan = sheet.locator('#dns-main-root');
      await expect(plan).toContainText("Read-only: the main domain's records are set on the server with ./portcullis dns setup.");
      await expect(plan.locator('[data-dns-item]')).toHaveCount(3);
      await expect(plan).toContainText('On the server: ./portcullis dns setup');
      // Never a Fix or signing on the main domain.
      await expect(sheet.locator('[data-dns-fix]')).toHaveCount(0);
      await expect(sheet.locator('[data-dnssec-sign]')).toHaveCount(0);
      // The certificate account switch (the main plan's relaxed CAA).
      await expect(plan).toContainText('Certificate account switch');
      await expect(plan.locator('[data-caa-relaxed]')).toContainText('Switching to the production CA account.');
      await expect(plan.locator('[data-caa-relaxed]')).toContainText('earliest 22 Dec, 12:40.');
      await expect(plan.locator('[data-dns-dnssec]')).toContainText('secure');
      await expectNoA11yViolations(page);

      // DS Copy: the registrar's line.
      await plan.locator('[data-dns-copy="0"]').click();
      await expect(toast(page, `DS copied: 2371 13 2 ${DS_DIGEST}`)).toBeVisible();
      await expectFits(sheet);
      await expectNoHorizontalScroll(page);
      expect(routes.sent).toEqual([]);
    });

    test('add a domain', async ({ page }) => {
      const routes = await routeNetwork(page, 'base');
      await openNetwork(page);
      await page.locator('#domains').getByRole('button', { name: 'Add a domain…' }).click();
      const sheet = dialog(page, 'Add a domain');
      await expect(sheet).toBeVisible();
      await sheet.locator('#domain-name').fill('team-c.example.org');
      // Porkbun: its two fields, from the API.
      await sheet.getByLabel('DNS provider').selectOption('porkbun');
      await expect(sheet.locator('[data-cred]')).toHaveCount(2);
      expect(await sheet.locator('[data-cred]').evaluateAll((i) => i.map((e) => e.getAttribute('data-cred')))).toEqual([
        'api_key',
        'secret_api_key',
      ]);
      await sheet.locator('[data-cred="api_key"]').fill('pk1_E2E_KEY_7b');
      await sheet.locator('[data-cred="secret_api_key"]').fill('sk1_E2E_SECRET_7b');
      await expectNoA11yViolations(page);
      await sheet.getByRole('button', { name: 'Add domain' }).click();
      await expect(toast(page, 'Adding team-c.example.org: its records and website certificate (HTTPS) are being set up.')).toBeVisible();
      await expect(sheet).toBeHidden();

      // The request carried them; the inputs were empty before it was answered.
      expect(routes.sent).toEqual([
        {
          method: 'POST',
          path: '/api/domains',
          body: { name: 'team-c.example.org', provider: 'porkbun', credentials: { api_key: 'pk1_E2E_KEY_7b', secret_api_key: 'sk1_E2E_SECRET_7b' } },
        },
      ]);
      expect(routes.credsAtSend).toEqual([['', '']]);
      await expectNoSecret(page, 'pk1_E2E_KEY_7b');
      await expectNoSecret(page, 'sk1_E2E_SECRET_7b');
    });

    test('a refused add keeps the sheet with empty fields', async ({ page, pageErrors }) => {
      const routes = await routeNetwork(page, 'add-refused');
      await openNetwork(page);
      await page.locator('#domains').getByRole('button', { name: 'Add a domain…' }).click();
      const sheet = dialog(page, 'Add a domain');
      await sheet.locator('#domain-name').fill('team-c.example.org');
      await expect(sheet.getByLabel('DNS provider')).toHaveValue('cloudflare');
      await sheet.locator('[data-cred="api_token"]').fill('cf_E2E_TOKEN_7b');
      await sheet.getByRole('button', { name: 'Add domain' }).click();

      // The refusal inline; the domain and provider kept; the token gone and its field focused.
      await expect(sheet.getByRole('alert')).toHaveText(ADD_REFUSED);
      await expect(sheet.locator('#domain-name')).toHaveValue('team-c.example.org');
      await expect(sheet.getByLabel('DNS provider')).toHaveValue('cloudflare');
      await expect(sheet.locator('[data-cred="api_token"]')).toHaveValue('');
      await expect(sheet.locator('[data-cred="api_token"]')).toBeFocused();
      expect(routes.credsAtSend).toEqual([['']]);
      expect(routes.sent).toHaveLength(1);
      expect((routes.sent[0]!.body as { credentials: unknown }).credentials).toEqual({ api_token: 'cf_E2E_TOKEN_7b' });
      await expectNoSecret(page, 'cf_E2E_TOKEN_7b');
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 400);
    });

    test('replace a token', async ({ page }) => {
      const routes = await routeNetwork(page, 'base');
      await openNetwork(page);
      await row(page, TEAM_B).getByRole('button', { name: `More actions for ${TEAM_B}` }).click();
      await page.getByRole('menuitem', { name: /Replace token…/ }).or(page.getByRole('button', { name: 'Replace token…' })).click();
      const sheet = dialog(page, 'Replace the DNS provider token');
      await expect(sheet).toBeVisible();
      await expect(sheet.getByLabel('DNS provider')).toHaveValue('cloudflare');
      // Final review I1: never offered to or saved by a password store.
      await expect(sheet.locator('form')).toHaveAttribute('autocomplete', 'off');
      await expect(sheet.locator('[data-cred="api_token"]')).toHaveAttribute('autocomplete', 'off');
      await sheet.locator('[data-cred="api_token"]').fill('cf_E2E_REPLACE_7b');
      await sheet.getByRole('button', { name: 'Replace token' }).click();
      await expect(toast(page, `Token replaced for ${TEAM_B}.`)).toBeVisible();
      await expect(sheet).toBeHidden();

      // The request carried it; the input was empty before it was answered.
      expect(routes.sent).toEqual([
        {
          method: 'POST',
          path: `/api/domains/${TEAM_B}/token`,
          body: { provider: 'cloudflare', credentials: { api_token: 'cf_E2E_REPLACE_7b' } },
        },
      ]);
      expect(routes.credsAtSend).toEqual([['']]);
      await expectNoSecret(page, 'cf_E2E_REPLACE_7b');
    });

    test('deep links', async ({ page }) => {
      const routes = await routeNetwork(page, 'base');

      // ?add=&provider=: the sheet filled in, the token field focused, the URL clean.
      await oldLink(page, `settings/network?add=team-c.example.org&provider=cloudflare`);
      const add = dialog(page, 'Add a domain');
      await expect(add).toBeVisible();
      await expect(add.locator('#domain-name')).toHaveValue('team-c.example.org');
      await expect(add.getByLabel('DNS provider')).toHaveValue('cloudflare');
      await expect(add).toContainText(FROM_LINK);
      await expect(add.locator('[data-cred="api_token"]')).toBeFocused();
      await expect(page).toHaveURL(CLEAN_URL);
      await expectNoA11yViolations(page);
      await add.getByRole('button', { name: 'Cancel' }).click();
      await expect(add).toBeHidden();

      // ?token=: Replace for team-b, its row flashed, the URL clean.
      await oldLink(page, `settings/network?token=${TEAM_B}`);
      const replace = dialog(page, 'Replace the DNS provider token');
      await expect(replace).toBeVisible();
      await expect(replace.locator(`[data-token-row="${TEAM_B}"]`)).toBeVisible();
      await expect(row(page, TEAM_B)).toHaveAttribute('data-flash', '');
      await expect(replace.locator('[data-cred]').first()).toBeFocused();
      await expect(page).toHaveURL(CLEAN_URL);
      await replace.getByRole('button', { name: 'Cancel' }).click();
      await expect(replace).toBeHidden();
      await expect(row(page, TEAM_B)).not.toHaveAttribute('data-flash', '');

      // An unknown provider: the note, the first provider selected, the URL clean.
      await oldLink(page, `settings/network?add=team-c.example.org&provider=bogus`);
      const bogus = dialog(page, 'Add a domain');
      await expect(bogus).toBeVisible();
      await expect(bogus.locator('#domain-name')).toHaveValue('team-c.example.org');
      await expect(bogus.getByLabel('DNS provider')).toHaveValue('cloudflare');
      await expect(bogus).toContainText('No DNS provider bogus: pick one.');
      await expect(page).toHaveURL(CLEAN_URL);
      await bogus.getByRole('button', { name: 'Cancel' }).click();
      await expect(bogus).toBeHidden();

      // An unknown domain: the card says so, nothing opens, the URL clean.
      await oldLink(page, 'settings/network?token=nope.example.org');
      await expect(page.locator('#domains')).toContainText('No added domain nope.example.org.');
      await expect(page).toHaveURL(CLEAN_URL);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(routes.sent).toEqual([]);
    });

    test('remove: in use refuses in the dialog', async ({ page, pageErrors }) => {
      const routes = await routeNetwork(page, 'remove-in-use');
      await openNetwork(page);
      const dlg = await openRemove(page, TEAM_B);
      await expect(dlg).toContainText('Its records and website certificate (HTTPS) are removed.');
      await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeFocused();
      const remove = dlg.getByRole('button', { name: 'Remove', exact: true });
      await remove.click();
      const note = dlg.getByRole('alert');
      await expect(note).toContainText(IN_USE);
      await expect(note.getByRole('link', { name: 'App nextcloud-team-b' })).toHaveAttribute('href', /\/apps\/instance\/\?id=nextcloud-team-b/);
      await expect(remove).toBeDisabled();
      expect(routes.sent).toEqual([{ method: 'DELETE', path: `/api/domains/${TEAM_B}`, body: null }]);
      await expectNoA11yViolations(page);
      await dlg.getByRole('button', { name: 'Cancel' }).click();
      await expect(dlg).toBeHidden();
      allowFailedLoad(pageErrors, 409);
    });

    test('remove: a warning becomes a note', async ({ page }) => {
      const routes = await routeNetwork(page, 'remove-warning');
      await openNetwork(page);
      const dlg = await openRemove(page, PHOTOS);
      await dlg.getByRole('button', { name: 'Remove', exact: true }).click();
      await expect(dlg).toBeHidden();
      const warn = page.locator('[data-domain-warning]');
      await expect(warn).toContainText(`Removed ${PHOTOS}, but: ${REMOVE_WARNING}`);
      expect(routes.sent).toEqual([{ method: 'DELETE', path: `/api/domains/${PHOTOS}`, body: null }]);
      await expectNoA11yViolations(page);
      await warn.getByRole('button', { name: 'Dismiss' }).click();
      await expect(warn).toHaveCount(0);
    });

    test('local networks', async ({ page }) => {
      const routes = await routeNetwork(page, 'base');
      await openNetwork(page);
      const notes = page.locator('[data-ln-notes] li');

      // The server's notes (R10: 8.0.0.0/6 is the broad one): Save off, the red words.
      await lnText(page).fill('192.168.1.0/24\n10.8.0.0/24\n8.0.0.0/6\n192.168.1.0/33');
      await expect(notes).toHaveText([
        '8.0.0.0/6: broader than /8: a large share of the internet counts as local',
        '192.168.1.0/33: not an IPv4 CIDR',
      ]);
      await expect(notes.first()).toHaveAttribute('data-ln-broad', '');
      await expect(lnSave(page)).toBeDisabled();
      await expect(page.locator('#localnets')).toContainText(FIX_RED);
      await expectNoA11yViolations(page);

      // The second fixed: only the warning left, Save on.
      await lnText(page).fill('192.168.1.0/24\n10.8.0.0/24\n8.0.0.0/6\n192.168.2.0/24');
      await expect(notes).toHaveText(['8.0.0.0/6: broader than /8: a large share of the internet counts as local']);
      await expect(lnSave(page)).toBeEnabled();
      await lnSave(page).click();
      await expect(page.locator('[data-ln-result]')).toHaveText(SAVED_TEXT);
      expect(routes.sent.filter((s) => s.method === 'PUT')).toEqual([
        {
          method: 'PUT',
          path: '/api/settings/local-networks',
          body: { networks: ['192.168.1.0/24', '10.8.0.0/24', '8.0.0.0/6', '192.168.2.0/24'] },
        },
      ]);

      // Reset to defaults asks nothing, PUTs null and answers the Hub's five defaults.
      const resetAnswer = page.waitForResponse(
        (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname === '/api/settings/local-networks'
      );
      await page.locator('[data-ln-reset]').click();
      expect(((await (await resetAnswer).json()) as { networks: string[] }).networks).toEqual(DEFAULT_LOCAL_NETWORKS);
      await expect(page.locator('[data-ln-result]')).toHaveText('Back to the defaults. The doctor uses these from its next run.');
      expect(routes.sent.filter((s) => s.method === 'PUT').map((s) => s.body)[1]).toEqual({ networks: null });
      await expectNoHorizontalScroll(page);
    });

    test('service down', async ({ page, pageErrors }) => {
      const routes = await routeNetwork(page, 'service-down');
      await openNetwork(page);
      await expect(page.locator('#domains-root').getByRole('alert')).toHaveText(DOWN_TEXT);
      // The last known rows, no actions, no Add a domain….
      await expect(row(page, TEAM_B)).toContainText(CAA_ERROR);
      await expect(row(page, PHOTOS)).toBeVisible();
      await expect(page.locator('[data-domain-dns]')).toHaveCount(0);
      await expect(page.locator('#domains-root').getByRole('button', { name: /More actions/ })).toHaveCount(0);
      await expect(page.locator('#domains').getByRole('button', { name: 'Add a domain…' })).toHaveCount(0);
      await expectNoA11yViolations(page);

      // Local networks still saves.
      await lnText(page).fill('192.168.1.0/24\n10.8.0.0/24');
      await expect(lnSave(page)).toBeEnabled();
      await lnSave(page).click();
      await expect(page.locator('[data-ln-result]')).toHaveText(SAVED_TEXT);
      // (Besides the server's /check reads of the text.)
      expect(routes.sent.filter((s) => s.path !== '/api/settings/local-networks/check')).toEqual([
        { method: 'PUT', path: '/api/settings/local-networks', body: { networks: ['192.168.1.0/24', '10.8.0.0/24'] } },
      ]);
      await expect(page.locator('[data-vpn-provider]')).toHaveCount(3);
      allowFailedLoad(pageErrors, 503);
    });

    test('service disabled', async ({ page, pageErrors }) => {
      await routeNetwork(page, 'service-disabled');
      await openNetwork(page);
      // R18: the error alone; the last known rows without actions; no main-domain DNS.
      await expect(page.locator('#domains-root').getByRole('alert')).toHaveText(DISABLED_ERROR);
      await expect(row(page, PHOTOS)).toBeVisible();
      await expect(page.locator('[data-domain-dns-main]')).toHaveCount(0);
      await expect(page.locator('[data-domain-dns]')).toHaveCount(0);
      await expect(page.locator('#domains-root').getByRole('button', { name: /More actions/ })).toHaveCount(0);
      await expect(page.locator('#domains').getByRole('button', { name: 'Add a domain…' })).toHaveCount(0);
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 503);
    });

    test('vpn down', async ({ page }) => {
      await routeNetwork(page, 'vpn-down');
      await openNetwork(page);
      const facts = page.locator('[data-vpn-facts]');
      await expect(facts).toContainText('down');
      await expect(facts).toContainText(WG_ERROR);
      await expect(facts).toContainText('./portcullis vpn init');
      await expect(facts).toContainText('Stopped (fail closed)');
      await expect(facts).toContainText('oxicloud');
      await expect(status(page)).toHaveText(`${MAIN} and 2 added domains, 1 needs attention · 4 local networks · VPN: down`);
      await expect(page.locator('[data-domain-dns], [data-domain-card] button').first()).toBeVisible();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('long values on the phone', async ({ page }) => {
      test.skip(!isPhone(page), 'the 390 px check');
      await routeNetwork(page, 'base');
      await routeLongPlan(page);
      await openNetwork(page);
      // The hostile last_error is text and wraps in its card.
      await expect(row(page, TEAM_B)).toContainText(HOSTILE_ERROR);
      await expect(page.locator('#domains-root b[onmouseover]')).toHaveCount(0);
      await expectFits(row(page, TEAM_B));
      await expectNoHorizontalScroll(page);

      const sheet = await openTeamBPlan(page);
      await expect(sheet).toContainText(HOSTILE_STEP);
      await expect(sheet).toContainText(LONG_TXT);
      await expect(sheet.locator('img')).toHaveCount(0);
      await expectFits(sheet);
      for (const card of await sheet.locator('[data-dns-item]').all()) await expectFits(card);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('impersonating', async ({ page, context, browserName }) => {
      if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const routes = await routeNetwork(page, 'impersonating');
      await openNetwork(page);

      // Every write is off with the reason.
      await expectReadOnly(page.locator('#domains').getByRole('button', { name: 'Add a domain…' }));
      await row(page, TEAM_B).getByRole('button', { name: `More actions for ${TEAM_B}` }).click();
      if (isPhone(page)) {
        await expectReadOnly(page.getByRole('button', { name: 'Replace token…' }));
        await expectReadOnly(page.getByRole('button', { name: 'Remove…' }));
      } else {
        for (const item of [page.locator(`[data-domain-token="${TEAM_B}"]`), page.locator(`[data-domain-delete="${TEAM_B}"]`)]) {
          await expect(item).toHaveAttribute('aria-disabled', 'true');
          await expect(item).toContainText('Read-only while impersonating');
        }
      }
      await page.keyboard.press('Escape');

      // DNS and Check again still work; Fix and signing don't.
      const plan = await openTeamBPlan(page);
      await expectReadOnly(plan.locator('[data-dns-fix="caa"]'));
      await expectReadOnly(plan.locator('[data-dnssec-sign]'));
      await plan.locator('[data-dns-refresh]').click();
      await expect.poll(() => routes.reads.filter((r) => r === `/api/domains/${TEAM_B}/dns?refresh=1`).length).toBe(1);
      if (isPhone(page)) {
        await plan.getByRole('button', { name: 'Close' }).last().click();
        await expect(plan).toBeHidden();
      }

      // Copy on the main domain's DS still works.
      await page.locator('[data-domain-dns-main]').click();
      const sheet = dialog(page, `DNS plan of ${MAIN}`);
      await sheet.locator('[data-dns-copy="0"]').click();
      await expect(toast(page, `DS copied: 2371 13 2 ${DS_DIGEST}`)).toBeVisible();
      await sheet.getByRole('button', { name: 'Close' }).last().click();
      await expect(sheet).toBeHidden();

      // Local networks and VPN: Save and Reset off.
      await lnText(page).fill('192.168.1.0/24');
      await expectReadOnly(lnSave(page));
      await expectReadOnly(page.locator('[data-ln-reset]'));
      await page.locator('#vpn-dpp').fill('12');
      await expectReadOnly(page.locator('[data-vpn-settings-save]'));
      expect(routes.sent).toEqual([]);
      // The pointer off the banner: the sheet's Close (top right) leaves it over the
      // banner's Stop, whose hover tint axe judges in WebKit (the shell's, not this section's).
      await page.mouse.move(5, (page.viewportSize()?.height ?? 800) - 5);
      await expectNoA11yViolations(page);
    });
  });
}
