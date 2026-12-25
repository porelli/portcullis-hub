/**
 * Settings → Servers' e2e scenarios (Plan 7f; settings-servers.spec.ts),
 * after the approved settings-servers.html mockup. Built on routeSettings
 * (the shared base, hub-settings-fixtures.ts' extension contract).
 *
 * The recorded files (internal/httpapi/testdata/uismoke/next/hub/, each
 * decoded into its handler's Go type by TestUIFixtureHubShapes; the spec
 * checks they equal the data here):
 *
 * - _api_servers_docker.json (GET /api/servers, routed here: the fixture
 *   Hub's own _api_servers.json is Plan 3b's two-server list, which the
 *   instance page's suites use): the mockup's four (the primary, Garage
 *   NAS, Attic Pi offline with problem.code offline, Lab box enrolling)
 *   and one hostile worker (Review Focus 3): named `NAS <b>`, a
 *   64-character id, agent version `0.9<script>`, bind root
 *   `/srv/"; rm -rf /` and a 300-character agent error;
 * - _api_servers_kube.json (routed here, on Kubernetes): the primary and
 *   the cluster nodes n1–n4 (n4 enrolling);
 * - _api_servers_nas-garage.json, _api_servers_primary.json (GET
 *   /api/servers/{id}, served by the fixture Hub): two Settings sheets;
 * - _api_ha.json (GET /api/ha, served by the fixture Hub): HA on, two
 *   checklist items missing, n2 in maintenance, a hostile warning;
 * - _api_ha_off.json (routed here for ha-off): HA off, the command.
 *
 * The session carries the fresh sign-in parameters (AUTHORIZE_URL); the
 * popup is Plan 1's fake authorize page (routeFreshAuth), which sends the
 * flow back with FRESH_CODE. Every Servers write is answered here (the
 * fixture Hub has no worker); routes.sent records every one.
 *
 * Scenarios:
 * - docker: the Docker list; every write accepted;
 * - kubernetes: the runtime is kubernetes, the cluster nodes, HA on;
 * - ha-off: kubernetes, HA off;
 * - ha-error: kubernetes, GET /api/ha answers 503 (every read);
 * - revoke-lost: kubernetes; the revoke answers 502 (the API servers
 *   restart when a node is revoked), then the list shows it revoked but
 *   not confirmed until 2 s after the POST, then revoked and confirmed;
 * - remove-refused: docker; a DELETE would be refused (409), though the
 *   page never sends one for a worker with instances;
 * - impersonating: routeSettings' impersonating session (the Docker list,
 *   or the Kubernetes one with opts.kube); every non-GET Servers or HA
 *   call answers 403 kind impersonating, as RefuseWhileImpersonated does.
 */
import type { Page, Route } from '@playwright/test';
import type { HAMaintenanceAnswer, HAView, ServerDetail, ServerView, ServersPage } from '@portcullis/api';
import { readRecorded } from './apps-fixtures';
import { HUB_URL } from './fixtures-hub';
import { NO_STORE, answer, on, requestBody, routeSettings, type SettingsRoutes } from './hub-settings-fixtures';
import { AUTHORIZE_URL, FRESH_CLIENT, FRESH_CODE, routeFreshAuth } from './updates-fixtures';

export { FRESH_CODE };

export type ServersScenario = 'docker' | 'kubernetes' | 'ha-off' | 'ha-error' | 'revoke-lost' | 'remove-refused' | 'impersonating';

/** A "now" five hours into the Rome day of the mockup (22 Dec, 12:05). */
export const NOW = '2026-12-22T11:05:00Z';

/** The join code the add answers (shown once, never kept: Review Focus 1). */
export const JOIN_CODE = 'pcj1-7f3a9c2e-4b6d8f0a-1c3e5b7d-9f2a4c6e';
export const JOIN_EXPIRES = '2026-12-22T11:20:00Z';
export const ENROL_OP_ID = 'op-enrol-lab-e2e';
/** The Hub's refusal of a write while impersonating (internal/httpapi/middleware.go errWhileImpersonated). */
export const IMP_REFUSAL = 'not while you are signed in as someone else: Stop first';
/** ha-error's answer. */
export const HA_ERROR = "nodeadm isn't answering";
/** revoke-lost's 502 body (the API servers restarting). */
export const REVOKE_LOST = 'upstream connect error or disconnect/reset before headers';

// ── The servers (the mockup's, gen/servers.py SRV and NODES) ─────────

const ids = (n: number, p: string) => Array.from({ length: n }, (_, i) => `${p}-${i + 1}`);
const OFF = { mode: 'off', hour: 0, weekday: 0 } as const;

export const HOSTILE_ID = 'nas-hostile-0123456789abcdef0123456789abcdef0123456789abcdef0123';
export const HOSTILE_NAME = 'NAS <b>';
export const HOSTILE_AGENT = '0.9<script>';
export const HOSTILE_ROOT = '/srv/"; rm -rf /';
export const ERROR_300 = 'agent: disk check of /srv/"; rm -rf / failed: <b>permission denied</b> &amp; retrying; '.repeat(10).slice(0, 300);
export const HOSTILE_WARNING = '<img src=x onerror=alert(1)>';

const base = {
  rootless: false,
  data_total: 0,
  data_free: 0,
  problem: null,
} as const;

export const PRIMARY: ServerView = {
  ...base,
  id: 'primary',
  name: 'This server',
  state: 'ready',
  runtime: 'docker',
  arch: 'amd64',
  cpus: 8,
  mem_bytes: 32e9,
  disk_total: 480e9,
  disk_free: 212e9,
  data_total: 3.6e12,
  data_free: 1.4e12,
  instances: ids(31, 'app'),
  backup_schedule: { mode: 'daily', hour: 3, weekday: 0 },
};

export const ATTIC_PI: ServerView = {
  ...base,
  id: 'attic-pi',
  name: 'Attic Pi',
  state: 'offline',
  error: 'dial tcp 192.168.1.40:7443: i/o timeout',
  runtime: 'docker',
  arch: 'arm64',
  cpus: 4,
  mem_bytes: 8e9,
  disk_total: 64e9,
  disk_free: 12e9,
  instances: ['pihole', 'homebridge'],
  last_contact: '2026-12-21T17:40:00Z',
  agent_version: '0.9.3',
  cert_not_after: '2027-01-09T10:00:00Z',
  tunnel_ip: '10.77.0.3',
  bind_roots: ['/srv'],
  problem: { code: 'offline', since: '2026-12-21T17:40:00Z' },
  backup_schedule: OFF,
};

export const LAB: ServerView = {
  ...base,
  id: 'lab',
  name: 'Lab box',
  state: 'enrolling',
  runtime: '',
  arch: '',
  cpus: 0,
  mem_bytes: 0,
  disk_total: 0,
  disk_free: 0,
  instances: [],
  backup_schedule: OFF,
};

export const NAS: ServerView = {
  ...base,
  id: 'nas-garage',
  name: 'Garage NAS',
  state: 'ready',
  runtime: 'podman',
  rootless: true,
  arch: 'amd64',
  cpus: 4,
  mem_bytes: 16e9,
  disk_total: 500e9,
  disk_free: 410e9,
  data_total: 8e12,
  data_free: 6.2e12,
  instances: ['jellyfin', 'qbittorrent', 'immich-ml', 'paperless', 'syncthing'],
  last_contact: '2026-12-22T11:03:00Z',
  agent_version: '0.9.4',
  cert_not_after: '2027-01-30T10:00:00Z',
  tunnel_ip: '10.77.0.2',
  bind_roots: ['/srv', '/tank'],
  backup_schedule: { mode: 'weekly', hour: 4, weekday: 0 },
};

export const HOSTILE: ServerView = {
  ...base,
  id: HOSTILE_ID,
  name: HOSTILE_NAME,
  state: 'ready',
  error: ERROR_300,
  runtime: 'docker',
  arch: 'amd64',
  cpus: 2,
  mem_bytes: 4e9,
  disk_total: 120e9,
  disk_free: 80e9,
  instances: [],
  last_contact: '2026-12-22T11:04:00Z',
  agent_version: HOSTILE_AGENT,
  cert_not_after: '2027-02-14T10:00:00Z',
  tunnel_ip: '10.77.0.4',
  bind_roots: [HOSTILE_ROOT],
  problem: { code: 'agent_error', since: '2026-12-22T10:50:00Z' },
  backup_schedule: OFF,
};

/** The Hub's order: the primary first, then the workers by id. */
export const DOCKER_PAGE: ServersPage = {
  servers: [PRIMARY, ATTIC_PI, LAB, NAS, HOSTILE],
  fresh_auth: null,
  add_kind: 'worker',
};

const node = (id: string, name: string, o: Partial<ServerView>): ServerView => ({
  ...base,
  id,
  name,
  state: 'ready',
  runtime: 'kubernetes',
  arch: 'amd64',
  cpus: 0,
  mem_bytes: 0,
  disk_total: 0,
  disk_free: 0,
  instances: [],
  kind: 'cluster-node',
  role: 'server',
  class: 'home',
  site: 'main',
  backup_schedule: null,
  ...o,
});

export const KUBE_PAGE: ServersPage = {
  servers: [
    {
      ...LAB,
      id: 'primary',
      name: 'This server',
      state: 'ready',
      runtime: 'kubernetes',
    },
    node('n1', 'NUC 1', {
      cpus: 8,
      mem_bytes: 32e9,
      instances: ids(14, 'a'),
      mesh_ip: '10.78.0.1',
      ingress: true,
      storage: true,
    }),
    node('n2', 'NUC 2', {
      cpus: 8,
      mem_bytes: 32e9,
      instances: ids(11, 'b'),
      mesh_ip: '10.78.0.2',
      ingress: true,
      storage: true,
    }),
    node('n3', 'Hetzner', {
      cpus: 4,
      mem_bytes: 16e9,
      instances: ids(6, 'c'),
      class: 'cloud',
      site: 'fsn',
      mesh_ip: '10.78.0.3',
      ingress: true,
    }),
    node('n4', 'Attic NUC', { state: 'enrolling', role: 'agent', arch: '' }),
  ],
  fresh_auth: null,
  add_kind: 'cluster-node',
};

export const NAS_DETAIL: ServerDetail = {
  ...NAS,
  local_networks: ['192.168.1.0/24', 'fd00:1::/64'],
  local_networks_default: false,
  backup_schedule: { mode: 'weekly', hour: 4, weekday: 0 },
};

const DEFAULT_NETS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7', '100.64.0.0/10'];

export const PRIMARY_DETAIL: ServerDetail = {
  ...PRIMARY,
  bind_roots: ['/srv'],
  local_networks: DEFAULT_NETS,
  local_networks_default: true,
  backup_schedule: { mode: 'daily', hour: 3, weekday: 0 },
};

/** Any other listed server's detail (the Hub's defaults: the default list, its schedule). */
export function detailOf(s: ServerView): ServerDetail {
  const cluster = s.kind === 'cluster-node';
  return {
    ...s,
    local_networks: cluster ? [] : DEFAULT_NETS,
    local_networks_default: !cluster,
    backup_schedule: s.backup_schedule ?? OFF,
  };
}

// ── The HA view (gen/servers.py CHECK, HANODES, ha_content) ───────

const item = (id: string, text = '') => ({ id, ok: !text, text });
const haNode = (
  name: string,
  role: string,
  cls: string,
  site: string,
  ready: boolean,
  fencing: boolean,
  n1: HAView['nodes'][number]['n_minus_1']
): HAView['nodes'][number] => ({
  name,
  role,
  class: cls,
  site,
  ready,
  fencing,
  n_minus_1: n1,
});

export const MAINT_UNTIL = '2026-12-22T13:40:00Z';
export const TIE_BREAKER = 'Only main can survive on its own: add a tie-breaker at a third location (a small cloud VM or a Pi elsewhere).';
export const ENROLL_GAP =
  'Device enrolment (enroll) runs as one copy in HA: while its node is down, new invites and certificate enrolments wait until it is back on another node. Sign-in itself keeps working.';
export const N1_TEXT = "the N−1 check isn't green";
export const WATCHDOG_TEXT = "node n2 has no watchdog: fencing can't be confirmed";
export const BACKUP_TEXT = 'set an offsite backup destination first';

const SITES: HAView['sites'] = [
  {
    name: 'main',
    primary: true,
    nodes: ['n1', 'n2', 'n4'],
    servers: ['n1', 'n2'],
    gateway: 'n1',
    ingress: ['n1', 'n2'],
    rtt_ms: 2,
  },
  {
    name: 'fsn',
    primary: false,
    nodes: ['n3'],
    servers: ['n3'],
    gateway: 'n3',
    ingress: ['n3'],
    rtt_ms: 38,
  },
];
const GUARANTEE = 'Degraded: one more failure may lose the last writes';
const okItems = ['nodes', 'servers', 'storage', 'ingress'];

/** GET /api/ha's answer (the view and fresh_auth). */
export type HAPage = HAView & { fresh_auth: null };

export const HA_ON: HAPage = {
  experimental: true,
  enabled: true,
  checklist: [
    ...okItems.map((id) => item(id)),
    item('backup_destination'),
    item('n_minus_1', N1_TEXT),
    item('watchdog', WATCHDOG_TEXT),
    item('site_gateway'),
    item('site_rtt'),
  ],
  guarantee: GUARANTEE,
  guarantee_code: 'degraded',
  nodes: [
    haNode('n1', 'server', 'home', 'main', true, true, 'green'),
    {
      ...haNode('n2', 'server', 'home', 'main', true, false, 'yellow'),
      maintenance: { since: '2026-12-22T11:40:00Z', until: MAINT_UNTIL },
    },
    haNode('n3', 'server', 'cloud', 'fsn', true, true, 'red'),
    haNode('n4', 'agent', 'home', 'main', false, false, 'unknown'),
  ],
  quorum: {
    etcd: { voters: 3, healthy: 3 },
    vault: { voters: 3, healthy: 2 },
    sentinel: { voters: 3, healthy: 3 },
  },
  sites: SITES,
  dns: [
    {
      name: 'example.org',
      addresses: ['203.0.113.7', '198.51.100.4'],
      worst_case_text: 'if an ingress node fails, about 2 min of errors for some visitors (TTL 60 s).',
      per_site: [
        {
          site: 'main',
          healthy: true,
          worst_case_text: '',
          ingress: ['n1', 'n2'],
          addresses: ['203.0.113.7'],
          blind_probers: 0,
        },
        {
          site: 'fsn',
          healthy: true,
          worst_case_text: '',
          ingress: ['n3'],
          addresses: ['198.51.100.4'],
          blind_probers: 1,
        },
      ],
    },
  ],
  credentials_note: 'Vault 2/3: n2 holds a stale unseal share; run ./portcullis ha repair-vault on n1',
  command: './portcullis ha enable',
  frontdoor: {
    state: 'leading',
    error: '',
    snapshot_stale: false,
    snapshot_at: '',
  },
  volumes: [
    { name: 'core-postgres', robustness: 'healthy', degraded_since: null },
    {
      name: 'core-keycloak',
      robustness: 'degraded',
      degraded_since: '2026-12-22T08:12:00Z',
    },
  ],
  warnings: [TIE_BREAKER, HOSTILE_WARNING],
  known_gaps: [ENROLL_GAP, 'Mail isn’t highly available yet: it runs on one node.'],
  fresh_auth: null,
};

export const HA_OFF: HAPage = {
  experimental: true,
  enabled: false,
  checklist: [
    ...okItems.map((id) => item(id)),
    item('backup_destination', BACKUP_TEXT),
    item('n_minus_1'),
    item('watchdog', WATCHDOG_TEXT),
    item('site_gateway'),
    item('site_rtt'),
  ],
  guarantee: GUARANTEE,
  guarantee_code: 'degraded',
  nodes: [
    haNode('n1', 'server', 'home', 'main', true, true, 'green'),
    haNode('n2', 'server', 'home', 'main', true, false, 'green'),
    haNode('n3', 'server', 'cloud', 'fsn', true, true, 'green'),
    haNode('n4', 'agent', 'home', 'main', false, false, 'unknown'),
  ],
  quorum: {
    etcd: { voters: 3, healthy: 3 },
    vault: { voters: 0, healthy: 0 },
    sentinel: { voters: 0, healthy: 0 },
  },
  sites: SITES,
  dns: [],
  credentials_note: '',
  command: './portcullis ha enable',
  frontdoor: { state: '', error: '', snapshot_stale: false, snapshot_at: '' },
  volumes: [],
  warnings: [TIE_BREAKER],
  known_gaps: [ENROLL_GAP],
  fresh_auth: null,
};

/** Each recorded file and the data it must equal. */
export const RECORDED_SERVERS: Record<string, unknown> = {
  '_api_servers_docker.json': DOCKER_PAGE,
  '_api_servers_kube.json': KUBE_PAGE,
  '_api_servers_nas-garage.json': NAS_DETAIL,
  '_api_servers_primary.json': PRIMARY_DETAIL,
  '_api_ha.json': HA_ON,
  '_api_ha_off.json': HA_OFF,
};

// ── routeServers ────────────────────────────────────────────────────

export interface ServersRoutes extends SettingsRoutes {
  /** The fresh-auth authorize URLs the popup opened. */
  readonly authorizes: URL[];
  /** How many times a GET of this path was answered (any listener). */
  reads(path: string): number;
}

const method = (route: Route) => route.request().method();
const idOf = (route: Route) => decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3] ?? '');
const impRefusal = (route: Route) =>
  route.fulfill({
    status: 403,
    contentType: 'text/plain; charset=utf-8',
    body: IMP_REFUSAL + '\n',
    headers: {
      ...NO_STORE,
      'X-Content-Type-Options': 'nosniff',
      'X-Portcullis-Error-Kind': 'impersonating',
    },
  });

export async function routeServers(page: Page, scenario: ServersScenario, opts: { kube?: boolean } = {}): Promise<ServersRoutes> {
  const imp = scenario === 'impersonating';
  const kube = opts.kube || ['kubernetes', 'ha-off', 'ha-error', 'revoke-lost'].includes(scenario);
  const routes = await routeSettings(page, imp ? 'impersonating' : 'base');
  const authorizes: URL[] = [];
  const gets = new Map<string, number>();
  page.on('request', (r) => {
    if (r.method() !== 'GET') return;
    const p = new URL(r.url()).pathname;
    gets.set(p, (gets.get(p) ?? 0) + 1);
  });

  // The fresh-auth popup (and nothing else leaves the machine).
  await routeFreshAuth(page, authorizes);

  // The session: the fresh sign-in parameters, and impersonating its target
  // (this route wins over routeSettings', so it sets both).
  await page.route(on('/api/session'), async (route) => {
    if (method(route) !== 'GET') return route.fallback();
    const res = await route.fetch();
    const json = await res.json();
    json.fresh_auth = {
      authorize_url: AUTHORIZE_URL,
      client_id: FRESH_CLIENT,
      redirect_uri: HUB_URL,
    };
    if (imp)
      json.impersonation = {
        admin: 'alice',
        target: 'bob',
        expires_at: new Date(Date.now() + 20 * 60_000).toISOString(),
      };
    return route.fulfill({ response: res, json });
  });

  if (kube) {
    await page.route(on('/api/runtime'), async (route) => {
      if (method(route) !== 'GET') return route.fallback();
      const json = await (await route.fetch()).json();
      return answer(route, { ...json, runtime: 'kubernetes', rootless: false });
    });
  }

  // The list: recorded, then as the writes here left it.
  let revokedAt = 0;
  const removed = new Set<string>();
  const list = (): ServersPage => {
    const rec = readRecorded(kube ? '_api_servers_kube.json' : '_api_servers_docker.json') as ServersPage;
    const servers = rec.servers
      .filter((s) => !removed.has(s.id))
      .map((s): ServerView => {
        if (!revokedAt || s.id !== 'n3') return s;
        const confirmed = Date.now() - revokedAt >= 2000;
        return confirmed
          ? { ...s, state: 'revoked', revoke_confirmed: true, problem: null }
          : {
              ...s,
              state: 'revoked',
              problem: {
                code: 'revoking',
                since: new Date(revokedAt).toISOString(),
              },
            };
      });
    return { ...rec, servers };
  };

  await page.route(on('/api/servers'), (route) => {
    if (method(route) === 'GET') return answer(route, list());
    if (method(route) !== 'POST') return route.fallback();
    const b = (requestBody(route.request()) ?? {}) as Record<string, unknown>;
    const id = String(b.id ?? '');
    const poll = `/api/servers/${id}/op?op_id=${ENROL_OP_ID}`;
    if (b.kind === 'cluster-node') {
      return answer(
        route,
        {
          code: JOIN_CODE,
          expires_at: JOIN_EXPIRES,
          op_id: ENROL_OP_ID,
          op: 'server_enrol',
          poll,
          role: 'agent',
          class: 'home',
          site: 'main',
          ingress: false,
          storage: false,
          warnings: [],
          notice: '',
          command: 'curl -fsSL https://hub.example.org/join.sh | sh',
        },
        201
      );
    }
    return answer(
      route,
      {
        code: JOIN_CODE,
        expires_at: JOIN_EXPIRES,
        op_id: ENROL_OP_ID,
        op: 'server_enrol',
        poll,
      },
      201
    );
  });

  // One server: its recorded detail (nas-garage, primary: the fixture Hub), else built from the list; Remove.
  await page.route(on(/^\/api\/servers\/[^/]+$/), (route) => {
    const id = idOf(route);
    if (method(route) === 'GET') {
      if (id === 'nas-garage' || id === 'primary') return route.fallback();
      const s = list().servers.find((x) => x.id === id);
      return s ? answer(route, detailOf(s)) : answer(route, { error: `server ${id} not found` }, 404);
    }
    if (method(route) !== 'DELETE') return route.fallback();
    if (scenario === 'remove-refused') return answer(route, { error: `server ${id} still has instances` }, 409);
    removed.add(id);
    return answer(route, { status: 'removed', server: id });
  });

  // Save: the Hub answers the server's new detail.
  await page.route(on(/^\/api\/servers\/[^/]+\/settings$/), (route) => {
    if (method(route) !== 'PUT') return route.fallback();
    const id = idOf(route);
    const b = (requestBody(route.request()) ?? {}) as Partial<ServerDetail>;
    const rec = id === 'nas-garage' ? NAS_DETAIL : id === 'primary' ? PRIMARY_DETAIL : detailOf(list().servers.find((x) => x.id === id)!);
    return answer(route, {
      ...rec,
      ...(b.backup_schedule ? { backup_schedule: b.backup_schedule } : {}),
    });
  });

  // Revoke (revoke-lost: the answer is lost, but the revoke happened); Stop enrolment.
  await page.route(on(/^\/api\/servers\/[^/]+\/revoke$/), (route) => {
    if (method(route) !== 'POST') return route.fallback();
    const id = idOf(route);
    if (scenario === 'revoke-lost') {
      revokedAt = Date.now();
      return route.fulfill({
        status: 502,
        contentType: 'text/plain; charset=utf-8',
        body: REVOKE_LOST,
        headers: NO_STORE,
      });
    }
    return answer(route, { status: 'revoked', server: id });
  });
  await page.route(on(/^\/api\/servers\/[^/]+\/op\/stop$/), (route) =>
    method(route) === 'POST' ? answer(route, { status: 'stopping', server: idOf(route) }, 202) : route.fallback()
  );

  // The HA view: on (recorded, the fixture Hub), off, or unreadable.
  if (scenario === 'ha-off' || scenario === 'ha-error') {
    await page.route(on('/api/ha'), (route) => {
      if (method(route) !== 'GET') return route.fallback();
      if (scenario === 'ha-error') return answer(route, { error: HA_ERROR }, 503);
      return answer(route, readRecorded('_api_ha_off.json'));
    });
  }
  await page.route(on('/api/ha/maintenance'), (route) => {
    if (method(route) !== 'POST') return route.fallback();
    const b = (requestBody(route.request()) ?? {}) as {
      node?: string;
      on?: boolean;
    };
    const a: HAMaintenanceAnswer = b.on
      ? {
          node: String(b.node),
          on: true,
          until: '2026-12-22T13:05:00Z',
          storage: 'replicas stay on 2 nodes',
        }
      : { node: String(b.node), on: false };
    return answer(route, a);
  });

  // Impersonating: the Hub refuses every request but GET and HEAD. Added last, so it wins.
  if (imp) {
    await page.route(on(/^\/api\/(servers|ha)(\/|$)/), (route) => {
      const m = method(route);
      return m === 'GET' || m === 'HEAD' ? route.fallback() : impRefusal(route);
    });
  }

  return { ...routes, authorizes, reads: (p) => gets.get(p) ?? 0 };
}
