/**
 * The Mail, AI and VPN suite's scenarios (mail-ai-vpn.spec.ts, Plan 3f):
 * the instance page's Mail, AI and VPN tabs, after the approved mail.html
 * and instance-tabs.html mockups (their Mail, AI, AI-unsupported and VPN
 * frames) and the tabs' unit fixtures (components/ai/test-fixtures.ts,
 * the Mail and VPN tests' frames). On top of routeInstance's answers (the
 * page, the shell's polls, every other write recorded and answered {} and
 * never sent on), each tab's GETs and writes are routed here, in the real
 * handlers' shapes (internal/httpapi/{mail_provider,ai,vpn}.go):
 *
 * - the catalog: stalwart and mailcow are mail providers, nextcloud and
 *   gitea declare manifest.ai, netbird declares manifest.vpn; mailcow and
 *   netbird are instances too (their last operation: none); stalwart,
 *   mailcow and netbird each run one container (GET /api/templates/status/<id>,
 *   which the page reads for a running instance);
 * - GET /api/instances/stalwart/mail-provider: mail-wired (and the
 *   default): the mockup's wired Stalwart, a void of the mail passwords
 *   owed, the admin view on; mail-held: its template update held (typed
 *   id + fresh sign-in); impersonating: wired, void and held at once;
 *   mailcow: not wired, refused (another mail server is wired);
 * - PUT …/mail-provider: 202 {op_id, op, instance, poll, warning};
 *   POST /api/mail/provider/retry-void: 202; POST /api/mail/admin-view:
 *   {url: ADMIN_URL, ticket: TICKET}; ADMIN_URL itself (the context's
 *   route, so the new tab gets it) is the stub start page: it answers each
 *   portcullis-mail-admin-hello port with portcullis-mail-admin-ready and
 *   keeps the tickets it receives (window.__pcTickets) and the hellos'
 *   origins (window.__pcOrigins);
 * - GET /api/instances/nextcloud-family/ai: the AI frame (nextcloud-mcp
 *   on, one leaver to dismiss); ai-off: AI off on this Portcullis; gitea:
 *   unsupported, with an alternative and its model provider kinds
 *   (GET /api/ai/providers: two); PUT …/ai: 200 the result (restarts);
 *   POST …/ai/revoke and …/ai/dismiss: 200 {}; GET /api/ai/activity: two
 *   lines, one with no person and no client;
 * - GET /api/vpn: the VPN frame, NetBird · Family (a static provider: lea's
 *   NAS, two records to configure by hand); PUT …/vpn-static/<ip>: 204,
 *   or 400 for an address outside 100.64.0.0/10 (AssignVPNAddress's
 *   words); DELETE …/vpn-static/<ip> and POST …/vpn-dns/ack: 204;
 * - impersonating: the real session answer, signed in as someone else.
 *
 * The fresh-auth popup is Plan 2's e2e helper (routeFreshAuth); every
 * other non-loopback request of the context is aborted.
 */
import type { BrowserContext, Page, Request, Route } from '@playwright/test';
import type {
  AIActivityResponse,
  CatalogEntry,
  ContainerStatus,
  InstanceAIResult,
  InstanceAIView,
  InstanceView,
  MailAdminViewResponse,
  MailProviderGetView,
  MailWireAccepted,
  VPNProviderView,
  VPNView,
} from '@portcullis/api';
import { aiView, anthropic, companion, line, provider as modelProvider } from '../apps/hub/components/ai/test-fixtures';
import { FAMILY, pageCatalogList, pageInstances } from '../apps/hub/test/fixtures/instance';
import type { Sent } from './apps-fixtures';
import { HUB_URL } from './fixtures-hub';
import { routeInstance } from './instance-fixtures';
import { AUTHORIZE_URL, FRESH_CLIENT, routeFreshAuth } from './updates-fixtures';

export type Scenario =
  | 'mail-wired'
  | 'mail-held'
  | 'mail-refused'
  | 'ai'
  | 'ai-unsupported'
  | 'ai-off'
  | 'vpn'
  | 'impersonating';

export { FAMILY };
export const STALWART = 'stalwart';
export const MAILCOW = 'mailcow';
export const GITEA = 'gitea';
export const NETBIRD = 'netbird';

/** The admin view's start page (the shape §19.13 checks) and its one-time ticket. */
export const ADMIN_URL = 'https://mail.example.org/portcullis/open';
export const TICKET = 'v1.e2e-ticket-7Qx2.c2lnbmF0dXJl_xyz';

export const MAIL_WARNING = "Mailboxes live in this instance's volumes: back it up before an update.";
export const VOID_ERROR = "the provider didn't answer";
export const HELD_REASON =
  "The template's mail block changed in the update to 0.13.3. Until you confirm it, the update is held";
export const BLOCK_HASH = 'blk-0133-9f2e';
export const MAILCOW_REFUSALS = [
  'Another mail server is wired: switch from Settings → Mail instead.',
  'stalwart is this server\'s mail server: use Switch… in Settings → Mail.',
];
export const WIRE_OP_ID = 'op-stalwart-wire';

export const COMPANION = 'nextcloud-mcp';
export const LEAVER = 'ugo';
export const UNSUPPORTED = 'Gitea has no MCP server Portcullis has vetted.';

export const VPN_RANGE = '100.64.0.0/10';
/** An address outside netbird's ranges (100.64.0.0/10 is 100.64.0.0–100.127.255.255): the assign is refused. */
export const OUTSIDE_IP = '100.128.0.9';
export const ASSIGN_REFUSAL = `${OUTSIDE_IP} is outside ${NETBIRD}'s ranges (${VPN_RANGE})`;

const NO_STORE = { 'Cache-Control': 'no-store' };
const isLoopback = (url: URL) => url.hostname === '127.0.0.1';
const on =
  (p: string | RegExp) =>
  (url: URL): boolean =>
    isLoopback(url) && (typeof p === 'string' ? url.pathname === p : p.test(url.pathname));

function body(r: Request): unknown {
  const raw = r.postData();
  return raw ? JSON.parse(raw) : null;
}

// --- The catalog and the instances ---

const stalwartEntry = pageCatalogList.find((t) => t.id === STALWART)!;

function catalogEntry(base: CatalogEntry, id: string, name: string, manifest: Partial<CatalogEntry['manifest']> = {}): CatalogEntry {
  return {
    ...base,
    id,
    template: id,
    instances: [id],
    enabled: true,
    subdomains: [id],
    manifest: { ...base.manifest, name, description: name + ' on your server.', ...manifest },
  };
}

/** GET /api/templates: the page's catalog (nextcloud's logo), the AI and VPN manifests, mailcow and netbird. */
export const e2eCatalog: CatalogEntry[] = [
  ...pageCatalogList.map((t) => {
    if (t.id === 'nextcloud') {
      return {
        ...t,
        logo_url: '/api/catalog/nextcloud/logo.svg',
        manifest: { ...t.manifest, ai: { mcp: [] } },
      } as CatalogEntry;
    }
    if (t.id === GITEA) return { ...t, manifest: { ...t.manifest, ai: { unsupported: UNSUPPORTED } } } as CatalogEntry;
    return t;
  }),
  catalogEntry(stalwartEntry, MAILCOW, 'Mailcow'),
  {
    ...catalogEntry(stalwartEntry, NETBIRD, 'NetBird', {
      vpn: { label: 'NetBird' } as NonNullable<CatalogEntry['manifest']['vpn']>,
    }),
    mail_provider: false,
  },
];

const stalwartInstance = pageInstances.find((i) => i.id === STALWART)!;

/** GET /api/instances: the page's list, plus mailcow and netbird. */
export const e2eInstances: InstanceView[] = [
  ...pageInstances,
  { ...stalwartInstance, id: MAILCOW, template: MAILCOW, default: true, project: 'pc-' + MAILCOW, label: 'Mailcow', name: 'Mailcow', hosts: { mailcow: 'mail2.example.org' }, access_group: '', admin_group: '' },
  {
    ...stalwartInstance,
    id: NETBIRD,
    template: NETBIRD,
    default: true,
    project: 'pc-' + NETBIRD,
    label: 'Family',
    name: 'NetBird · Family',
    hosts: { netbird: 'vpn.example.org' },
    access_group: 'users_' + NETBIRD,
    admin_group: 'admin_' + NETBIRD,
  },
];

// --- Mail ---

const FRESH_AUTH = { authorize_url: AUTHORIZE_URL, client_id: FRESH_CLIENT, redirect_uri: HUB_URL };
const STALWART_FACTS = { name: 'Stalwart', version: '0.13.2', checks: ['smtp', 'imap', 'jmap', 'dkim'] };

/** The mockup's wired Stalwart, a void of the mail passwords owed. */
export function mailView(o: Partial<MailProviderGetView> = {}): MailProviderGetView {
  return {
    wired: true,
    mode: 'wired · 3 domains',
    provider: STALWART_FACTS,
    void: { reason: 'restore of stalwart', since: '2026-12-21T18:10:00', error: VOID_ERROR },
    held: null,
    refused_because: [],
    warning: MAIL_WARNING,
    admin_view: true,
    label: 'Stalwart',
    fresh_auth: FRESH_AUTH,
    ...o,
  };
}

const held = { reason: HELD_REASON, since: '2026-12-22T06:00:00Z' };

function stalwartView(scenario: Scenario): MailProviderGetView {
  if (scenario === 'mail-held') return mailView({ void: null, held, block_hash: BLOCK_HASH, admin_view: false });
  if (scenario === 'impersonating') return mailView({ held, block_hash: BLOCK_HASH });
  return mailView();
}

/** mailcow: a second mail server, not wired, refused. */
export const mailcowView: MailProviderGetView = mailView({
  wired: false,
  mode: '',
  provider: { name: 'Mailcow', version: '2024-11', checks: ['smtp', 'imap'] },
  void: null,
  refused_because: MAILCOW_REFUSALS,
  admin_view: false,
  label: 'Mailcow',
  fresh_auth: null,
});

/**
 * The admin view's stub start page (a different origin, served by the
 * context's route, so it carries its own inline script): every hello's
 * port is answered "ready"; a ticket that arrives on one is kept.
 */
const STUB_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Stalwart admin</title></head>
<body><h1>Stalwart admin (read-only)</h1>
<script>
window.__pcTickets = [];
window.__pcOrigins = [];
window.addEventListener('message', function (e) {
  if (!e.data || e.data.type !== 'portcullis-mail-admin-hello' || !e.ports || !e.ports[0]) return;
  var port = e.ports[0];
  window.__pcOrigins.push(e.origin);
  port.onmessage = function (m) {
    if (m.data && m.data.type === 'portcullis-mail-admin-ticket') window.__pcTickets.push(m.data.ticket);
  };
  port.postMessage({ type: 'portcullis-mail-admin-ready' });
});
</script></body></html>`;

/** Routes ADMIN_URL on the context (the new tab is another page): each load is counted. */
async function routeAdminStub(context: BrowserContext, loads: string[]) {
  await context.route(
    (url) => url.href === ADMIN_URL,
    (route) => {
      loads.push(route.request().url());
      return route.fulfill({ contentType: 'text/html', headers: NO_STORE, body: STUB_PAGE });
    }
  );
}

// --- AI ---

/** The AI frame: nextcloud-mcp on, one leaver to dismiss. */
export function familyAI(scenario: Scenario): InstanceAIView {
  const c = companion({ unmatched: [LEAVER] });
  if (scenario === 'ai-off') return aiView({ master_off: true, companions: [companion({ status: 'unavailable' })] });
  return aiView({ companions: [c] });
}

/** gitea: unsupported, an alternative, and its model provider kinds. */
export const giteaAI: InstanceAIView = aiView({
  unsupported: UNSUPPORTED,
  alternative: { name: 'gitea-mcp', source: 'https://github.com/example/gitea-mcp', note: 'community-maintained' },
  companions: [],
  provider_kinds: { openai_compatible: 'many', anthropic: 'one' },
});

/** GET /api/ai/activity: lea's call, and a line with no person and no client. */
export const e2eActivity: AIActivityResponse = {
  lines: [line(), line({ time: '2026-12-22T07:59:00', user: '', client: '', tool: 'delete_file', decision: 'deny' })],
  incomplete: false,
  older_not_loaded: false,
} as AIActivityResponse;

// --- VPN ---

/** The VPN frame: NetBird · Family, 14 (9 online), fresh, two left out, lea's NAS, two records to configure. */
export const netbirdProvider: VPNProviderView = {
  id: NETBIRD,
  label: 'NetBird · Family',
  source: 'static',
  wired: true,
  stale: false,
  ranges: [VPN_RANGE],
  devices: 14,
  online: 9,
  refreshed_at: '2026-12-22T08:01:00',
  last_error: '',
  compat: null,
  problems: [
    { id: 'pixel-old', reason: "its owner guest1 isn't in the VPN users group" },
    { id: 'laptop-x', reason: 'no person matches its NetBird user' },
  ],
  dns_manual: true,
  dns_acked: false,
  dns_error: '',
  dns_records: [
    { name: 'family.example.org', type: 'A', value: '100.64.0.1' },
    { name: 'photos.example.org', type: 'A', value: '100.64.0.1' },
  ],
  static: [{ ip: '100.64.0.20', user: 'lea', name: 'nas-lea' }],
  refresh: '60s',
};

export const e2eVPN: VPNView = {
  mode: 'apps',
  public_enrol: false,
  wg: { up: true, error: '' },
  builtin: { subnet: '10.8.0.0/24', port: 51820, devices: 6, online: 2 },
  providers: [netbirdProvider],
  settings: { users_group: 'vpn_users', devices_per_person: 10, expiry: '90d' },
  failed_closed: [],
  reach: {
    [FAMILY]: { mode: 'vpn', via: [NETBIRD], public_links: false },
    immich: { mode: 'vpn', via: [NETBIRD, 'builtin'], public_links: false },
  },
};

const inRange = (ip: string) => /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(ip);

// --- The routes ---

export interface MailAIVPNRoutes {
  /** Every write: routeInstance's, then the ones answered here (each in order). */
  readonly sent: Sent[];
  /** The fresh-auth authorize URLs the popup opened. */
  authorizes: URL[];
  /** Each load of the admin view's stub start page (its URL). */
  adminLoads: string[];
  /** Every request URL of the page's context (the ticket must be in none). */
  urls: string[];
  /** Every answer of the page with a status >= 400 ("<status> <method> <url>"). */
  failures: string[];
  /** How many times a GET path was answered here. */
  reads(path: string): number;
}

/** Routes one scenario on the page (and its context: the fresh-auth popup and the admin view's tab). */
export async function routeMailAIVPN(page: Page, scenario: Scenario): Promise<MailAIVPNRoutes> {
  const imp = scenario === 'impersonating';
  const inst = await routeInstance(page, imp ? 'impersonating' : 'running');
  const authorizes: URL[] = [];
  await routeFreshAuth(page, authorizes);
  const adminLoads: string[] = [];
  await routeAdminStub(page.context(), adminLoads);
  const urls: string[] = [];
  page.context().on('request', (r) => urls.push(r.url()));
  // Every failed answer, by URL (the guard's "Failed to load resource" line names none).
  const failures: string[] = [];
  page.on('response', (r) => {
    if (r.status() >= 400) failures.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });

  const sent: Sent[] = [];
  const record = (r: Request) => sent.push({ method: r.method(), path: new URL(r.url()).pathname, body: body(r) });
  const counts: Record<string, number> = {};
  const answer = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json, headers: NO_STORE });
  const get = (p: string, value: () => unknown) =>
    page.route(on(p), (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      counts[p] = (counts[p] ?? 0) + 1;
      return answer(route, value());
    });
  /**
   * A write to path p (method m): recorded, then answered. As the Hub's CSRF
   * check (internal/httpapi/middleware.go), a write without
   * `Content-Type: application/json` (a bodiless DELETE or POST included)
   * is refused 415, so the suite pins that every write carries it.
   */
  const write = (p: string | RegExp, m: string, reply: (r: Request, route: Route) => Promise<void>) =>
    page.route(on(p), (route) => {
      const r = route.request();
      if (r.method() !== m) return route.fallback();
      record(r);
      const mt = (r.headers()['content-type'] ?? '').split(';', 1)[0]!.trim().toLowerCase();
      if (mt !== 'application/json') {
        return route.fulfill({ status: 415, contentType: 'text/plain', body: 'Content-Type must be application/json\n', headers: NO_STORE });
      }
      return reply(r, route);
    });
  const noContent = (route: Route) => route.fulfill({ status: 204, headers: NO_STORE });

  await get('/api/instances', () => e2eInstances);
  await get('/api/templates', () => e2eCatalog);
  // GET /api/templates/status/<id> (the Overview's containers, read for a
  // running instance; the fixture Hub records nextcloud-family's and
  // samba's only): one running container each.
  for (const [id, service] of [
    [STALWART, 'stalwart'],
    [MAILCOW, 'mailcow'],
    [NETBIRD, 'netbird'],
  ] as const) {
    await get(`/api/templates/status/${id}`, (): ContainerStatus[] => [
      { name: `pc-${id}-${service}-1`, service, state: 'running', status: 'running (healthy)' },
    ]);
  }
  for (const id of [MAILCOW, NETBIRD]) {
    await page.route(on(`/api/templates/lastop/${id}`), (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ contentType: 'application/json', body: 'null', headers: NO_STORE })
        : route.fallback()
    );
  }

  // Mail.
  await get(`/api/instances/${STALWART}/mail-provider`, () => stalwartView(scenario));
  await get(`/api/instances/${MAILCOW}/mail-provider`, () => mailcowView);
  await write(`/api/instances/${STALWART}/mail-provider`, 'PUT', (r, route) => {
    const wired = (body(r) as { wired?: boolean }).wired;
    const res: MailWireAccepted = {
      op_id: WIRE_OP_ID,
      op: wired ? 'mail.wire' : 'mail.unwire',
      instance: STALWART,
      poll: `/api/instances/${STALWART}/op?op_id=${WIRE_OP_ID}`,
      warning: MAIL_WARNING,
    };
    return answer(route, res, 202);
  });
  await write('/api/mail/provider/retry-void', 'POST', (_r, route) =>
    answer(route, { op_id: 'op-void', op: 'mail.void', instance: STALWART, poll: `/api/instances/${STALWART}/op?op_id=op-void` }, 202)
  );
  await write('/api/mail/admin-view', 'POST', (_r, route) => {
    const res: MailAdminViewResponse = { url: ADMIN_URL, ticket: TICKET };
    return answer(route, res);
  });

  // AI.
  await get(`/api/instances/${FAMILY}/ai`, () => familyAI(scenario));
  await get(`/api/instances/${GITEA}/ai`, () => giteaAI);
  await get('/api/ai/providers', () => ({ providers: [modelProvider(), anthropic] }));
  await get('/api/ai/activity', () => e2eActivity);
  await write(`/api/instances/${FAMILY}/ai`, 'PUT', (_r, route) => {
    const res: InstanceAIResult = { ...familyAI(scenario), restarts: true, warnings: [] };
    return answer(route, res);
  });
  await write(`/api/instances/${FAMILY}/ai/revoke`, 'POST', (_r, route) => answer(route, {}));
  await write(`/api/instances/${FAMILY}/ai/dismiss`, 'POST', (_r, route) => answer(route, {}));

  // VPN.
  await get('/api/vpn', () => e2eVPN);
  const staticPath = new RegExp(`^/api/instances/${NETBIRD}/vpn-static/[^/]+$`);
  await write(staticPath, 'PUT', (r, route) => {
    const ip = decodeURIComponent(new URL(r.url()).pathname.split('/').pop()!);
    if (!inRange(ip)) return answer(route, { error: ASSIGN_REFUSAL }, 400);
    return noContent(route);
  });
  await write(staticPath, 'DELETE', (_r, route) => noContent(route));
  await write(`/api/instances/${NETBIRD}/vpn-dns/ack`, 'POST', (_r, route) => noContent(route));

  return {
    get sent() {
      return [...inst.sent, ...sent];
    },
    authorizes,
    adminLoads,
    urls,
    failures,
    reads: (p) => counts[p] ?? 0,
  };
}
