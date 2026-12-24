/**
 * The Audit and confirm page suites' scenarios (audit.spec.ts,
 * confirm.spec.ts, core-selectors.spec.ts; Plan 8). The fixture Hub
 * answers the static GETs (internal/httpapi/testdata/uismoke/next/hub/ and
 * people/), recorded from the approved mockups (audit.html,
 * confirm-page.html); TestUIFixtureHubShapes decodes each into its Go type
 * with no unknown field:
 *
 * - hub/_api_audit_all.json: the mockup's eight changes, its next
 *   AUDIT_NEXT; _api_audit_ai.json: the two made via AI;
 *   _api_audit_access.json: the merged page (six AI requests, two changes,
 *   incomplete); _api_audit_access_unavailable.json: the access log can't
 *   be read (the two via-AI changes). GET /api/audit carries its filter in
 *   the query, which the fixture Hub's path-only lookup can't see: they are
 *   read here, per filter, and answered as the Hub would;
 * - hub/_api_me_confirmations_<id>.json: the mockup's delete-instance
 *   request pending (PENDING), approved, consumed and expired; served by
 *   the fixture Hub itself (the path holds the id);
 * - people/_api_me_confirmations_<COMPANION>.json: a person's pending
 *   companion confirmation; people/_api_session_impersonating.json: the
 *   people session while an admin is signed in as anna.
 *
 * Every page is the real export, served by the real Go handlers (the
 * /confirm/<id> 303 and the strict page's headers included). What a
 * scenario changes, or what answers a write, is routed here:
 *
 * - audit, audit-access: /api/audit per filter (the two are the same
 *   routes, named for the test that uses them); the all filter's
 *   ?before=AUDIT_NEXT is the older page (AUDIT_OLDER);
 * - audit-unavailable: the access filter answers the unavailable page;
 * - audit-500: every audit read answers a 500 (the mockup's failed load);
 * - pending: the confirm page's routes (as every confirm scenario): POST
 *   /api/me/confirmations/{id} answers {state: approved} for an approve
 *   with the fresh-auth proof and the typed text, {state: declined} for a
 *   decline, else the Hub's 409 typed_mismatch or 403 fresh-auth text;
 * - refusal: PENDING's fresh_auth carries REFUSAL (the person can't pass
 *   the governing rule);
 * - decided, not-found: the fixtures (and the real 404) as they are;
 * - popup-blocked: window.open returns null (the browser blocked it);
 * - impersonating: the people session is the impersonating fixture.
 *
 * The fresh-auth popup is Plan 1's fake authorize page (as Plan 2's
 * routeFreshAuth), sent back to the redirect URI the flow asked for (the
 * Hub's root, or the people listener's /signin/), whose callback posts
 * the code to the opener. With holdSignIn it stays on the sign-in page
 * (a flow still running). Nothing leaves the machine: every non-loopback
 * request is aborted (or answered, for the authorize page). Every write to
 * /api/ is recorded.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, Request, Route } from '@playwright/test';
import type { AuditPage, ConfirmationView } from '@portcullis/api';
import type { Sent } from './apps-fixtures';
import { HUB_URL, PEOPLE_URL, REPO_ROOT } from './fixtures-hub';
import { AUTHORIZE_URL, FRESH_CLIENT, FRESH_CODE } from './updates-fixtures';

export type Scenario =
  | 'audit'
  | 'audit-access'
  | 'audit-unavailable'
  | 'audit-500'
  | 'pending'
  | 'refusal'
  | 'decided'
  | 'not-found'
  | 'popup-blocked'
  | 'impersonating';

export { AUTHORIZE_URL, FRESH_CLIENT, FRESH_CODE };

/** The mockup's pending delete-instance request (Hub listener). */
export const PENDING = '7Q2M-KDWX';
export const PENDING_TYPED = 'delete nextcloud-family';
/** The same request, decided. */
export const APPROVED = '3XQP-APRV';
export const CONSUMED = '3XQP-USED';
export const EXPIRED = '3XQP-EXPD';
/** An id with no confirmation: the real Hub's 404. */
export const UNKNOWN = '2222-NONE';
/** A person's pending companion confirmation (people listener). */
export const COMPANION = 'K4NB-PPLE';
export const COMPANION_TYPED = 'nextcloud-family';

/** The refusal shown up front (the mockup's words). */
export const REFUSAL =
  'This needs a stronger sign-in: you don\u2019t have a method it accepts yet. Add a security key on your Sign-in page, then reload this page.';

/** The longest host id the Hub accepts (63 characters): the phone check's target. */
export const LONG_TARGET = 'build-runner-of-the-very-long-named-lab-for-overflow-checks-001';

/** The all filter's first page's cursor (_api_audit_all.json's next) and the older page. */
export const AUDIT_NEXT = 'ODgxMi4w';
export const AUDIT_OLDER: AuditPage = {
  items: [
    {
      source: 'audit',
      time: '2026-12-21T17:20:00Z',
      entry: {
        time: '2026-12-21T17:20:00Z',
        actor: 'admin',
        action: 'user.create',
        target: 'dad',
        detail: 'created dad',
        result: 'ok',
      },
    },
    {
      source: 'audit',
      time: '2026-12-21T17:18:00Z',
      entry: {
        time: '2026-12-21T17:18:00Z',
        actor: 'admin',
        action: 'group.create',
        target: 'family',
        result: 'ok',
      },
    },
  ],
  incomplete: false,
};

/** The failed load's text (the mockup's). */
export const AUDIT_500 = 'open audit.jsonl: permission denied';

const NO_STORE = { 'Cache-Control': 'no-store' };
const isLoopback = (url: URL) => url.hostname === '127.0.0.1';
const on =
  (p: string | RegExp) =>
  (url: URL): boolean =>
    isLoopback(url) && (typeof p === 'string' ? url.pathname === p : p.test(url.pathname));

const FIXTURES = join(REPO_ROOT, 'internal', 'httpapi', 'testdata', 'uismoke', 'next');

/** A fixture file as the fixture Hub serves it ({{HUB_URL}} and {{PEOPLE_URL}} replaced), parsed. */
export function fixture<T>(listener: 'hub' | 'people', name: string): T {
  const raw = readFileSync(join(FIXTURES, listener, name), 'utf8')
    .replaceAll('{{HUB_URL}}', HUB_URL)
    .replaceAll('{{PEOPLE_URL}}', PEOPLE_URL);
  return JSON.parse(raw) as T;
}

/** Each confirmation's typed text, as the Hub stores it. */
const TYPED: Record<string, string> = { [PENDING]: PENDING_TYPED, [COMPANION]: COMPANION_TYPED };

function body(r: Request): Record<string, unknown> | null {
  const raw = r.postData();
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
}

export interface AuditConfirmRoutes {
  /** Every write to /api/ (each in order), answered here or not. */
  readonly sent: Sent[];
  /** The fresh-auth authorize URLs the popup opened. */
  readonly authorizes: URL[];
  /** The GETs of a path answered, in order: each one's query (with its "?"). */
  reads(path: string): string[];
}

export interface RouteOptions {
  /** The popup stays on the sign-in page (the flow keeps running). */
  holdSignIn?: boolean;
}

/** The fake authorize page: back to the flow's redirect URI with FRESH_CODE (or held on the sign-in page). */
async function routeSignIn(page: Page, authorizes: URL[], hold: boolean) {
  const context = page.context();
  // Nothing leaves the machine (routes added later are matched first).
  await context.route(
    (url) => !isLoopback(url),
    (route) => route.abort()
  );
  await context.route(
    (url) => url.href.startsWith(AUTHORIZE_URL),
    async (route) => {
      const u = new URL(route.request().url());
      authorizes.push(u);
      if (hold) {
        return route.fulfill({
          contentType: 'text/html',
          headers: NO_STORE,
          body: '<!doctype html><html lang="en"><title>Sign in</title><h1>Sign in</h1></html>',
        });
      }
      const asked = new URL(u.searchParams.get('redirect_uri') || HUB_URL);
      const back = isLoopback(asked) ? asked : new URL(HUB_URL);
      back.searchParams.set('code', FRESH_CODE);
      back.searchParams.set('state', u.searchParams.get('state') || '');
      // A page, not a 302: WebKit can't fulfill a redirect.
      return route.fulfill({
        contentType: 'text/html',
        headers: NO_STORE,
        body: `<!doctype html><meta http-equiv="refresh" content="0;url=${back.href.replace(/&/g, '&amp;')}"><title>Sign in</title>`,
      });
    }
  );
}

/** Routes one scenario on the page (and its context, for the fresh-auth popup). */
export async function routeAuditConfirm(page: Page, scenario: Scenario, opts: RouteOptions = {}): Promise<AuditConfirmRoutes> {
  const sent: Sent[] = [];
  const authorizes: URL[] = [];
  const gets: { path: string; search: string }[] = [];
  const answer = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json, headers: NO_STORE });
  const text = (route: Route, status: number, msg: string, kind?: string) =>
    route.fulfill({
      status,
      contentType: 'text/plain; charset=utf-8',
      body: msg + '\n',
      headers: kind ? { ...NO_STORE, 'X-Portcullis-Error-Kind': kind } : NO_STORE,
    });
  const route = (method: string, path: string | RegExp, fn: (route: Route) => unknown) =>
    page.route(on(path), (r) => (r.request().method() === method ? fn(r) : r.fallback()));

  await routeSignIn(page, authorizes, !!opts.holdSignIn);
  if (scenario === 'popup-blocked') {
    await page.addInitScript(() => {
      window.open = () => null;
    });
  }

  // The impersonating people session (its end 12 minutes from now, as drawn).
  if (scenario === 'impersonating') {
    await page.route(
      (url) => url.href === `${PEOPLE_URL}api/session`,
      (r) => {
        const json = fixture<{ impersonation: { expires_at: string } }>('people', '_api_session_impersonating.json');
        json.impersonation.expires_at = new Date(Date.now() + 12 * 60_000 + 30_000).toISOString();
        return answer(r, json);
      }
    );
  }

  // The Audit page's reads, per filter.
  await route('GET', '/api/audit', (r) => {
    if (scenario === 'audit-500') return text(r, 500, AUDIT_500);
    const q = new URL(r.request().url()).searchParams;
    const filter = q.get('filter');
    const before = q.get('before');
    if (filter === 'all' && before === AUDIT_NEXT) return answer(r, AUDIT_OLDER);
    if (before !== null) return text(r, 400, 'invalid cursor');
    if (filter === 'all') return answer(r, fixture('hub', '_api_audit_all.json'));
    if (filter === 'ai') return answer(r, fixture('hub', '_api_audit_ai.json'));
    if (filter === 'access') {
      const name = scenario === 'audit-unavailable' ? '_api_audit_access_unavailable.json' : '_api_audit_access.json';
      return answer(r, fixture('hub', name));
    }
    return text(r, 400, 'filter must be "all", "ai" or "access"');
  });

  // The refusal: the pending read with the governing rule's refusal.
  if (scenario === 'refusal') {
    await route('GET', `/api/me/confirmations/${PENDING}`, (r) => {
      const v = fixture<ConfirmationView>('hub', `_api_me_confirmations_${PENDING}.json`);
      v.fresh_auth = { ...v.fresh_auth!, refusal: REFUSAL };
      return answer(r, v);
    });
  }

  // The decision, as the Hub decides it.
  await route('POST', /^\/api\/me\/confirmations\/[A-Za-z2-7-]+$/, (r) => {
    const id = new URL(r.request().url()).pathname.split('/').pop()!;
    const b = body(r.request()) || {};
    if (b.decision === 'decline') return answer(r, { state: 'declined' });
    if (b.decision !== 'approve') return text(r, 400, 'decision must be "approve" or "decline"');
    if (b.typed !== TYPED[id]) {
      return r.fulfill({
        status: 409,
        json: { error: 'type the text exactly as shown to approve', code: 'typed_mismatch' },
        headers: NO_STORE,
      });
    }
    if (b.code !== FRESH_CODE || !b.code_verifier || !b.nonce) {
      return text(r, 403, 'a fresh sign-in is required', 'fresh_auth_required');
    }
    return answer(r, { state: 'approved' });
  });

  // Last, so matched first: every request to /api/ is recorded, then
  // handled above (or by the fixture Hub).
  await page.route(on(/^\/api\//), (r) => {
    const req = r.request();
    const u = new URL(req.url());
    if (req.method() === 'GET') gets.push({ path: u.pathname, search: u.search });
    else sent.push({ method: req.method(), path: u.pathname, body: body(req) });
    return r.fallback();
  });

  return {
    sent,
    authorizes,
    reads: (p) => gets.filter((g) => g.path === p).map((g) => g.search),
  };
}
