/**
 * The confirm page (Plan 8) in every project ({chromium, webkit, firefox} ×
 * {phone 390×844, desktop 1440×900}) and both themes, against the fixture
 * Hub with the scenarios of audit-confirm-fixtures.ts: the real Hub's
 * /confirm/<id> 303 to /confirm/?id=<id> and the strict page's headers
 * (no-store, X-Frame-Options DENY, form-action 'none' on the Hub, never
 * 'self' on people), the focused layout (no sidebar), approve (core e2e's
 * path: #cf-typed, #cf-approve, the fresh sign-in popup, then
 * [data-state="approved"]), decline during the sign-in (no approve is ever
 * posted), the refusal up front, the decided states, not found, pop-ups
 * blocked, impersonation on people.<domain> (#pc-imp-banner first, both
 * buttons off with the reason) and a long target and arguments on a phone.
 * The helpers' guard fails any test on a console error or CSP violation.
 */
import type { Locator, Page, Response } from '@playwright/test';
import { allowFailedLoad } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME, PEOPLE_URL } from './fixtures-hub';
import { expect, expectNoA11yViolations, expectNoHorizontalScroll, test } from './helpers';
import {
  APPROVED,
  AUTHORIZE_URL,
  COMPANION,
  COMPANION_TYPED,
  CONSUMED,
  EXPIRED,
  FRESH_CLIENT,
  FRESH_CODE,
  LONG_TARGET,
  PENDING,
  PENDING_TYPED,
  REFUSAL,
  UNKNOWN,
  fixture,
  routeAuditConfirm,
} from './audit-confirm-fixtures';
import type { ConfirmationView } from '@portcullis/api';

const CONFIRMATIONS = '/api/me/confirmations/';

/** <root>confirm/<id>: the Hub's 303, then the page with its request drawn. */
async function openConfirm(page: Page, id: string, root = HUB_URL): Promise<Response> {
  const res = await page.goto(`${root}confirm/${id}`);
  expect(res, 'the page answered').not.toBeNull();
  await page.waitForURL(`${root}confirm/?id=${id}`);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  return res!;
}

/** The strict page's headers (contract §15.6). */
function expectStrict(res: Response, formAction: 'none' | 'not-self') {
  const h = res.headers();
  expect(h['cache-control']).toBe('no-store');
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['referrer-policy']).toBe('no-referrer');
  const csp = h['content-security-policy'] || '';
  expect(csp).toContain("frame-ancestors 'none'");
  const fa = /(?:^|;)\s*form-action ([^;]*)/.exec(csp)?.[1]?.trim() ?? '';
  if (formAction === 'none') expect(fa).toBe("'none'");
  else {
    expect(fa).not.toBe('');
    expect(fa).not.toContain("'self'");
  }
}

/** A click that opens the fresh sign-in popup from the click itself. */
async function clickFresh(page: Page, control: Locator) {
  const [popup] = await Promise.all([page.waitForEvent('popup'), control.click()]);
  return popup;
}

/** The element never scrolls sideways. */
async function expectFits(el: Locator) {
  const { scrollWidth, clientWidth } = await el.evaluate((n) => ({ scrollWidth: n.scrollWidth, clientWidth: n.clientWidth }));
  expect(scrollWidth, `scrollWidth ${scrollWidth} > clientWidth ${clientWidth}`).toBeLessThanOrEqual(clientWidth);
}

const confirm = (page: Page) => page.locator('#confirm');
const stateText = (page: Page) => page.locator('#cf-state-text');
const status = (page: Page) => page.locator('#cf-status');

for (const theme of ['dark', 'light'] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => window.localStorage.setItem('pc-theme', t), theme);
    });

    test('confirm redirect and page', async ({ page }) => {
      const routes = await routeAuditConfirm(page, 'pending');

      // The real Hub: /confirm/<id> → 303 → /confirm/?id=<id>, no-store; on both listeners.
      for (const root of [HUB_URL, PEOPLE_URL]) {
        const id = root === HUB_URL ? PENDING : COMPANION;
        const r = await page.request.get(`${root}confirm/${id}`, { maxRedirects: 0 });
        expect(r.status()).toBe(303);
        expect(r.headers()['location']).toBe(`/confirm/?id=${id}`);
        expect(r.headers()['cache-control']).toBe('no-store');
        expect(r.headers()['referrer-policy']).toBe('no-referrer');
      }

      const res = await openConfirm(page, PENDING);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expectStrict(res, 'none');

      // The focused layout: no sidebar, no drawer.
      await expect(page.locator('#pc-sidebar')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Open navigation' })).toHaveCount(0);

      // The request, as the mockup draws it.
      await expect(confirm(page)).toHaveAttribute('data-state', 'pending');
      await expect(confirm(page)).toHaveAttribute('data-id', PENDING);
      await expect(confirm(page)).toHaveAttribute('data-typed', PENDING_TYPED);
      await expect(confirm(page)).toHaveAttribute('data-authorize-url', AUTHORIZE_URL);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Confirm an AI action');
      const req = page.getByRole('region', { name: 'The request' });
      await expect(req).toContainText('portcullis__instance_delete');
      await expect(req).toContainText('Nextcloud \u00b7 Family (nextcloud-family)');
      await expect(req).toContainText('claude-desktop at 22 Dec 2026, 11:43:10');
      await expect(req).toContainText('22 Dec 2026, 11:53:10');
      await expect(page.locator('#cf-cons-h + ul li')).toHaveCount(4);
      await expect(page.locator('#cf-args')).toHaveText(
        '{\n  "backup_first": true,\n  "instance": "nextcloud-family",\n  "keep_volumes": false\n}'
      );
      await expect(page.locator('#cf-approve')).toBeDisabled();
      await expect(page.locator('#cf-decline')).toBeEnabled();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // The people listener's page: its own strict headers (form-action never 'self').
      const pres = await openConfirm(page, COMPANION, PEOPLE_URL);
      expectStrict(pres, 'not-self');
      await expect(page.locator('#pc-sidebar')).toHaveCount(0);
      await expect(confirm(page)).toHaveAttribute('data-typed', COMPANION_TYPED);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      expect(routes.sent).toEqual([]);
    });

    test('approve', async ({ page }) => {
      const routes = await routeAuditConfirm(page, 'pending');
      await openConfirm(page, PENDING);
      await page.locator('#cf-typed').fill('delete nextcloud');
      await expect(page.locator('#cf-approve')).toBeDisabled();
      await page.locator('#cf-typed').fill(PENDING_TYPED);
      await expect(page.locator('#cf-approve')).toBeEnabled();
      const popup = await clickFresh(page, page.locator('#cf-approve'));
      await expect.poll(() => popup.isClosed()).toBe(true);
      await expect(page.locator('[data-state="approved"]')).toHaveCount(1);
      await expect(stateText(page)).toHaveText(
        'Approved. Go back to your AI client and ask it to try again.This approval works once, for exactly these arguments, until 11:53.'
      );
      await expect(page.locator('#cf-typed')).toHaveCount(0);

      // The popup asked for a fresh sign-in with the confirmation's client.
      expect(routes.authorizes).toHaveLength(1);
      const q = routes.authorizes[0]!.searchParams;
      expect(q.get('client_id')).toBe(FRESH_CLIENT);
      expect(q.get('redirect_uri')).toBe(HUB_URL);
      expect(q.get('prompt')).toBe('login');
      expect(q.get('max_age')).toBe('0');

      // One POST: the typed text and the proof.
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual([`POST ${CONFIRMATIONS}${PENDING}`]);
      const b = routes.sent[0]!.body as Record<string, unknown>;
      expect(Object.keys(b).sort()).toEqual(['code', 'code_verifier', 'decision', 'nonce', 'typed']);
      expect(b).toMatchObject({ decision: 'approve', typed: PENDING_TYPED, code: FRESH_CODE, nonce: q.get('nonce') });
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('decline during the flow', async ({ page }) => {
      const routes = await routeAuditConfirm(page, 'pending', { holdSignIn: true });
      await openConfirm(page, PENDING);
      await page.locator('#cf-typed').fill(PENDING_TYPED);
      const popup = await clickFresh(page, page.locator('#cf-approve'));
      await expect(page.locator('#cf-decline')).toHaveText('Decline (cancels the sign-in)');
      await expect(page.locator('#cf-approve')).toBeDisabled();
      await expect(page.locator('#cf-typed')).toBeDisabled();
      await expect(status(page)).toContainText('Sign in again in the sign-in window');
      await page.locator('#cf-decline').click();
      await expect(confirm(page)).toHaveAttribute('data-state', 'declined');
      await expect(stateText(page)).toHaveText('Declined. Nothing was done.');
      await expect.poll(() => popup.isClosed()).toBe(true);

      // Only the decline went out: no approve, no proof.
      expect(routes.sent).toEqual([{ method: 'POST', path: `${CONFIRMATIONS}${PENDING}`, body: { decision: 'decline' } }]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('refusal up front', async ({ page }) => {
      const routes = await routeAuditConfirm(page, 'refusal');
      await openConfirm(page, PENDING);
      await expect(confirm(page)).toHaveAttribute('data-refusal', REFUSAL);
      await expect(page.locator('#cf-decide [data-tone="warn"]').first()).toHaveText(REFUSAL);
      await page.locator('#cf-typed').fill(PENDING_TYPED);
      await expect(page.locator('#cf-approve')).toBeDisabled();
      await expect(page.locator('#cf-decline')).toBeEnabled();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      expect(routes.authorizes).toEqual([]);
      expect(routes.sent).toEqual([]);

      // Decline still works.
      await page.locator('#cf-decline').click();
      await expect(confirm(page)).toHaveAttribute('data-state', 'declined');
      expect(routes.sent).toEqual([{ method: 'POST', path: `${CONFIRMATIONS}${PENDING}`, body: { decision: 'decline' } }]);
    });

    test('decided states', async ({ page }) => {
      const routes = await routeAuditConfirm(page, 'decided');
      for (const [id, state, words] of [
        [
          APPROVED,
          'approved',
          'Approved. Go back to your AI client and ask it to try again.This approval works once, for exactly these arguments, until 11:53.',
        ],
        [
          CONSUMED,
          'consumed',
          'This approval was already used.The AI client ran the action at 11:44. There\u2019s nothing to do here.',
        ],
        [
          EXPIRED,
          'expired',
          'This confirmation expired at 11:53. Nothing was done.Ask your AI client to try again: it gets a new link.',
        ],
      ] as const) {
        await openConfirm(page, id);
        await expect(confirm(page)).toHaveAttribute('data-state', state);
        await expect(stateText(page)).toHaveText(words);
        await expect(page.locator('#cf-decide')).toHaveCount(1);
        await expect(page.locator('#cf-decide #cf-status')).toHaveCount(1);
        for (const sel of ['#cf-typed', '#cf-approve', '#cf-decline']) await expect(page.locator(sel)).toHaveCount(0);
        await expect(page.locator('#cf-args')).toContainText('"instance": "nextcloud-family"');
        await expectNoHorizontalScroll(page);
        await expectNoA11yViolations(page);
      }
      expect(routes.sent).toEqual([]);
    });

    test('not found', async ({ page, pageErrors }) => {
      const routes = await routeAuditConfirm(page, 'not-found');
      const host = (u: string) => new URL(u).host;
      const sentence = `It doesn\u2019t exist, it\u2019s someone else\u2019s, or it was made on the other address (${host(PEOPLE_URL)} and ${host(HUB_URL)} each show only their own).`;

      // The real Hub's 404.
      await openConfirm(page, UNKNOWN);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('No such confirmation');
      await expect(page.getByText(sentence)).toBeVisible();
      await expect(confirm(page)).toHaveCount(0);
      expect(routes.reads(`${CONFIRMATIONS}${UNKNOWN}`)).toEqual(['']);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // An id that isn't one: the same page, no request.
      await page.goto(`${HUB_URL}confirm/?id=not_an_id!`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('No such confirmation');
      expect(routes.reads(`${CONFIRMATIONS}not_an_id!`)).toEqual([]);
      expect(routes.reads(`${CONFIRMATIONS}not_an_id%21`)).toEqual([]);
      expect(routes.sent).toEqual([]);
      allowFailedLoad(pageErrors, 404);
    });

    test('pop-ups blocked', async ({ page }) => {
      const routes = await routeAuditConfirm(page, 'popup-blocked');
      await openConfirm(page, PENDING);
      await page.locator('#cf-typed').fill(PENDING_TYPED);
      await page.locator('#cf-approve').click();
      await expect(status(page)).toHaveText('Allow pop-ups for this page: the fresh sign-in opens in a small window.');
      await expect(confirm(page)).toHaveAttribute('data-state', 'pending');
      // The form stays, re-enabled.
      await expect(page.locator('#cf-approve')).toBeEnabled();
      await expect(page.locator('#cf-typed')).toBeEnabled();
      expect(routes.authorizes).toEqual([]);
      expect(routes.sent).toEqual([]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test('impersonating on people', async ({ page }) => {
      const routes = await routeAuditConfirm(page, 'impersonating');
      const res = await openConfirm(page, COMPANION, PEOPLE_URL);
      expectStrict(res, 'not-self');
      const banner = page.locator('#pc-imp-banner');
      await expect(banner).toBeVisible();
      await expect(page.locator('#pc-imp-stop')).toBeVisible();

      // The banner comes first: before the header and the page, at the top.
      const order = await page.evaluate(() => {
        const b = document.getElementById('pc-imp-banner')!;
        const after = (el: Element | null) => !!el && !!(b.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
        return {
          header: after(document.querySelector('header')),
          confirm: after(document.getElementById('confirm')),
          top: Math.round(b.getBoundingClientRect().top),
        };
      });
      expect(order).toEqual({ header: true, confirm: true, top: 0 });

      // Both buttons and the field are off, with the reason.
      const reason =
        'You\u2019re signed in as anna. Confirmations can\u2019t be approved or declined while you\u2019re signed in as someone else: Stop first.';
      await expect(page.getByText(reason)).toBeVisible();
      for (const sel of ['#cf-approve', '#cf-decline']) {
        await expect(page.locator(sel)).toBeDisabled();
        await expect(page.locator(sel)).toHaveAccessibleDescription(reason);
      }
      await expect(page.locator('#cf-typed')).toBeDisabled();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      expect(routes.sent).toEqual([]);
    });

    test('phone', async ({ page }) => {
      await routeAuditConfirm(page, 'pending');
      // The request with a 63-character target and a long argument.
      const long = `/srv/${LONG_TARGET}/${LONG_TARGET}/backup.tar.zst`;
      await page.route(
        (url) => url.href === `${HUB_URL}api/me/confirmations/${PENDING}`,
        (r) => {
          if (r.request().method() !== 'GET') return r.fallback();
          const v = fixture<ConfirmationView>('hub', `_api_me_confirmations_${PENDING}.json`);
          v.target = LONG_TARGET;
          v.arguments = JSON.stringify({ host: LONG_TARGET, path: long });
          return r.fulfill({ json: v, headers: { 'Cache-Control': 'no-store' } });
        }
      );
      await openConfirm(page, PENDING);
      const target = page.getByRole('region', { name: 'The request' }).getByText(LONG_TARGET, { exact: true });
      await expect(target).toBeVisible();
      await expectFits(target);
      await expectFits(page.getByRole('region', { name: 'The request' }));
      const args = page.locator('#cf-args');
      await expect(args).toContainText(long);
      await expectFits(args);
      for (const el of [target, args]) {
        const box = await el.boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      }
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });
  });
}
