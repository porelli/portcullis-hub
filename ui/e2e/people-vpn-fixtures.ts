/**
 * The VPN page's suite fixtures (Plan 9g; people-fixtures.ts' scenarios
 * are not used: the VPN page never reads /api/session). routeVPN(page,
 * scenario) answers the page's reads under /vpn/api/ from the recordings
 * under internal/httpapi/testdata/uismoke/next/people/ (each checked by
 * TestUIFixtureHubShapes and TestUIFixtureVPNSessions), its writes with
 * the recorded add answer, and the fresh-auth popup's authorize URL with
 * a page that lands on the redirect URI (<PEOPLE_URL>vpn/?code=…&state=…),
 * where the VPN export's own /vpn/freshauth-callback.js posts the code
 * to the opener.
 *
 * Off the VPN (every scenario, the 'offvpn' one's point): on the page
 * only (not the popup), every loopback request that isn't under
 * <PEOPLE_URL>vpn/ is aborted and recorded in `blocked` (core's gate
 * answers anything else off the VPN; the Hub isn't reachable), and every
 * non-loopback request is aborted.
 *
 * Scenarios:
 * - base: bob may add, the mockup's three devices;
 * - offvpn: the first device: no devices (fresh_auth from the devices
 *   recording) until an add succeeded, then the mockup's devices;
 * - empty: no devices and no fresh sign-in (adding is off);
 * - full: bob has reached max_devices (can_add false, device_limit);
 * - impersonating: alice signed in as bob (ending 12 minutes from now).
 */
import type { Page, Request, Route } from '@playwright/test';
import { PEOPLE_URL } from './fixtures-hub';
import { NO_STORE, answer, peopleFixture } from './people-fixtures';

export type VPNScenario = 'base' | 'empty' | 'full' | 'impersonating' | 'offvpn';

export const VPN_URL = PEOPLE_URL + 'vpn/';
export const AUTHORIZE_URL = 'https://auth.example.org/realms/portcullis/protocol/openid-connect/auth';
export const FRESH_CODE = 'fresh-code-9g';

/** A request the page or the popup sent (method, path with the query, headers, body). */
export interface VPNSent {
  method: string;
  path: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
}

export interface VPNRoutes {
  /** Every non-GET request to the people listener (page and popup). */
  readonly sent: VPNSent[];
  /** Every request of the page's context, reads too (the key-leak check reads it). */
  readonly all: VPNSent[];
  /** The page's requests the off-VPN rule aborted ("METHOD URL"). */
  readonly blocked: string[];
  /** The authorize URLs the popup opened. */
  readonly authorizes: URL[];
}

type DevicesPage = { devices: unknown[]; fresh_auth: unknown };

const isLoopback = (url: URL) => url.hostname === '127.0.0.1';
const onVPN =
  (p: string | RegExp) =>
  (url: URL): boolean =>
    url.href.startsWith(PEOPLE_URL) && (typeof p === 'string' ? url.pathname === p : p.test(url.pathname));

function session(scenario: VPNScenario) {
  if (scenario === 'impersonating') {
    const s = peopleFixture<{ impersonation: { expires_at: string } }>('_vpn_api_session_impersonating.json');
    s.impersonation.expires_at = new Date(Date.now() + 12 * 60_000 + 30_000).toISOString();
    return s;
  }
  return peopleFixture(scenario === 'full' ? '_vpn_api_session_limit.json' : '_vpn_api_session.json');
}

/** Recorded as the request starts (its headers as the page set them; the engine adds none of the page's data). */
function sentOf(r: Request): VPNSent {
  const u = new URL(r.url());
  return {
    method: r.method(),
    path: u.pathname + u.search,
    url: r.url(),
    headers: r.headers(),
    body: r.postData(),
  };
}

/** Routes the VPN page for scenario (see the file comment); call it before page.goto. */
export async function routeVPN(page: Page, scenario: VPNScenario): Promise<VPNRoutes> {
  const routes: VPNRoutes = { sent: [], all: [], blocked: [], authorizes: [] };
  const context = page.context();
  const devices = peopleFixture<DevicesPage>('_vpn_api_devices.json');
  let added = false;

  // Nothing leaves the machine, page or popup (routes added later are matched first).
  await context.route(
    (url) => !isLoopback(url),
    (route) => route.abort()
  );
  // The popup's sign-in: a page that lands on the redirect URI with the code and the flow's state.
  await context.route(
    (url) => url.href.startsWith(AUTHORIZE_URL),
    async (route) => {
      const u = new URL(route.request().url());
      routes.authorizes.push(u);
      const back = new URL(u.searchParams.get('redirect_uri') || VPN_URL);
      back.searchParams.set('code', FRESH_CODE);
      back.searchParams.set('state', u.searchParams.get('state') || '');
      // A page, not a 302: WebKit can't fulfill a redirect.
      await route.fulfill({
        contentType: 'text/html',
        headers: NO_STORE,
        body: `<!doctype html><meta http-equiv="refresh" content="0;url=${back.href.replace(/&/g, '&amp;')}"><title>Sign in</title>`,
      });
    }
  );
  context.on('request', (r) => {
    const s = sentOf(r);
    routes.all.push(s);
    if (s.url.startsWith(PEOPLE_URL) && s.method !== 'GET' && s.method !== 'HEAD') routes.sent.push(s);
  });

  // Off the VPN, on the page: only <PEOPLE_URL>vpn/ answers; the rest is aborted and recorded.
  await page.route(
    (url) => !isLoopback(url) || !url.href.startsWith(VPN_URL),
    (route: Route) => {
      const r = route.request();
      if (isLoopback(new URL(r.url()))) routes.blocked.push(`${r.method()} ${r.url()}`);
      return route.abort();
    }
  );

  await page.route(onVPN('/vpn/api/session'), (r) =>
    r.request().method() === 'GET' ? answer(r, session(scenario)) : r.fallback()
  );
  await page.route(onVPN('/vpn/api/devices'), (r) => {
    const method = r.request().method();
    if (method === 'POST') {
      added = true;
      return answer(r, peopleFixture('post_vpn_api_devices.json'), 201);
    }
    if (method !== 'GET') return r.fallback();
    if (scenario === 'empty') return answer(r, peopleFixture('_vpn_api_devices_empty.json'));
    if (scenario === 'offvpn' && !added) return answer(r, { devices: [], fresh_auth: devices.fresh_auth });
    return answer(r, devices);
  });
  await page.route(onVPN(/^\/vpn\/api\/devices\/[^/]+\/renew$/), (r) =>
    r.request().method() === 'POST' ? answer(r, peopleFixture('post_vpn_api_devices.json')) : r.fallback()
  );
  await page.route(onVPN(/^\/vpn\/api\/devices\/[^/]+$/), (r) => {
    const method = r.request().method();
    if (method === 'PUT' || method === 'DELETE') return r.fulfill({ status: 204, headers: NO_STORE });
    return r.fallback();
  });

  return routes;
}

/** Whether this engine's WebCrypto makes X25519 key pairs (the page's key needs it). */
export async function hasX25519(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    try {
      await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
      return true;
    } catch {
      return false;
    }
  });
}
