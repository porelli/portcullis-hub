/**
 * The Access suite's scenarios (access.spec.ts, Plan 6). The fixture Hub
 * answers the static GETs (internal/httpapi/testdata/uismoke/next/hub/,
 * and people/ for the people card), recorded from the approved mockups
 * (access-ssh-hosts.html, access-ssh-groups-grants.html,
 * access-ssh-certs.html, access-vpn-history.html); TestUIFixtureHubShapes
 * decodes each into its Go type with no unknown field:
 *
 * - _api_ssh_settings.json: SSH on, the CLI sign-in client's problem;
 * - _api_ssh_hosts.json: the six hosts (web-1, web-2 stale and behind with
 *   a hostile finding, db-1, LONG_HOST waiting for enrolment, nas
 *   unmanaged, old-pi removal pending);
 * - _api_ssh_hostgroups.json: all (built-in), db, lab (hostile trust
 *   command, host certificates off), web;
 * - _api_ssh_grants.json: the five grants, web-admins and admins-root
 *   privileged;
 * - _api_ssh_certificates.json: five issued (anna's first key twice), two
 *   revoked, one incomplete;
 * - _api_vpn_devices.json: anna's two built-in devices (one "Laptop <b>"),
 *   bob's NetBird NAS with its manage link;
 * - _api_directory_users_anna_signin_history.json: anna's newest page, its
 *   cursor HISTORY_NEXT;
 * - people/_api_me_ssh.json: the caller's card (two host groups, a
 *   certificate, the two commands, the https download).
 *
 * What a scenario changes, or what answers a write, is routed here:
 *
 * - /api/session: the Hub's fresh-auth client (AUTHORIZE_URL; the popup is
 *   Plan 2's routeFreshAuth: the fake authorize page sends the popup back
 *   to the Hub's redirect URI, whose callback posts the code to the
 *   opener); impersonating: signed in as someone else too;
 * - off: SSH off; empty: no hosts, groups, grants, certificates or devices;
 *   hosts-503: GET /api/ssh/hosts answers a 503; popup-blocked: window.open
 *   returns null (the browser blocked the popup);
 * - POST /api/ssh/hosts: ENROL_CODE once the proof came, else a 403 with
 *   the fresh_auth_required kind;
 * - POST /api/ssh/grants/check and …/preview: privileged for full sudo,
 *   root, port forwarding or agent forwarding (typed name and fresh
 *   sign-in needed);
 *   PUT /api/ssh/grants/{id}: saved;
 * - PUT /api/ssh/hostgroups/{id}: saved (fresh-needed: a 403 with the
 *   fresh_auth_required kind until the proof came);
 * - …/access: the Who can reach rows; POST …/certificates/revoke and
 *   …/unrevoke: done;
 * - DELETE /api/vpn/devices/{id}: 204, and the list drops it;
 * - anna's history with ?before=HISTORY_NEXT: the older page (HISTORY_OLDER).
 *
 * Nothing leaves the machine: every non-loopback request is aborted (or
 * answered, for the authorize page). Every write to /api/ is recorded.
 */
import type { Page, Request, Route } from '@playwright/test';
import type { AccessRow, GrantCheck, HistoryPage, HostDeviceView } from '@portcullis/api';
import type { Sent } from './apps-fixtures';
import { HUB_URL } from './fixtures-hub';
import { AUTHORIZE_URL, FRESH_CLIENT, FRESH_CODE, routeFreshAuth } from './updates-fixtures';

export type Scenario = 'on' | 'off' | 'empty' | 'fresh-needed' | 'hosts-503' | 'popup-blocked' | 'impersonating';

export { FRESH_CODE };

/** The longest host id the Hub accepts (cliapi's hostIDRE: 63 characters). */
export const LONG_HOST = 'build-runner-of-the-very-long-named-lab-for-overflow-checks-001';
export const HOSTS = ['web-1', 'web-2', 'db-1', LONG_HOST, 'nas', 'old-pi'];
export const PROBLEM = "The CLI sign-in client isn't ready: portcullis login fails until core runs ./portcullis configure.";
export const HOSTILE_FINDING = '<img src=x onerror=alert(1)>';
export const LAB_TRUST = 'curl -fsS https://hub.example.org/ssh/trust/lab | sudo sh -s -- --host-group lab"; rm -rf /';

/** The enrolment code the Add host answer carries (a placeholder). */
export const ENROL_CODE = 'pc-enrol-e2e-7Qm2Xv9Lk4Rt8Wn1Zs6Yb3Hd0Jf5Gc';

/** The issued and revoked keys (_api_ssh_certificates.json). */
export const FP_Q8 = 'SHA256:q8XbN3vR1mT6yW0aLs4Hd9JkP2cE5uGf7iOz8x7fK2';
export const FP_LD = 'SHA256:Ld0cV7bQ2nM5xZ8wRt1Ys4Ug6Ih3Jk9Pl0OepQ1z';
export const FP_M3 = 'SHA256:m3TtA9sD2fG5hJ8kL1zX4cV7bN0mQ3wE6rT9y9wAa';
export const FP_ZZ = 'SHA256:Zz91kT0qWb4mE7sLx2Ncr8YvJ5hDf3Ug6Pa0Pq';
export const FP_KE = 'SHA256:Ke77pL3mN6bV9cX2zA5sD8fG1hJ4kQ7wE0rTyu3Ld';

/** The devices (_api_vpn_devices.json). */
export const LAPTOP = { id: 'wg-anna-laptop', user: 'anna', name: 'Laptop <b>' };
export const NAS = { id: 'nb-bob-nas', user: 'bob', name: 'NAS' };

/** anna's history: the recorded page's cursor and the older page. */
export const HISTORY = '/api/directory/users/anna/signin/history';
export const HISTORY_NEXT = '2026-12-22T09:12:00Z';
export const HISTORY_OLDER: HistoryPage = {
  entries: [
    {
      time: '2026-12-21T18:20:00Z',
      kind: 'help',
      methods: [],
      score: null,
      app: '',
      ip: '',
      browser: '',
      by: 'admin@example.org',
      reason: '',
      detail: 'setup link sent',
    },
    {
      time: '2026-12-20T07:45:00Z',
      kind: 'step_up',
      methods: ['passkey_synced'],
      score: null,
      app: '',
      ip: '10.8.0.5',
      browser: 'Safari',
      by: '',
      reason: '',
      detail: '',
    },
  ],
  next: '',
  unknown: [],
};

/** Who can reach web-1 (the mockup's rows). */
export const REACH_ROWS: AccessRow[] = [
  { person: 'anna', account: 'anna', host: 'web-1', root: false, sudo: true, via: ['grant web-admins'], until: '2026-12-22T19:40:00Z', status: 'ok' },
  { person: 'anna', account: 'deploy', host: 'web-1', root: false, sudo: false, via: ['grant deployers'], until: '2026-12-22T19:40:00Z', status: 'ok' },
  { person: 'bob', account: 'bob', host: 'web-1', root: false, sudo: false, via: ['grant family-ssh'], status: 'no certificate yet' },
  { person: 'admin', account: 'root', host: 'web-1', root: true, sudo: true, via: ['grant admins-root'], until: '2026-12-22T13:02:00Z', status: 'ok' },
];

/** The refusal text a fresh sign-in would lift (the Hub's words, its kind in the header). */
export const FRESH_REFUSAL = 'a fresh sign-in is required';

const NO_STORE = { 'Cache-Control': 'no-store' };
const isLoopback = (url: URL) => url.hostname === '127.0.0.1';
const on =
  (p: string | RegExp) =>
  (url: URL): boolean =>
    isLoopback(url) && (typeof p === 'string' ? url.pathname === p : p.test(url.pathname));

function body(r: Request): Record<string, unknown> | null {
  const raw = r.postData();
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
}

/** The draft's check, as the Hub decides it for an administrator's new privileged save. */
function grantCheck(d: Record<string, unknown> | null): GrantCheck {
  const why: string[] = [];
  if (((d?.accounts as string[]) || []).includes('root')) why.push('root account');
  if (d?.sudo === 'full') why.push('full sudo');
  if (d?.port_forwarding) why.push('port forwarding');
  if (d?.agent_forwarding) why.push('agent forwarding');
  const privileged = why.length > 0;
  return privileged
    ? { privileged, why: why.join(', '), confirm_required: true, fresh_required: true }
    : { privileged, confirm_required: false, fresh_required: false };
}

export interface AccessRoutes {
  /** Every write to /api/ (each in order), answered here or not. */
  readonly sent: Sent[];
  /** The fresh-auth authorize URLs the popup opened. */
  readonly authorizes: URL[];
  /** The GETs of a path (with its query) answered, in order. */
  reads(path: string): string[];
}

/** Routes one scenario on the page (and its context, for the fresh-auth popup). */
export async function routeAccess(page: Page, scenario: Scenario): Promise<AccessRoutes> {
  const sent: Sent[] = [];
  const authorizes: URL[] = [];
  const gets: { path: string; search: string }[] = [];
  const removed = new Set<string>();
  const answer = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json, headers: NO_STORE });
  const freshRefusal = (route: Route) =>
    route.fulfill({
      status: 403,
      contentType: 'text/plain; charset=utf-8',
      body: FRESH_REFUSAL + '\n',
      headers: { ...NO_STORE, 'X-Portcullis-Error-Kind': 'fresh_auth_required' },
    });
  const route = (method: string, path: string | RegExp, fn: (route: Route) => unknown) =>
    page.route(on(path), (r) => (r.request().method() === method ? fn(r) : r.fallback()));
  const hasProof = (r: Route) => body(r.request())?.code === FRESH_CODE;

  // The fresh-auth popup (and nothing else leaves the machine).
  await routeFreshAuth(page, authorizes);
  if (scenario === 'popup-blocked') {
    await page.addInitScript(() => {
      window.open = () => null;
    });
  }

  await route('GET', '/api/session', async (r) => {
    const res = await r.fetch();
    const json = await res.json();
    json.fresh_auth = { authorize_url: AUTHORIZE_URL, client_id: FRESH_CLIENT, redirect_uri: HUB_URL };
    if (scenario === 'impersonating') {
      json.impersonation = { admin: 'alice', target: 'bob', expires_at: new Date(Date.now() + 20 * 60_000).toISOString() };
    }
    return r.fulfill({ response: res, json });
  });

  // The reads.
  if (scenario === 'off') {
    await route('GET', '/api/ssh/settings', async (r) => {
      const json = await (await r.fetch()).json();
      return answer(r, { ...json, enabled: false, problems: [] });
    });
  }
  if (scenario === 'empty') {
    await route('GET', '/api/ssh/hosts', (r) => answer(r, { hosts: [] }));
    await route('GET', '/api/ssh/hostgroups', (r) => answer(r, { host_groups: [] }));
    await route('GET', '/api/ssh/grants', (r) => answer(r, { grants: [] }));
    await route('GET', '/api/ssh/certificates', (r) =>
      answer(r, { issued: [], revoked: [], incomplete: [], host_keys: [] })
    );
    await route('GET', '/api/vpn/devices', (r) => answer(r, []));
  } else {
    await route('GET', '/api/vpn/devices', async (r) => {
      const list = (await (await r.fetch()).json()) as HostDeviceView[];
      return answer(r, list.filter((d) => !removed.has(d.id)));
    });
  }
  if (scenario === 'hosts-503') {
    await route('GET', '/api/ssh/hosts', (r) =>
      r.fulfill({ status: 503, contentType: 'text/plain; charset=utf-8', body: 'SSH access is starting\n', headers: NO_STORE })
    );
  }
  await route('GET', /^\/api\/ssh\/(hosts|hostgroups|people)\/[^/]+\/access$/, (r) => answer(r, { rows: REACH_ROWS }));
  await route('GET', HISTORY, (r) => {
    const before = new URL(r.request().url()).searchParams.get('before');
    if (before === HISTORY_NEXT) return answer(r, HISTORY_OLDER);
    return r.fallback();
  });

  // The writes.
  await route('POST', '/api/ssh/hosts', (r) => {
    if (!hasProof(r)) return freshRefusal(r);
    const b = body(r.request())!;
    return answer(r, { id: b.id, code: b.managed ? ENROL_CODE : '' });
  });
  await route('POST', '/api/ssh/grants/check', (r) => answer(r, grantCheck(body(r.request()))));
  await route('POST', '/api/ssh/grants/preview', (r) =>
    answer(r, { rows: REACH_ROWS.slice(0, 1), ...grantCheck(body(r.request())) })
  );
  await route('PUT', /^\/api\/ssh\/grants\/[a-z0-9-]+$/, (r) => {
    const b = body(r.request())!;
    if (grantCheck(b).fresh_required && !hasProof(r)) return freshRefusal(r);
    return answer(r, { ...b, privileged: grantCheck(b).privileged });
  });
  await route('PUT', /^\/api\/ssh\/hostgroups\/[a-z0-9-]+$/, (r) => {
    if (scenario === 'fresh-needed' && !hasProof(r)) return freshRefusal(r);
    return r.fulfill({ status: 204, headers: NO_STORE });
  });
  await route('POST', '/api/ssh/certificates/revoke', (r) => {
    const b = body(r.request())!;
    return answer(r, { revoked: ((b.fingerprints as string[]) || []).length || 3 });
  });
  await route('POST', '/api/ssh/certificates/unrevoke', (r) => {
    if (!hasProof(r)) return freshRefusal(r);
    return answer(r, { unrevoked: true });
  });
  await route('DELETE', /^\/api\/vpn\/devices\/[^/]+$/, (r) => {
    removed.add(decodeURIComponent(new URL(r.request().url()).pathname.split('/').pop()!));
    return r.fulfill({ status: 204, headers: NO_STORE });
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

/** The writes to a path. */
export const writesTo = (sent: Sent[], path: string) => sent.filter((s) => s.path === path);
