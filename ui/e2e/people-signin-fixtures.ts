/**
 * One's own Sign-in page's fixtures (Plan 9e): routeSignIn(page, scenario)
 * calls 9.0's routePeople for the session, then answers every read
 * /signin/ sends from the recordings under
 * internal/httpapi/testdata/uismoke/next/people/ (_api_me_signin.json, its
 * history and older page, _api_me_mail.json and _api_me_mail_full.json,
 * each checked by TestUIFixtureHubShapes; the VPN list wraps 9b's
 * person_vpn_bob.json in /vpn/api/devices' {devices, fresh_auth}), and the
 * writes it sends with local answers. The fresh sign-in popup goes to a
 * fake authorize page that sends it back to the people listener: with a
 * code, or with kc_action_status=success for one of Keycloak's actions.
 * Nothing leaves the machine.
 *
 * Scenarios (all on /signin/):
 * - base: bob on his own page;
 * - imp: alice signed in as bob: every change off;
 * - mail-full: five mail passwords of five: + New locked;
 * - mail-down: GET /api/me/mail fails (502);
 * - no-cert-method: no fresh method bob has may create a certificate;
 * - popup-blocked: window.open returns null;
 * - weak: a password-only session: group-gate answers the mail, SSH and
 *   VPN reads with its 403 "needs a stronger sign-in" HTML page.
 */
import type { Page, Route } from '@playwright/test';
import { DOMAIN, PEOPLE_URL } from './fixtures-hub';
import { NO_STORE, answer, onPeople, peopleFixture, routePeople, type PeopleRoutes } from './people-fixtures';

export const SIGNIN_SCENARIOS = [
  'base',
  'imp',
  'mail-full',
  'mail-down',
  'no-cert-method',
  'popup-blocked',
  'weak',
] as const;

/** The reads group-gate refuses on a weak (password-only) session: its step-up page, a 403 text/html. */
export const STEP_UP_REFUSED = ['/api/me/mail', '/api/me/ssh', '/vpn/api/devices'] as const;
export const STEP_UP_PAGE =
  '<!doctype html><html lang="en"><head><title>A stronger sign-in is needed</title></head>' +
  `<body><h1>people.${DOMAIN} needs a stronger sign-in</h1></body></html>`;
export type SignInScenario = (typeof SIGNIN_SCENARIOS)[number];

export const AUTHORIZE_URL = `https://auth.${DOMAIN}/realms/portcullis/protocol/openid-connect/auth`;
export const FRESH_CODE = 'e2e-signin-fresh-code';
/** The shown-once secrets the writes answer (the suite checks nothing keeps them). */
export const P12_PASSWORD = 'e2e-T9qw-4Lmz-Pc2v';
export const MAIL_SECRET = 'e2e-wq3x-Lp8v-Hn2k-7mRt';
export const MAIL_DOWN = 'the mail server didn’t answer. Try again later.';

export interface SignInRoutes extends PeopleRoutes {
  /** The authorize URLs the fresh sign-in popup opened. */
  readonly authorizes: URL[];
  /** The query of every GET /api/me/signin ('' or '?refresh=1'). */
  readonly viewReads: string[];
}

type J = Record<string, unknown>;

const sendBack = (route: Route) => {
  const u = new URL(route.request().url());
  // The fixture's redirect_uri: the people root, where the callback runs first.
  const back = new URL(PEOPLE_URL);
  back.searchParams.set('state', u.searchParams.get('state') || '');
  if (u.searchParams.has('kc_action')) back.searchParams.set('kc_action_status', 'success');
  else back.searchParams.set('code', FRESH_CODE);
  // A page, not a 302: WebKit can't fulfill a redirect.
  return route.fulfill({
    contentType: 'text/html',
    headers: NO_STORE,
    body: `<!doctype html><meta http-equiv="refresh" content="0;url=${back.href.replace(/&/g, '&amp;')}"><title>Sign in</title>`,
  });
};

/** Routes the page for scenario (call before page.goto(PEOPLE_URL + 'signin/')). */
export async function routeSignIn(page: Page, scenario: SignInScenario): Promise<SignInRoutes> {
  const routes = await routePeople(page, scenario === 'imp' ? 'imp' : 'bob');
  const authorizes: URL[] = [];
  const viewReads: string[] = [];
  const get = (r: Route) => r.request().method() === 'GET';

  if (scenario === 'popup-blocked') await page.addInitScript(() => (window.open = () => null));

  // The fresh sign-in popup (another page of the context: only context routes reach it).
  const context = page.context();
  await context.route(
    (url) => url.hostname !== '127.0.0.1',
    (r) => r.abort()
  );
  await context.route(
    (url) => url.href.startsWith(AUTHORIZE_URL),
    (r) => {
      authorizes.push(new URL(r.request().url()));
      return sendBack(r);
    }
  );

  await page.route(onPeople('/api/me/signin'), (r) => {
    if (!get(r)) return r.fallback();
    viewReads.push(new URL(r.request().url()).search);
    const v = peopleFixture<J>('_api_me_signin.json');
    if (scenario === 'no-cert-method') v.cert_fresh = ['passkey_device'];
    return answer(r, v);
  });
  await page.route(onPeople('/api/me/signin/history'), (r) => {
    if (!get(r)) return r.fallback();
    const older = new URL(r.request().url()).searchParams.has('before');
    return answer(r, peopleFixture(older ? '_api_me_signin_history_older.json' : '_api_me_signin_history.json'));
  });
  await page.route(onPeople('/api/me/mail'), (r) => {
    if (!get(r)) return r.fallback();
    if (scenario === 'mail-down') return answer(r, { error: MAIL_DOWN }, 502);
    return answer(r, peopleFixture(scenario === 'mail-full' ? '_api_me_mail_full.json' : '_api_me_mail.json'));
  });
  await page.route(onPeople('/vpn/api/devices'), (r) =>
    get(r) ? answer(r, { devices: peopleFixture('person_vpn_bob.json'), fresh_auth: null }) : r.fallback()
  );
  if (scenario === 'weak') {
    // Registered last: these win over the answers above.
    for (const p of STEP_UP_REFUSED)
      await page.route(onPeople(p), (r) =>
        r.fulfill({ status: 403, contentType: 'text/html; charset=utf-8', headers: NO_STORE, body: STEP_UP_PAGE })
      );
  }

  // The writes the suite makes (recorded by routePeople).
  const is = (r: Route, m: string) => r.request().method() === m;
  const done = (r: Route) => r.fulfill({ status: 204, headers: NO_STORE });
  await page.route(onPeople('/api/me/signin/password'), (r) =>
    is(r, 'PUT') || is(r, 'DELETE') ? done(r) : r.fallback()
  );
  await page.route(onPeople(/^\/api\/me\/signin\/(passkeys|authenticators)\/[^/]+\/label$/), (r) =>
    is(r, 'PUT') ? done(r) : r.fallback()
  );
  await page.route(onPeople(/^\/api\/me\/signin\/certificates\/[^/]+$/), (r) =>
    is(r, 'DELETE') ? done(r) : r.fallback()
  );
  await page.route(onPeople('/api/me/signin/browser-certificates'), (r) =>
    is(r, 'POST')
      ? answer(
          r,
          {
            p12: Buffer.from('e2e-pkcs12-bytes').toString('base64'),
            password: P12_PASSWORD,
            filename: 'bob-browser.p12',
            certificate: {
              serial: '5C3D0A11',
              kind: 'browser',
              status: 'valid',
              not_before: '2026-12-22T00:00:00Z',
              not_after: '2027-01-21T00:00:00Z',
            },
          },
          201
        )
      : r.fallback()
  );
  await page.route(onPeople('/api/me/mail/passwords'), (r) =>
    is(r, 'POST')
      ? answer(
          r,
          { id: 'mp-9', password: MAIL_SECRET, mobileconfig_b64: Buffer.from('<plist/>').toString('base64') },
          201
        )
      : r.fallback()
  );
  await page.route(onPeople(/^\/api\/me\/mail\/passwords\/[^/]+$/), (r) => (is(r, 'DELETE') ? done(r) : r.fallback()));

  return Object.assign(routes, { authorizes, viewReads });
}
