/**
 * Settings → Mail (Plan 7d) in every project ({chromium, webkit, firefox} ×
 * {phone 390×844, desktop 1440×900}) and both themes, against the fixture
 * Hub with hub-settings-mail-fixtures.ts' scenarios: the tab (five cards,
 * its count, the jump links, the status line), Switch… (the target's
 * warning, two typed fields, the fresh sign-in popup), Unwire… (Cancel
 * focused, Stop now), turning a domain off, the everyday save (a value the
 * Hub would refuse caught at the field, then two changes saved), the
 * sensitive save (the popup; an expired proof's FreshNote retry; a blocked
 * popup), the mass removal (typed, then fresh), the empty states (none,
 * off, Kubernetes), the old #settings/mail hash and an impersonating admin
 * (Review Focus 6). Nothing here sends mail: every mail route is answered
 * by the fixtures. The helpers' guard fails any test on a console error or
 * CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad, readRecorded } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import { MAIL_REASON, isPhone, openSettings } from './hub-settings-fixtures';
import {
  FRESH_CODE,
  FRESH_REFUSAL,
  MAILCOW,
  PENDING,
  RECORDED_MAIL,
  REMOVAL_PHRASE,
  SWITCH_PHRASE,
  SWITCH_WARNING,
  VOID_ERROR,
  routeMail,
} from './hub-settings-mail-fixtures';
import { expectReadOnly } from './plan5-fixtures';

const GiB = 1024 ** 3;
const RELAY_PW = 'e2e-relay-pw-Zq7!';
const BLOCKED = 'Allow pop-ups for this page: the fresh sign-in opens in a small window.';

const root = (page: Page) => page.locator('#mail-settings-root');
const status = (page: Page) => page.locator('[data-settings-status]');
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text });
const act = (page: Page, a: string) => root(page).locator(`[data-mail-act="${a}"]`);
const domain = (page: Page, name: string) => root(page).locator(`[data-mail-domain="${name}"]`);
const card = (page: Page, id: string) => root(page).locator(`#${id}`);

/** /settings/?section=mail with the server card drawn. */
async function openMail(page: Page) {
  await openSettings(page, '?section=mail');
  await expect(card(page, 'mail-server')).toBeVisible();
}

/** A click that opens the fresh sign-in popup from the click itself; the popup posts the code back and closes. */
async function clickFresh(page: Page, control: Locator) {
  const [popup] = await Promise.all([page.waitForEvent('popup'), control.click()]);
  await expect.poll(() => popup.isClosed()).toBe(true);
}

/** Nothing on the page (values, markup, URL, storage) holds the typed password. */
async function expectNoPassword(page: Page) {
  const leak = await page.evaluate((pw) => {
    const vals = [...document.querySelectorAll('input, textarea')].map((e) => (e as HTMLInputElement).value);
    const store = [localStorage, sessionStorage].flatMap((s) =>
      Array.from({ length: s.length }, (_, i) => (s.getItem(s.key(i)!) ?? '') + (s.key(i) ?? ''))
    );
    return [...vals, document.documentElement.outerHTML, location.href, ...store].some((t) => t.includes(pw));
  }, RELAY_PW);
  expect(leak, 'the relay password is somewhere on the page').toBe(false);
}

test('the Mail recorded fixtures match their data', () => {
  for (const [name, want] of Object.entries(RECORDED_MAIL)) expect(readRecorded(name), name).toEqual(want);
});

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('mail tab', async ({ page }) => {
      const routes = await routeMail(page, 'wired');
      await openMail(page);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      // The five cards in order, and the jump links to them.
      expect(
        await root(page)
          .locator('section[id]')
          .evaluateAll((s) => s.map((e) => e.id))
      ).toEqual(['mail-server', 'mail-domains', 'mail-settings', 'mail-sensitive', 'mail-former']);
      const jumps = root(page).getByRole('navigation', { name: 'On this page' }).getByRole('link');
      await expect(jumps).toHaveText([
        'Mail server',
        'Domains',
        'Spam, limits, sizes',
        'Relay and keys',
        'Former accounts',
      ]);
      await expect(status(page)).toHaveText('Stalwart 0.13.2 is the mail server · mail on for 2 of 3 domains');

      // The mail tab's count: 1, with its words.
      const count = page.locator('[data-settings-count="mail"]');
      await expect(count.locator('[aria-hidden=true]')).toHaveText('1');
      await expect(count.locator('.sr-only')).toHaveText(MAIL_REASON);

      // What the recorded files draw.
      const wired = root(page).locator('[data-mail-state="wired"]');
      await expect(wired.locator('[data-mail-label]')).toHaveText('Stalwart');
      await expect(wired.locator('[data-mail-version]')).toHaveText('0.13.2');
      await expect(wired.locator('[data-mail-mode]')).toHaveText('automatic · held');
      await expect(wired.locator('[data-mail-instance]')).toHaveAttribute(
        'href',
        '/apps/instance/?id=stalwart&tab=mail'
      );
      await expect(root(page).locator('[data-mail-void-text]')).toHaveText(
        `A void of every mail password is owed (switch): ${VOID_ERROR}. People can't sign in to mail until it succeeds.`
      );
      await expect(root(page).locator('[data-mail-admin-view-open]')).toBeVisible();
      await expect(root(page).locator('[data-mail-relay]')).toContainText('smtp.relay.example:587');
      await expect(root(page).locator('[data-mail-domain]')).toHaveCount(3);
      await expect(root(page).locator('[data-mail-quotas] [data-row][data-id]')).toHaveCount(2);
      await expect(root(page).locator('#mail-relay-pw')).toHaveValue('');
      const former = root(page).locator('[data-mail-former-row]');
      await expect(former).toHaveCount(2);
      await expect(former.nth(0)).toContainText('frank');
      await expect(former.nth(1)).toContainText('gina');

      // Relay and keys: the jump scrolls its card into view.
      const scrolled = () => page.evaluate(() => document.scrollingElement?.scrollTop ?? 0);
      expect(await scrolled()).toBe(0);
      await jumps.filter({ hasText: 'Relay and keys' }).click();
      await expect.poll(scrolled).toBeGreaterThan(0);
      // (Its aria-current follows the card at the top of the view, which near the page's end may be another.)
      await expect(card(page, 'mail-sensitive')).toBeInViewport();

      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('switch', async ({ page }) => {
      const routes = await routeMail(page, 'wired');
      await openMail(page);
      await act(page, 'switch').click();
      const dlg = page.locator('[data-mail-switch]');
      await expect(dlg).toBeVisible();
      await expect(dlg.getByRole('heading', { name: 'Switch the mail server' })).toBeVisible();
      await expect(dlg.locator('[data-mail-switch-from]')).toHaveText('from Stalwart (stalwart)');
      await expect(dlg.locator('[data-mail-switch-cancel]')).toBeFocused();
      await expect(dlg.locator('[data-mail-switch-to]')).toHaveValue(MAILCOW);
      await expect(dlg.locator('[data-mail-warning]')).toHaveText(SWITCH_WARNING);
      await expect(dlg.locator('[data-mail-switch-phrase]')).toHaveText(SWITCH_PHRASE);

      // Switch stays off until both fields match.
      const go = dlg.locator('[data-mail-switch-go]');
      await expect(go).toBeDisabled();
      await dlg.locator('#mailsw-confirm').fill(MAILCOW);
      await expect(go).toBeDisabled();
      await dlg.locator('#mailsw-empty').fill('14 mailboxes');
      await expect(go).toBeDisabled();
      await dlg.locator('#mailsw-empty').fill(SWITCH_PHRASE);
      await expect(go).toBeEnabled();
      await expectNoA11yViolations(page);

      // The popup from the click, then the POST with the proof; the toast.
      await clickFresh(page, go);
      await expect(toast(page, `Switching the mail server to ${MAILCOW}…`)).toBeVisible();
      await expect(dlg).toHaveCount(0);
      expect(routes.authorizes).toHaveLength(1);
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /api/mail/provider/switch']);
      expect(routes.sent[0]!.body).toMatchObject({
        to: MAILCOW,
        confirm: MAILCOW,
        confirm_empty: SWITCH_PHRASE,
        code: FRESH_CODE,
      });
      await expectNoHorizontalScroll(page);
    });

    test('unwire', async ({ page }) => {
      const routes = await routeMail(page, 'wired');
      await openMail(page);
      await act(page, 'unwire').click();
      const dlg = page.locator('[data-mail-unwire]');
      await expect(dlg).toBeVisible();
      await expect(dlg).toContainText('Unwire Stalwart as the mail server?');
      await expect(dlg.locator('[data-mail-unwire-cancel]')).toBeFocused();
      await expect(dlg.locator('[data-mail-unwire-drain="drain"]')).toBeChecked();
      await expectNoA11yViolations(page);

      // Cancel sends nothing.
      await dlg.locator('[data-mail-unwire-cancel]').click();
      await expect(dlg).toHaveCount(0);
      expect(routes.sent).toEqual([]);

      // Stop now: the PUT carries drain false.
      await act(page, 'unwire').click();
      await expect(dlg).toBeVisible();
      await dlg.locator('[data-mail-unwire-drain="now"]').check();
      await dlg.locator('[data-mail-unwire-go]').click();
      await expect(toast(page, 'Unwiring stalwart…')).toBeVisible();
      await expect(dlg).toHaveCount(0);
      expect(routes.sent).toEqual([
        { method: 'PUT', path: '/api/instances/stalwart/mail-provider', body: { wired: false, drain: false } },
      ]);
    });

    test('domain off', async ({ page }) => {
      const routes = await routeMail(page, 'wired');
      await openMail(page);
      const row = domain(page, 'team-b.example.org');
      await expect(row).toContainText('on');
      await row.locator('[data-mail-act="domain-off"]').click();
      const dlg = page.getByRole('dialog');
      await expect(dlg).toContainText('Turn mail off for team-b.example.org?');
      await expect(dlg).toContainText('The MX is removed after the MTA-STS max_age (up to 7 days)');
      await expect(dlg.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await expectNoA11yViolations(page);
      await dlg.getByRole('button', { name: 'Turn off', exact: true }).click();
      await expect(toast(page, 'Mail for team-b.example.org is draining.')).toBeVisible();
      await expect(row.locator('[data-mail-draining]')).toBeVisible();
      await expect(row).toContainText('draining');
      expect(routes.sent).toEqual([
        { method: 'PUT', path: '/api/mail/domains/team-b.example.org', body: { enabled: false, groups: ['team_b'] } },
      ]);
      await expectNoHorizontalScroll(page);
    });

    test('everyday save', async ({ page }) => {
      const routes = await routeMail(page, 'wired');
      await openMail(page);
      const form = card(page, 'mail-settings');
      const save = form.locator('[data-mail-act="settings-save"]');
      const changes = form.locator('[data-card-changes]');
      const reject = form.locator('#mail-reject');
      await expect(save).toBeDisabled();

      // Reject 4 (Junk 5): said at the field, Save off.
      await reject.fill('4');
      await expect(form.getByRole('alert').filter({ hasText: 'Reject must be above Junk.' })).toBeVisible();
      await expect(reject).toHaveAttribute('aria-invalid', 'true');
      await expect(save).toBeDisabled();
      await reject.fill('12');
      await expect(form.getByText('Reject must be above Junk.')).toHaveCount(0);
      await expect(changes).toHaveText('No changes');

      // kids' size and the default size: 2 changes, then Save.
      await form.locator('[data-mail-quotas] [data-id="q-2"] [data-mail-quota-gib]').fill('8');
      await form.locator('[data-mail-quota-default] input').fill('15');
      await expect(changes).toHaveText('2 changes');
      await expect(save).toBeEnabled();
      await save.click();
      await expect(toast(page, 'Mail settings saved.')).toBeVisible();
      await expect(form.locator('[data-mail-result]')).toHaveText('Mail settings saved.');
      await expect(changes).toHaveText('No changes');
      await expect(form.locator('[data-mail-quotas] [data-id="q-2"] [data-mail-quota-gib]')).toHaveValue('8');

      // The old body plus the ids and the default, no proof and no sensitive key.
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual(['PUT /api/mail/settings']);
      expect(routes.sent[0]!.body).toEqual({
        primary_domain: 'example.org',
        spam: {
          reject_score: 12,
          junk_score: 5,
          dnsbl: { spamhaus: true, spamcop: true, barracuda: false },
          allow: ['partner.example', 'newsletter@bank.example'],
          block: ['spam.example'],
        },
        limits: { recipients_per_hour: 100, recipients_per_day: 500 },
        quotas: [
          { id: 'q-1', group: 'family', bytes: 25 * GiB },
          { id: 'q-2', group: 'kids', bytes: 8 * GiB },
        ],
        quota_default_bytes: 15 * GiB,
      });
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('sensitive save', async ({ page }) => {
      const routes = await routeMail(page, 'wired');
      await openMail(page);
      const form = card(page, 'mail-sensitive');
      const pw = form.locator('#mail-relay-pw');
      const save = form.locator('[data-mail-act="sensitive-save"]');
      await expect(pw).toHaveAttribute('type', 'password');
      await expect(pw).toHaveAttribute('autocomplete', 'new-password');
      await expect(form.locator('[data-card-changes]')).toHaveText(
        'Saving asks for a fresh sign-in with your security key'
      );

      // Type the relay password: the lock Save, the popup, saved, the field empty.
      await pw.fill(RELAY_PW);
      await expect(form.locator('[data-card-changes]')).toHaveText('1 change');
      await clickFresh(page, save);
      await expect(toast(page, 'Mail settings saved.')).toBeVisible();
      await expect(pw).toHaveValue('');
      expect(routes.authorizes).toHaveLength(1);
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual(['PUT /api/mail/settings']);
      expect(routes.sent[0]!.body).toMatchObject({
        relay: {
          host: 'smtp.relay.example',
          port: 587,
          username: 'pc-relay',
          spf_include: '_spf.relay.example',
          password: RELAY_PW,
        },
        dkim_rotate: '2160h',
        former_retention: '720h',
        code: FRESH_CODE,
      });
      await expectNoPassword(page);
      await expectNoHorizontalScroll(page);
    });

    test('sensitive save: an expired proof waits for the password, then the retry', async ({ page, pageErrors }) => {
      const routes = await routeMail(page, 'fresh-needed');
      await openMail(page);
      const form = card(page, 'mail-sensitive');
      const pw = form.locator('#mail-relay-pw');
      const save = form.locator('[data-mail-act="sensitive-save"]');
      await form.locator('#mail-dkim-rotate').fill('4320h');
      await pw.fill(RELAY_PW);
      await expect(form.locator('[data-card-changes]')).toHaveText('2 changes');
      // Uncontrolled: the typed value never reaches the value attribute.
      expect((await pw.getAttribute('value')) ?? '').toBe('');
      await clickFresh(page, save);

      // The Hub asked for a new proof: the password isn't kept, and the
      // draft waits for it (no FreshNote retry, Save off), relay unchanged or not.
      await expect(form).toContainText(FRESH_REFUSAL);
      await expect(pw).toHaveValue('');
      await expect(form).toContainText('Type the relay password again, tick Clear it, or Discard.');
      await expect(pw).toHaveAttribute('aria-invalid', 'true');
      await expect(form.locator('[data-ssh-fresh]')).toHaveCount(0);
      await expect(save).toBeDisabled();
      await expectNoPassword(page);

      // Retyped: the retry is a new Save click, a new window, and it carries the password.
      await pw.fill(RELAY_PW);
      await expect(save).toBeEnabled();
      await clickFresh(page, save);
      await expect(toast(page, 'Mail settings saved.')).toBeVisible();
      await expect(pw).toHaveValue('');
      await expect(form.locator('#mail-dkim-rotate')).toHaveValue('4320h');
      expect(routes.authorizes).toHaveLength(2);
      const puts = routes.sent.filter((s) => s.path === '/api/mail/settings');
      expect(puts).toHaveLength(2);
      expect(puts[0]!.body).toMatchObject({ dkim_rotate: '4320h', code: FRESH_CODE, relay: { password: RELAY_PW } });
      // The retry carries the password the admin typed again.
      expect(puts[1]!.body).toMatchObject({ dkim_rotate: '4320h', code: FRESH_CODE, relay: { password: RELAY_PW } });
      await expectNoPassword(page);
      allowFailedLoad(pageErrors, 403);
    });

    test('sensitive save: a blocked popup', async ({ page }) => {
      const routes = await routeMail(page, 'popup-blocked');
      await openMail(page);
      const form = card(page, 'mail-sensitive');
      await form.locator('#mail-former-retention').fill('1440h');
      await form.locator('[data-mail-act="sensitive-save"]').click();
      await expect(form.getByRole('alert').filter({ hasText: BLOCKED })).toBeVisible();
      await expect(form.locator('#mail-former-retention')).toHaveValue('1440h');
      expect(routes.authorizes).toEqual([]);
      expect(routes.sent).toEqual([]);
    });

    test('mass removal', async ({ page }) => {
      const routes = await routeMail(page, 'pending');
      await openMail(page);
      const guard = root(page).locator('[data-mail-pending]');
      await expect(guard).toContainText('Removing 3 mailboxes at once waits for your confirmation');
      await expect(guard).toContainText(
        'carla (mail passwords revoked), dave (mail passwords revoked), erin (revoking failed: retrying)'
      );
      const go = guard.locator('[data-mail-act="confirm-removal"]');
      await expect(go).toBeDisabled();
      await expect(go).toHaveAttribute('data-mail-phrase', REMOVAL_PHRASE);
      await guard.locator('[data-mail-removal-phrase]').fill('remove 3');
      await expect(go).toBeDisabled();
      await guard.locator('[data-mail-removal-phrase]').fill(REMOVAL_PHRASE);
      await expect(go).toBeEnabled();
      await expectNoA11yViolations(page);

      await clickFresh(page, go);
      await expect(toast(page, 'Confirmed: the mailboxes are removed with the next update.')).toBeVisible();
      await expect(guard).toContainText('Confirmed: the removal goes with the next update.');
      await expect(guard.locator('[data-mail-removal]')).toHaveCount(0);
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual(['POST /api/mail/confirm-removal']);
      expect(routes.sent[0]!.body).toMatchObject({
        accounts: PENDING.accounts.map((a) => a.uuid),
        confirm: REMOVAL_PHRASE,
        code: FRESH_CODE,
      });
      await expectNoHorizontalScroll(page);
    });

    test('empty state: nothing wired', async ({ page }) => {
      const routes = await routeMail(page, 'none');
      await openMail(page);
      const none = root(page).locator('[data-mail-state="none"]');
      await expect(none).toContainText('No mail server is wired');
      await expect(none.locator('[data-mail-marketplace]')).toHaveAttribute(
        'href',
        '/apps/?view=marketplace&filter=mail'
      );
      await expect(none.locator('[data-mail-instances] a').filter({ hasText: 'Home' })).toHaveAttribute(
        'href',
        `/apps/instance/?id=${MAILCOW}&tab=mail`
      );
      await expect(status(page)).toHaveText('No mail server is wired');
      await expect(act(page, 'switch')).toHaveCount(0);
      // The forms still render; no former accounts can be read.
      await expect(card(page, 'mail-settings')).toBeVisible();
      await expect(card(page, 'mail-former')).toContainText('No former accounts.');
      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('empty state: mail off', async ({ page }) => {
      await routeMail(page, 'off');
      await openMail(page);
      await expect(root(page).locator('[data-mail-off]')).toContainText('Mail is off');
      await expect(root(page).locator('[data-mail-off]')).toContainText('./portcullis mail enable');
      await expect(status(page)).toHaveText('Mail is off');
      // The Hub saves with mail off: every other card renders.
      for (const id of ['mail-domains', 'mail-settings', 'mail-sensitive', 'mail-former'])
        await expect(card(page, id)).toBeVisible();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('empty state: Kubernetes', async ({ page }) => {
      await routeMail(page, 'kube');
      await openMail(page);
      await expect(root(page).locator('[data-mail-kube]')).toContainText("Mail isn't available on Kubernetes yet");
      await expect(status(page)).toHaveText("Mail isn't available on Kubernetes yet");
      // Only the server card: no jump links, no form.
      await expect(root(page).locator('section[id]')).toHaveCount(1);
      await expect(root(page).getByRole('navigation', { name: 'On this page' })).toHaveCount(0);
      await expect(root(page).locator('input, select, textarea')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('old hash #settings/mail lands here', async ({ page }) => {
      await routeMail(page, 'wired');
      // The Hub's root first, its link prefetches done, then the old link's hash.
      await page.goto(HUB_URL);
      await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#settings/mail`);
      await page.waitForURL(`${HUB_URL}settings/?section=mail`);
      expect(new URL(page.url()).hash).toBe('');
      await expect(page.locator('#tab-settings h1')).toHaveText('Settings');
      await expect(card(page, 'mail-server')).toBeVisible();
      await settle(page);
    });

    test('impersonating', async ({ page }) => {
      const routes = await routeMail(page, 'impersonating');
      await openMail(page);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();

      // The cards still read.
      await expect(root(page).locator('[data-mail-label]')).toHaveText('Stalwart');
      await expect(root(page).locator('[data-mail-former-row]')).toHaveCount(2);

      // Switch…, Unwire…, Retry, the admin view and Remove the mailboxes.
      for (const a of ['switch', 'unwire', 'retry-void', 'confirm-removal']) await expectReadOnly(act(page, a));
      await expectReadOnly(root(page).locator('[data-mail-admin-view-open]'));
      // Save groups, Turn on and Turn off….
      const domainActs = root(page).locator('[data-mail-act^="domain-"]');
      await expect(domainActs).toHaveCount(5);
      for (const b of await domainActs.all()) await expectReadOnly(b);
      // Both Saves and both Discards.
      for (const id of ['mail-settings', 'mail-sensitive']) {
        await expectReadOnly(card(page, id).locator('[data-mail-act$="-save"]'));
        await expectReadOnly(card(page, id).getByRole('button', { name: 'Discard' }));
      }
      // The fields can't be edited either.
      await expect(card(page, 'mail-settings').locator('#mail-reject')).toBeDisabled();
      await expect(card(page, 'mail-sensitive').locator('#mail-relay-pw')).toBeDisabled();

      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });
  });
}
