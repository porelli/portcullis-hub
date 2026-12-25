/**
 * Settings → Network's e2e scenarios (Plan 7b; settings-network.spec.ts),
 * after the approved settings-network.html mockup. Built on routeSettings
 * (the shared base, hub-settings-fixtures.ts' extension contract).
 *
 * The fixture Hub answers the reads from its recorded files
 * (internal/httpapi/testdata/uismoke/next/hub/, each decoded into its
 * handler's Go type by TestUIFixtureHubShapes; RECORDED_NETWORK below, the
 * spec checks they equal this data):
 *
 * - _api_domains.json (GET /api/domains, shared with Plan 3b's suite):
 *   the mockup's two added domains, team-b.example.org waiting for records
 *   with its CAA error, photos.family.net ready until 19 Mar 2027;
 * - _api_domains_503.json: the same list as the 503's last known status
 *   (routed here in service-down);
 * - _api_domains_providers.json (GET /api/domains/providers): {providers},
 *   hub.DNSProviders exactly (TestUIFixtureNetworkAgrees);
 * - _api_domains_team-b.example.org_dns.json: team-b's plan, the mockup's
 *   four records (Fix on caa and nomail), CAA pinned to acct/2184 and not
 *   issuing, its own delegated zone team-b.example.org unsigned and
 *   signable here (the main zone example.org is signed);
 * - _api_dns_main.json (GET /api/dns/main): the main domain read-only, CAA
 *   relaxed for the account switch until 22 Dec, 12:40 (R8: the main plan
 *   only), signed with one DS;
 * - _api_settings_local-networks.json: the mockup's four lines, own list,
 *   no notes (TestUIFixtureNetworkAgrees: the Hub's notes for them);
 * - _api_vpn.json (GET /api/vpn, shared with Plan 3b's suite): three
 *   providers, NetBird · Family and Headscale · Home wired (Headscale's map
 *   stale), Tailscale not.
 *
 * POST /api/settings/local-networks/check goes to the fixture Hub's real
 * handler (hub.LocalNetworkNotes: the server judges, as the save does).
 * Every other write is answered here in the real handler's shape (the
 * fixture Hub has no domains service), and recorded in routes.sent.
 *
 * Scenarios:
 * - base: every write accepted;
 * - service-down: GET /api/domains answers 503 with _api_domains_503.json;
 * - service-disabled: GET /api/domains answers 503 with `disabled` (the
 *   Hub's domainsView words when the service isn't configured);
 * - add-refused: adding a domain answers 400 "token rejected by cloudflare";
 * - remove-in-use: removing team-b is refused (409 in_use, an instance
 *   named by X-Portcullis-Error-By);
 * - remove-warning: removing answers 200 {warning};
 * - vpn-down: GET /api/vpn with wg down and oxicloud stopped fail closed;
 * - impersonating: routeSettings' impersonating session;
 * - sign-main-zone (and sign-main-zone-impersonating): team-b is a
 *   subdomain in the main domain's zone example.org, which is unsigned
 *   (TEAM_B_MAIN_ZONE_PLAN, MAIN_UNSIGNED_PLAN): the plan says
 *   would_sign_zone, and POST …/dnssec answers like the domains service —
 *   409 zone_signing_needs_confirm naming example.org unless the body's
 *   confirm_zone_signing is exactly it;
 * - sign-zone-moved: as sign-main-zone, but the service found another
 *   zone meanwhile (MOVED_ZONE): every POST …/dnssec answers its 409.
 */
import type { Page, Request, Route } from '@playwright/test';
import type { DNSPlan, DNSPlanItem, DNSProvider, DomainView, LocalNetworksView, VPNView } from '@portcullis/api';
import { readRecorded } from './apps-fixtures';
import { answer, on, routeSettings, type SettingsRoutes } from './hub-settings-fixtures';
import { e2eDomains, e2eVPN } from './instance-fixtures';

export type NetworkScenario =
  | 'base'
  | 'service-down'
  | 'service-disabled'
  | 'add-refused'
  | 'remove-in-use'
  | 'remove-warning'
  | 'vpn-down'
  | 'impersonating'
  | 'sign-main-zone'
  | 'sign-main-zone-impersonating'
  | 'sign-zone-moved';

export const MAIN = 'example.org';
export const TEAM_B = 'team-b.example.org';
export const PHOTOS = 'photos.family.net';
export const CAA_ERROR = 'The CAA record still names the old account: the website certificate can’t be issued yet.';
export const SERVICE_ERROR = 'domains service: dial tcp 127.0.0.1:8099: connect: connection refused';
/** internal/httpapi/domains.go domainsView: "domains disabled: " + domains.ErrNotConfigured. */
export const DISABLED_ERROR = 'domains disabled: domains service not configured';
export const ADD_REFUSED = 'token rejected by cloudflare';
/** The Hub's own words (internal/hub/domains.go, RemoveDomain's in_use refusal). */
export const IN_USE = 'team-b.example.org is used by instance(s) nextcloud-team-b: move their hostnames or delete them first';
/** hub.DefaultLocalNetworks (internal/hub/localnet.go): what Reset to defaults stores. */
export const DEFAULT_LOCAL_NETWORKS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7', '100.64.0.0/10'];
export const REMOVE_WARNING = "its certificate couldn't be revoked: acme: 429 rate limited";
export const WG_ERROR = 'wg0: no such device';
/** The plans' checked_at: "22 Dec, 11:52" in the Hub's Europe/Rome. */
export const CHECKED_AT = '2026-12-22T10:52:00Z';
/** A "now" on the same day (short times omit the year). */
export const NOW = '2026-12-22T12:00:00Z';
export const ACCOUNT_URI = 'https://acme-v02.api.letsencrypt.org/acme/acct/2184';
export const DS_DIGEST = '9F3C5D2E7A41B0C8E6F1D2A3B4C5D6E7F8091A2B3C4D5E6F708192A3B4C5A41B';

/** GET /api/domains (Plan 3b's e2eDomains, now the mockup's two). */
export const NETWORK_DOMAINS: DomainView[] = e2eDomains;

export const PROVIDERS: DNSProvider[] = [
  { id: 'cloudflare', label: 'Cloudflare', fields: [{ key: 'api_token', label: 'API token (Zone › DNS › Edit)', required: true }] },
  {
    id: 'porkbun',
    label: 'Porkbun',
    fields: [
      { key: 'api_key', label: 'API key', required: true },
      { key: 'secret_api_key', label: 'Secret API key', required: true },
    ],
  },
  {
    id: 'route53',
    label: 'Amazon Route 53',
    fields: [
      { key: 'access_key_id', label: 'Access key ID', required: true },
      { key: 'secret_access_key', label: 'Secret access key', required: true },
      { key: 'hosted_zone_id', label: 'Hosted zone ID (optional)', required: false },
    ],
  },
  { id: 'digitalocean', label: 'DigitalOcean', fields: [{ key: 'auth_token', label: 'API token', required: true }] },
  { id: 'hetzner', label: 'Hetzner DNS (legacy)', fields: [{ key: 'api_token', label: 'DNS API token (legacy dns.hetzner.com)', required: true }] },
  {
    id: 'hetzner-cloud',
    label: 'Hetzner Cloud',
    fields: [{ key: 'api_token', label: 'Hetzner Cloud API token (Read & Write)', required: true }],
  },
];

type Item = DNSPlanItem;
const item = (o: Partial<Item>): Item => ({
  set: 'address',
  name: TEAM_B,
  type: 'A',
  want: ['203.0.113.7'],
  live: ['203.0.113.7'],
  status: 'ok',
  severity: 'ok',
  fix: 'none',
  steps: [],
  can_fix: false,
  ...o,
});

/** team-b's plan (the mockup's DNS detail row). */
export const TEAM_B_PLAN: DNSPlan = {
  name: TEAM_B,
  checked_at: CHECKED_AT,
  can_write: true,
  items: [
    item({}),
    item({ name: '*.' + TEAM_B }),
    item({
      set: 'caa',
      type: 'CAA',
      want: [`0 issue "letsencrypt.org; accounturi=${ACCOUNT_URI}"`],
      live: ['0 issue "letsencrypt.org; accounturi=https://acme-v02.api.letsencrypt.org/acme/acct/1977"'],
      status: 'wrong',
      severity: 'problem',
      fix: 'auto',
      steps: ['The CAA record names another ACME account.'],
      can_fix: true,
    }),
    item({ set: 'nomail', type: 'TXT', want: ['v=spf1 -all'], live: [], status: 'missing', severity: 'warning', fix: 'auto', can_fix: true }),
  ],
  caa: { issuer: 'letsencrypt.org', account_uri: ACCOUNT_URI, would_issue: false, account: 'acme-v02…/acct/2184', relaxed: null },
  // Its own delegated zone (final review M4c): the main zone example.org is
  // signed (MAIN_PLAN), so team-b's plan can't call it unsigned.
  dnssec: { state: 'unsigned', zone: TEAM_B, provider_can_sign: true, ds: [], steps: [], can_sign: true },
};

/** team-b in the main domain's unsigned zone: signing it signs example.org (sign-main-zone). */
export const TEAM_B_MAIN_ZONE_PLAN: DNSPlan = {
  ...TEAM_B_PLAN,
  dnssec: { state: 'unsigned', zone: MAIN, provider_can_sign: true, ds: [], steps: [], can_sign: true, would_sign_zone: MAIN },
};

/** sign-zone-moved: the zone the service finds now (the plan still says MAIN). */
export const MOVED_ZONE = 'team-zone.example.org';

/** The text of the 409 the domains service answers without the zone's confirmation. */
export const ZONE_SIGNING_NEEDS_CONFIRM = `turning on DNSSEC signing for ${TEAM_B} signs the whole zone ${MAIN}, not only ${TEAM_B}: confirm it with confirm_zone_signing "${MAIN}"`;

/** The main domain's plan: read-only, CAA relaxed for the account switch, signed. */
export const MAIN_PLAN: DNSPlan = {
  name: MAIN,
  checked_at: CHECKED_AT,
  can_write: false,
  items: [
    item({ name: MAIN }),
    item({ name: '*.' + MAIN }),
    item({
      set: 'caa',
      name: MAIN,
      type: 'CAA',
      want: [`0 issue "letsencrypt.org; accounturi=${ACCOUNT_URI}"`],
      live: ['0 issue "letsencrypt.org"'],
      status: 'wrong',
      severity: 'warning',
      fix: 'auto',
      steps: ['CAA is relaxed while the certificate account switches.'],
    }),
  ],
  caa: {
    issuer: 'letsencrypt.org',
    account_uri: ACCOUNT_URI,
    would_issue: true,
    account: 'acme-v02…/acct/2184',
    relaxed: { until: '2026-12-22T11:40:00Z', cause: 'account_switch' },
  },
  dnssec: {
    state: 'secure',
    zone: MAIN,
    provider_can_sign: false,
    ds: [{ key_tag: 2371, algorithm: 13, digest_type: 2, digest: DS_DIGEST }],
    steps: [],
    can_sign: false,
  },
};

/** sign-main-zone: the main domain's plan with its zone unsigned (consistent with team-b's). */
export const MAIN_UNSIGNED_PLAN: DNSPlan = {
  ...MAIN_PLAN,
  dnssec: { state: 'unsigned', zone: MAIN, provider_can_sign: false, ds: [], steps: [], can_sign: false },
};

export const LOCAL_NETWORKS: LocalNetworksView = {
  networks: ['192.168.1.0/24', '10.8.0.0/24', 'fd00:1::/64', '100.64.0.0/10'],
  default: false,
  notes: [],
};

/** GET /api/vpn (Plan 3b's e2eVPN, with the third provider). */
export const NETWORK_VPN: VPNView = e2eVPN;

/** vpn-down: wg down, an app stopped fail closed (the mockup's phone frame). */
export const VPN_DOWN: VPNView = { ...e2eVPN, wg: { up: false, error: WG_ERROR }, failed_closed: ['oxicloud'] };

/** Each recorded file and the data it must equal. */
export const RECORDED_NETWORK: Record<string, unknown> = {
  '_api_domains.json': NETWORK_DOMAINS,
  '_api_domains_503.json': { error: SERVICE_ERROR, domains: NETWORK_DOMAINS },
  '_api_domains_providers.json': { providers: PROVIDERS },
  [`_api_domains_${TEAM_B}_dns.json`]: TEAM_B_PLAN,
  '_api_dns_main.json': MAIN_PLAN,
  '_api_settings_local-networks.json': LOCAL_NETWORKS,
  '_api_vpn.json': NETWORK_VPN,
};

/** A step with markup, a last_error with markup and a 255-character TXT value (Review Focus 6). */
export const HOSTILE_STEP = '<img src=x onerror=alert(1)>';
export const LONG_TXT = 'v=' + 'x'.repeat(253);
export const LONG_PLAN: DNSPlan = {
  ...TEAM_B_PLAN,
  items: [
    ...(TEAM_B_PLAN.items ?? []).map((i) => (i.set === 'caa' ? { ...i, steps: [HOSTILE_STEP, ...(i.steps ?? [])] } : i)),
    item({ set: 'nomail', name: '_long.' + TEAM_B, type: 'TXT', want: [LONG_TXT], live: [LONG_TXT.slice(0, 200)], status: 'wrong', severity: 'warning', fix: 'auto', can_fix: true }),
  ],
};

export interface NetworkRoutes extends SettingsRoutes {
  /** Every GET to a Network read, as path + query (Check again's ?refresh=1). */
  readonly reads: string[];
  /** The [data-cred] values in the page when each domains write (add, token) was answered: all '' (Review Focus 1). */
  readonly credsAtSend: string[][];
}

const READS = /^\/api\/(domains(\/.*)?|dns\/main|settings\/local-networks|vpn)$/;
const bodyOf = (r: Request): Record<string, unknown> => (r.postDataJSON() ?? {}) as Record<string, unknown>;
const nameOf = (route: Route) => decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3] ?? '');
const domainOf = (name: string): DomainView =>
  NETWORK_DOMAINS.find((d) => d.name === name) ?? {
    name,
    provider: 'cloudflare',
    records_ok: false,
    cert_not_after: null,
    last_error: '',
    state: 'pending',
    caa_ok: false,
    dnssec: '',
  };

export async function routeNetwork(page: Page, scenario: NetworkScenario): Promise<NetworkRoutes> {
  const signMain = scenario === 'sign-main-zone' || scenario === 'sign-main-zone-impersonating' || scenario === 'sign-zone-moved';
  const routes = await routeSettings(page, scenario === 'impersonating' || scenario === 'sign-main-zone-impersonating' ? 'impersonating' : 'base');
  const reads: string[] = [];
  const credsAtSend: string[][] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (r.method() === 'GET' && READS.test(u.pathname)) reads.push(u.pathname + u.search);
  });
  const creds = () =>
    page.evaluate(() => [...document.querySelectorAll<HTMLInputElement>('input[data-cred]')].map((i) => i.value));

  if (scenario === 'service-down') {
    await page.route(on('/api/domains'), (route) =>
      route.request().method() === 'GET' ? answer(route, readRecorded('_api_domains_503.json'), 503) : route.fallback()
    );
  }
  if (scenario === 'service-disabled') {
    await page.route(on('/api/domains'), (route) =>
      route.request().method() === 'GET'
        ? answer(route, { error: DISABLED_ERROR, disabled: true, domains: NETWORK_DOMAINS }, 503)
        : route.fallback()
    );
  }
  if (scenario === 'vpn-down') {
    await page.route(on('/api/vpn'), (route) => (route.request().method() === 'GET' ? answer(route, VPN_DOWN) : route.fallback()));
  }

  // Add a domain: 202 and the new domain pending (the real handler's shape).
  await page.route(on('/api/domains'), async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    credsAtSend.push(await creds());
    if (scenario === 'add-refused') return answer(route, { error: ADD_REFUSED }, 400);
    return answer(route, domainOf(String(bodyOf(route.request()).name ?? '')), 202);
  });

  // Replace token: 202 and the domain.
  await page.route(on(/^\/api\/domains\/[^/]+\/token$/), async (route) => {
    credsAtSend.push(await creds());
    return answer(route, domainOf(nameOf(route)), 202);
  });

  // Fix and signing: 202 and the domain.
  await page.route(on(/^\/api\/domains\/[^/]+\/(dns\/apply|dnssec)$/), (route) => answer(route, domainOf(nameOf(route)), 202));

  if (signMain) {
    await page.route(on(`/api/domains/${TEAM_B}/dns`), (route) =>
      route.request().method() === 'GET' ? answer(route, TEAM_B_MAIN_ZONE_PLAN) : route.fallback()
    );
    await page.route(on('/api/dns/main'), (route) => (route.request().method() === 'GET' ? answer(route, MAIN_UNSIGNED_PLAN) : route.fallback()));
    // The domains service's rule: the zone named, or 409 naming it.
    const zone = scenario === 'sign-zone-moved' ? MOVED_ZONE : MAIN;
    await page.route(on(`/api/domains/${TEAM_B}/dnssec`), (route) => {
      if (bodyOf(route.request()).confirm_zone_signing === zone) return answer(route, domainOf(TEAM_B), 202);
      return route.fulfill({
        status: 409,
        json: { error: ZONE_SIGNING_NEEDS_CONFIRM.replaceAll(MAIN, zone), zone },
        headers: { 'Cache-Control': 'no-store', 'X-Portcullis-Error-Kind': 'zone_signing_needs_confirm' },
      });
    });
  }

  // Remove: 204, or the scenario's refusal / warning.
  await page.route(on(/^\/api\/domains\/[^/]+$/), (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    if (scenario === 'remove-in-use') {
      return route.fulfill({
        status: 409,
        json: { error: IN_USE },
        headers: {
          'Cache-Control': 'no-store',
          'X-Portcullis-Error-Kind': 'in_use',
          'X-Portcullis-Error-By': 'instance:nextcloud-team-b',
        },
      });
    }
    if (scenario === 'remove-warning') return answer(route, { warning: REMOVE_WARNING });
    return route.fulfill({ status: 204, headers: { 'Cache-Control': 'no-store' } });
  });

  // Local networks: the save answers the list stored (the fixture Hub's state is shared by every test).
  await page.route(on('/api/settings/local-networks'), (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const n = bodyOf(route.request()).networks;
    const v: LocalNetworksView = Array.isArray(n)
      ? { networks: n as string[], default: false, notes: [] }
      : { networks: DEFAULT_LOCAL_NETWORKS, default: true, notes: [] };
    return answer(route, v);
  });

  return { ...routes, reads, credsAtSend };
}

/** A last_error with markup and a long unbroken run (Review Focus 6). */
export const HOSTILE_ERROR = '<b onmouseover=alert(1)>refused</b> ' + 'acme:urn:ietf:params:acme:error:caa:' + 'z'.repeat(160);

/**
 * Review Focus 6's long values, on top of routeNetwork: team-b's plan with a
 * hostile step and a 255-character TXT value, and its last_error with markup.
 */
export async function routeLongPlan(page: Page) {
  await page.route(on(`/api/domains/${TEAM_B}/dns`), (route) => answer(route, LONG_PLAN));
  await page.route(on('/api/domains'), (route) =>
    route.request().method() === 'GET'
      ? answer(route, NETWORK_DOMAINS.map((d) => (d.name === TEAM_B ? { ...d, last_error: HOSTILE_ERROR } : d)))
      : route.fallback()
  );
}
