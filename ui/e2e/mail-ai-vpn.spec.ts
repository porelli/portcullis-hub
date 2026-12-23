/**
 * The instance page's Mail, AI and VPN tabs (Plan 3f) in every project
 * ({chromium, webkit, firefox} × {phone 390×844, desktop 1440×900}) and
 * both themes, against the fixture Hub with the scenarios of
 * mail-ai-vpn-fixtures.ts: the read-only admin view's new tab and its
 * ticket hand-over (over a MessageChannel only, never in a URL), the
 * blocked pop-up's inline alert (nothing posted), Unwire…'s dialog (focus
 * on Cancel), the held template's confirm (the exact id, then the fresh
 * sign-in from the click), the AI tab's dialogs (never window.confirm),
 * the VPN assign refused inline, the old #apps/<id>/<tab> links, the tabs
 * at 390 px and 1440 px, and impersonation (Review Focus 6). The helpers'
 * guard fails any test on a console error or CSP violation.
 */
import type { Locator, Page } from '@playwright/test';
import { allowFailedLoad } from './apps-fixtures';
import {
  ADMIN_URL,
  ASSIGN_REFUSAL,
  BLOCK_HASH,
  COMPANION,
  FAMILY,
  GITEA,
  HELD_REASON,
  LEAVER,
  MAILCOW,
  MAILCOW_REFUSALS,
  MAIL_WARNING,
  NETBIRD,
  OUTSIDE_IP,
  STALWART,
  TICKET,
  UNSUPPORTED,
  routeMailAIVPN as routeScenario,
  type MailAIVPNRoutes,
  type Scenario,
} from './mail-ai-vpn-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, settle, test } from './helpers';
import { FRESH_CLIENT, FRESH_CODE } from './updates-fixtures';

const READ_ONLY = 'Read-only while impersonating';
const BLOCKED =
  "Your browser blocked the admin view's new tab. Allow pop-ups for this page, then click again. (No ticket was asked for.)";

declare global {
  interface Window {
    __pcTickets?: string[];
    __pcOrigins?: string[];
  }
}

/** The current test's routes (its failed answers are reported after it). */
let current: MailAIVPNRoutes | undefined;
async function routeMailAIVPN(page: Page, scenario: Scenario): Promise<MailAIVPNRoutes> {
  current = await routeScenario(page, scenario);
  return current;
}

/**
 * The guard's "Failed to load resource" line names no URL: each failed
 * answer is annotated, and one this suite never answers on purpose (a 404
 * or a 5xx: a GET nothing routes) is printed too, so a failing run says
 * which it was. Quiet on a passing run; the guard itself is unchanged.
 */
test.afterEach(async ({}, testInfo) => {
  const failures = current?.failures ?? [];
  current = undefined;
  for (const f of failures) testInfo.annotations.push({ type: 'failed answer', description: f });
  const unrouted = failures.filter((f) => /^(404|5\d\d) /.test(f));
  if (unrouted.length) {
    console.log(`[${testInfo.project.name}] ${testInfo.title}: unrouted answers:\n  ${unrouted.join('\n  ')}`);
  }
});

/** The shell is up, the instance's header shows and the tab's pane is drawn. */
async function openTab(page: Page, tab: string, id: string) {
  await page.goto(new URL(`apps/instance/?id=${id}&tab=${tab}`, HUB_URL).href);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await expect(page.locator('[data-page-head] h1')).toBeVisible();
  await expect(page.locator(`[data-ipane=${tab}]`)).toBeVisible();
  await expect(page.locator(`[data-ptab=${tab}]`)).toHaveAttribute('aria-current', 'page');
}

/** A write control: disabled, and described by a "Read-only while impersonating" line. */
async function expectReadOnly(control: Locator) {
  await expect(control).toBeDisabled();
  const ids = ((await control.getAttribute('aria-describedby')) || '').split(/\s+/).filter(Boolean);
  const reasons = await control
    .page()
    .evaluate((list) => list.map((id) => document.getElementById(id)?.textContent || ''), ids);
  expect(reasons, 'the read-only reason it points at').toContain(READ_ONLY);
}

const writesTo = (sent: { method: string; path: string; body: unknown }[], path: string) =>
  sent.filter((s) => s.path === path);

/** Every native dialog (alert, confirm, prompt) the page opens: none may open. */
function nativeDialogs(page: Page): string[] {
  const seen: string[] = [];
  page.on('dialog', (d) => {
    seen.push(`${d.type()}: ${d.message()}`);
    void d.dismiss();
  });
  return seen;
}

/**
 * The hellos posted while the new tab is still about:blank (or loading)
 * go to a window of another origin than ADMIN_URL's: the browser drops
 * them, as the hand-over intends (targetOrigin is the view's origin), and
 * Chromium logs each drop on the sender's console. Only those lines are
 * dropped from the guard's errors; every other error still fails the test.
 */
function allowDroppedHellos(errors: string[]) {
  const origin = new URL(ADMIN_URL).origin;
  // Firefox quotes with ‘ ’, Chromium with ': compare with straight quotes.
  const mine = (raw: string) => {
    const e = raw.replace(/[‘’]/g, "'");
    return (
      e.includes("Failed to execute 'postMessage' on 'DOMWindow'") &&
      e.includes(`The target origin provided ('${origin}') does not match the recipient window's origin`)
    );
  };
  for (let i = errors.length - 1; i >= 0; i--) if (mine(errors[i]!)) errors.splice(i, 1);
}

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('admin view opens a new tab and hands the ticket over', async ({ page, pageErrors }) => {
      const routes = await routeMailAIVPN(page, 'mail-wired');
      await openTab(page, 'mail', STALWART);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const tab = page.locator('[data-mail-tab]');
      await expect(tab.locator('[data-mail-warning]')).toHaveText(MAIL_WARNING);
      await expect(tab.locator('[data-mail-mode]')).toHaveText('wired · 3 domains');
      await expect(tab.locator('[data-mail-void-text]')).toContainText("the provider didn't answer");
      const card = page.locator('[data-mail-admin-view]');
      await expect(card.locator('[data-mail-admin-view-warning]')).toContainText("Stalwart's own admin screen is read-only here.");
      const open = card.locator('[data-mail-admin-view-open]');
      await expect(open).toHaveText("Open Stalwart's admin (read-only)");
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // The tab opens from the click itself, then the ticket is asked for.
      const [popup] = await Promise.all([page.waitForEvent('popup'), open.click()]);
      await popup.waitForURL(ADMIN_URL);
      // The stub start page answered "ready" on a port: the ticket came over it, once.
      await expect.poll(() => popup.evaluate(() => window.__pcTickets ?? [])).toEqual([TICKET]);
      const hubOrigin = new URL(HUB_URL).origin;
      const origins = await popup.evaluate(() => window.__pcOrigins ?? []);
      expect(origins.length).toBeGreaterThan(0);
      expect(new Set(origins)).toEqual(new Set([hubOrigin]));
      // The hand-over ended: the button is back, nothing inline.
      await expect(open).toHaveText("Open Stalwart's admin (read-only)");
      await expect(open).toBeEnabled();
      await expect(card.getByRole('alert')).toHaveCount(0);
      // No second ticket arrives later (the other channels were closed).
      await page.waitForTimeout(600);
      expect(await popup.evaluate(() => window.__pcTickets ?? [])).toEqual([TICKET]);

      // One POST {}; the tab loaded the bare start page.
      expect(writesTo(routes.sent, '/api/mail/admin-view')).toEqual([
        { method: 'POST', path: '/api/mail/admin-view', body: {} },
      ]);
      expect(routes.adminLoads).toEqual([ADMIN_URL]);
      expect(popup.url()).toBe(ADMIN_URL);
      // The ticket is in no request URL and in neither storage of the Hub's page.
      expect(routes.urls.filter((u) => u.includes(TICKET))).toEqual([]);
      const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
      expect(stored).not.toContain(TICKET);
      await expectNoA11yViolations(page);
      await popup.close();
      allowDroppedHellos(pageErrors);
    });

    test('blocked pop-up shows the inline alert and posts nothing', async ({ page }) => {
      const routes = await routeMailAIVPN(page, 'mail-wired');
      await openTab(page, 'mail', STALWART);
      const card = page.locator('[data-mail-admin-view]');
      const open = card.locator('[data-mail-admin-view-open]');
      await expect(open).toBeEnabled();
      // The browser blocks the new tab: window.open answers null.
      await page.evaluate(() => {
        window.open = () => null;
      });
      await open.click();
      await expect(card.getByRole('alert')).toHaveText(BLOCKED);
      await expect(open).toBeEnabled();
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      expect(writesTo(routes.sent, '/api/mail/admin-view')).toEqual([]);
      expect(routes.adminLoads).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('unwire asks in a dialog with Cancel focused', async ({ page }) => {
      const native = nativeDialogs(page);
      const routes = await routeMailAIVPN(page, 'mail-wired');
      await openTab(page, 'mail', STALWART);
      const unwire = page.locator('[data-mailp-act=unwire]');
      await expect(page.locator('[data-mail-drain]')).toBeChecked();

      await unwire.click();
      const dialog = page.getByRole('dialog', { name: `Unwire ${STALWART} as the mail server?` });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Every mail domain drains first; the provider stops once they are all off.');
      await expect(dialog).toContainText('Every mail password is voided.');
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await expect(dialog.locator('#cf-approve')).toHaveText('Unwire');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Cancel: nothing sent.
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
      expect(writesTo(routes.sent, `/api/instances/${STALWART}/mail-provider`)).toEqual([]);

      // Without draining: the words say so; Unwire sends {wired: false, drain: false}.
      await page.locator('[data-mail-drain]').uncheck();
      await unwire.click();
      await expect(dialog).toContainText('Mail stops now: senders may bounce.');
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await dialog.locator('#cf-approve').click();
      await expect(dialog).toBeHidden();
      expect(writesTo(routes.sent, `/api/instances/${STALWART}/mail-provider`)).toEqual([
        { method: 'PUT', path: `/api/instances/${STALWART}/mail-provider`, body: { wired: false, drain: false } },
      ]);
      expect(native).toEqual([]);
    });

    test('held confirm: typed id then the fresh-auth pop-up from the click', async ({ page }) => {
      const routes = await routeMailAIVPN(page, 'mail-held');
      await openTab(page, 'mail', STALWART);
      await expect(page.locator('[data-mail-held-reason]')).toHaveText(HELD_REASON + '.');
      const form = page.locator('[data-mail-wire-form]');
      const go = form.locator('[data-mailp-act=wire]');
      await expect(go).toHaveText('Confirm the updated template');
      await expect(page.locator('[data-mail-admin-view]')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // A wrong id: said inline, no sign-in, nothing sent; the typed id kept.
      const typed = page.locator('#mailp-confirm');
      await typed.fill('stalwar');
      await go.click();
      const status = page.locator('[data-mailp-status]');
      await expect(status.getByRole('alert')).toHaveText(`Type the instance id ${STALWART} to confirm.`);
      await expect(typed).toHaveValue('stalwar');
      expect(routes.authorizes).toEqual([]);
      expect(writesTo(routes.sent, `/api/instances/${STALWART}/mail-provider`)).toEqual([]);
      await expectNoA11yViolations(page);

      // The exact id: the fresh sign-in pop-up opens from the click; then the PUT carries the proof.
      await typed.fill(STALWART);
      const [popup] = await Promise.all([page.waitForEvent('popup'), go.click()]);
      await expect.poll(() => popup.isClosed()).toBe(true);
      await expect.poll(() => routes.authorizes.length).toBe(1);
      const q = routes.authorizes[0]!.searchParams;
      expect(q.get('client_id')).toBe(FRESH_CLIENT);
      expect(q.get('redirect_uri')).toBe(HUB_URL);
      expect(q.get('prompt')).toBe('login');

      const path = `/api/instances/${STALWART}/mail-provider`;
      await expect.poll(() => writesTo(routes.sent, path).length).toBe(1);
      const sent = writesTo(routes.sent, path)[0]!;
      expect(sent.method).toBe('PUT');
      const b = sent.body as Record<string, unknown>;
      expect(b).toMatchObject({ wired: true, confirm: STALWART, block_hash: BLOCK_HASH, code: FRESH_CODE, nonce: q.get('nonce') });
      expect(b.code_verifier).toMatch(/^[A-Za-z0-9_-]{86}$/);
      await expect(status.getByRole('alert')).toHaveCount(0);
    });

    test('mail refused: the reasons in words, no wire form', async ({ page }) => {
      await routeMailAIVPN(page, 'mail-refused');
      await openTab(page, 'mail', MAILCOW);
      await expect(page.locator('[data-mail-mode]')).toHaveText("not this server's mail server");
      const refused = page.locator('[data-mail-refused] li');
      await expect(refused).toHaveText(MAILCOW_REFUSALS);
      await expect(page.locator('[data-mail-wire-form]')).toHaveCount(0);
      await expect(page.locator('[data-mail-admin-view]')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('AI dialogs replace confirm()', async ({ page }) => {
      const native = nativeDialogs(page);
      const routes = await routeMailAIVPN(page, 'ai');
      await openTab(page, 'ai', FAMILY);
      const card = page.locator(`[data-ai-companion="${COMPANION}"]`);
      await expect(card).toBeVisible();
      await expect(page.locator('[data-ai-restart-note]')).toContainText('The app is running');
      // The activity: no person and no client said in words.
      const activity = page.locator('[data-ai-activity]');
      await expect(activity).toContainText('(no valid token)');
      await expect(activity).toContainText('unknown');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Save while the app runs: a dialog, Cancel focused; Cancel sends nothing.
      await card.locator('[data-ai-save]').click();
      const save = page.getByRole('dialog', { name: `Save AI support for ${COMPANION}?` });
      await expect(save).toContainText(`The app is running: saving AI support for ${COMPANION} restarts it.`);
      await expect(save.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await expectNoA11yViolations(page);
      await save.getByRole('button', { name: 'Cancel' }).click();
      await expect(save).toBeHidden();
      expect(writesTo(routes.sent, `/api/instances/${FAMILY}/ai`)).toEqual([]);
      await card.locator('[data-ai-save]').click();
      await save.locator('#cf-approve').click();
      await expect(save).toBeHidden();
      await expect(card.locator('[data-ai-result]')).toContainText('Saved: the app restarted.');
      expect(writesTo(routes.sent, `/api/instances/${FAMILY}/ai`).map((s) => s.body)).toEqual([
        { companions: { [COMPANION]: { enabled: true, mode: 'read_write' } } },
      ]);

      // Revoke everyone's credentials: a red Revoke, Cancel focused.
      await card.locator('[data-ai-revoke]').click();
      const revoke = page.getByRole('dialog', { name: 'Revoke AI credentials now?' });
      await expect(revoke).toContainText(`Revoke everyone's AI credentials for ${COMPANION} now (revoke_all)?`);
      await expect(revoke.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await revoke.locator('#cf-approve').click();
      await expect(revoke).toBeHidden();
      expect(writesTo(routes.sent, `/api/instances/${FAMILY}/ai/revoke`).map((s) => s.body)).toEqual([{ companion: COMPANION }]);

      // Dismiss a leaver.
      await card.locator(`[data-ai-dismiss][data-user="${LEAVER}"]`).click();
      const dismiss = page.getByRole('dialog', { name: `Dismiss ${LEAVER}?` });
      await expect(dismiss).toContainText('Only do this once their account was deactivated or deleted in the app');
      await expect(dismiss.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await dismiss.locator('#cf-approve').click();
      await expect(dismiss).toBeHidden();
      expect(writesTo(routes.sent, `/api/instances/${FAMILY}/ai/dismiss`).map((s) => s.body)).toEqual([
        { user: LEAVER, companion: COMPANION },
      ]);
      expect(native).toEqual([]);
    });

    test('AI off server-wide and AI unsupported say why in words', async ({ page }) => {
      await routeMailAIVPN(page, 'ai-off');
      await openTab(page, 'ai', FAMILY);
      await expect(page.locator('[data-ai-greyed]')).toContainText('AI support is off on this Portcullis');
      await expect(page.locator('[data-ai-goto-settings]')).toHaveAttribute('href', '/settings/?section=ai');
      await expect(page.locator('[data-ai-sw]')).toBeDisabled();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      await openTab(page, 'ai', GITEA);
      await expect(page.locator('[data-ai-unsupported]')).toHaveText(`Not available for this app: ${UNSUPPORTED}`);
      await expect(page.locator('[data-ai-alternative]')).toContainText('gitea-mcp');
      await expect(page.locator('[data-ai-providers-sel]')).toBeVisible();
      await expect(page.locator('[data-ai-companion]')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('VPN assign refusal inline', async ({ page, pageErrors }) => {
      const routes = await routeMailAIVPN(page, 'vpn');
      await openTab(page, 'vpn', NETBIRD);
      await expect(page.locator(`[data-vpn-provider=${NETBIRD}]`)).toContainText('14 (9 online)');
      await expect(page.locator('[data-vpn-ip="100.64.0.20"]')).toBeVisible();
      await expect(page.locator('[data-vpn-dns] [data-vpn-act=dns-ack]')).toBeVisible();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      const row = page.locator('[data-vpn-assign]');
      const ip = row.locator('[data-vpn-s-ip]');
      const user = row.locator('[data-vpn-s-user]');
      const name = row.locator('[data-vpn-s-name]');
      await ip.fill(OUTSIDE_IP);
      await user.fill('lea');
      await user.press('Escape');
      await name.fill('nas-2');
      await row.locator('[data-vpn-act=assign]').click();
      const dialog = page.getByRole('dialog', { name: `Assign ${OUTSIDE_IP}?` });
      await expect(dialog).toContainText(`Traffic from ${OUTSIDE_IP} counts as lea's device nas-2.`);
      await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
      await dialog.locator('#cf-approve').click();
      await expect(dialog).toBeHidden();

      // The refusal stays in the row, with what was typed; no toast.
      const alert = row.getByRole('alert');
      await expect(alert).toHaveText(ASSIGN_REFUSAL);
      await expect(ip).toHaveValue(OUTSIDE_IP);
      await expect(user).toHaveValue('lea');
      await expect(name).toHaveValue('nas-2');
      await expect(ip).toHaveAttribute('aria-invalid', 'true');
      await expect(ip).toHaveAttribute('aria-describedby', (await alert.getAttribute('id'))!);
      await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
      expect(writesTo(routes.sent, `/api/instances/${NETBIRD}/vpn-static/${OUTSIDE_IP}`)).toEqual([
        { method: 'PUT', path: `/api/instances/${NETBIRD}/vpn-static/${OUTSIDE_IP}`, body: { user: 'lea', name: 'nas-2' } },
      ]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 400);
    });

    test('old hashes #apps/stalwart/mail, #apps/nextcloud-family/ai, #apps/netbird/vpn land on their tabs', async ({
      page,
    }) => {
      await routeMailAIVPN(page, 'mail-wired');
      for (const [id, tab, ready] of [
        [STALWART, 'mail', '[data-mail-tab]'],
        [FAMILY, 'ai', '[data-ai-companion]'],
        [NETBIRD, 'vpn', '[data-vpn-provider]'],
      ] as const) {
        // The Hub's root first, its link prefetches done, then the old link's hash.
        await page.goto(HUB_URL);
        await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
        await settle(page);
        await page.goto(`${HUB_URL}#apps/${id}/${tab}`);
        await page.waitForURL((u) => u.pathname === '/apps/instance/' && u.searchParams.get('tab') === tab);
        expect(new URL(page.url()).searchParams.get('id')).toBe(id);
        await expect(page.locator(`[data-ipane=${tab}]`)).toBeVisible();
        await expect(page.locator(`[data-ptab=${tab}]`)).toHaveAttribute('aria-current', 'page');
        await expect(page.locator(ready).first()).toBeVisible();
        await expectNoHorizontalScroll(page);
        await settle(page);
      }
      await expectNoA11yViolations(page);
    });

    // One test per tab, one load each: the page is resized in place (no
    // navigation between the checks, so no prefetch is cut short).
    for (const [id, tab, ready] of [
      [STALWART, 'mail', '[data-mail-admin-view]'],
      [MAILCOW, 'mail', '[data-mail-refused]'],
      [FAMILY, 'ai', '[data-ai-activity]'],
      [GITEA, 'ai', '[data-ai-providers-sel]'],
      [NETBIRD, 'vpn', '[data-vpn-static]'],
    ] as const) {
      test(`${id} ${tab} tab at 390 px and 1440 px: axe and no horizontal scroll`, async ({ page }) => {
        await routeMailAIVPN(page, 'mail-wired');
        await page.setViewportSize({ width: 390, height: 844 });
        await openTab(page, tab, id);
        for (const width of [390, 1440]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          await expect(page.locator(ready).first()).toBeVisible();
          await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
          await expectNoHorizontalScroll(page);
          await expectNoA11yViolations(page);
        }
      });
    }

    test('impersonating: every write on the Mail, AI and VPN tabs is read-only, every view still reads', async ({
      page,
    }) => {
      const routes = await routeMailAIVPN(page, 'impersonating');

      // Mail: Retry, Open … admin (it mints an audited ticket), Confirm the updated template and Unwire….
      await openTab(page, 'mail', STALWART);
      await expect(page.locator('#pc-imp-banner')).toBeVisible();
      await expect(page.locator('[data-mail-held-reason]')).toHaveText(HELD_REASON + '.');
      for (const sel of [
        '[data-mailp-act=retry-void]',
        '[data-mail-admin-view-open]',
        '[data-mailp-act=wire]',
        '[data-mailp-act=unwire]',
      ]) {
        await expectReadOnly(page.locator(sel));
      }
      // The typed id still types (a read-only page is still readable).
      await page.locator('#mailp-confirm').fill(STALWART);
      await expectReadOnly(page.locator('[data-mailp-act=wire]'));
      expect(routes.reads(`/api/instances/${STALWART}/mail-provider`)).toBeGreaterThan(0);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // AI: Save, Revoke… and Dismiss…; the activity still reads.
      await openTab(page, 'ai', FAMILY);
      const card = page.locator(`[data-ai-companion="${COMPANION}"]`);
      await expect(card).toBeVisible();
      await expectReadOnly(card.locator('[data-ai-save]'));
      await expectReadOnly(card.locator('[data-ai-revoke]'));
      await expectReadOnly(card.locator(`[data-ai-dismiss][data-user="${LEAVER}"]`));
      await expect(page.locator('[data-ai-activity]')).toContainText('(no valid token)');
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // AI unsupported: the model providers' Save.
      await openTab(page, 'ai', GITEA);
      await expect(page.locator('[data-ai-prov-sel]').first()).toBeVisible();
      await expectReadOnly(page.locator('[data-ai-prov-sel-save]'));
      await expectNoA11yViolations(page);

      // VPN: Save…, Assign…, Remove and I configured them.
      await openTab(page, 'vpn', NETBIRD);
      await expect(page.locator('[data-vpn-ip="100.64.0.20"]')).toBeVisible();
      for (const act of ['wire', 'assign', 'unassign', 'dns-ack']) {
        await expectReadOnly(page.locator(`[data-vpn-act=${act}]`));
      }
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Nothing was written (every write to /api/ is recorded, answered or not).
      expect(routes.sent).toEqual([]);
    });
  });
}
