/**
 * The instance page suite's scenarios (instance.spec.ts), after the
 * approved instance-overview.html and instance-tabs.html mockups and the
 * page's unit fixtures (apps/hub/test/fixtures/instance.ts). The fixture
 * Hub answers the static GETs from internal/httpapi/testdata/uismoke/next/hub/
 * (RECORDED below, a test checks they agree with the shared fixtures):
 * nextcloud-family's containers, logs and last operation, the servers,
 * the domains and the VPN view. What depends on the scenario is routed
 * here, on top of routeApps' shell answers (the drift, the sweep, nothing
 * leaving the machine): GET /api/instances (the page's list), the catalog
 * (nextcloud with its two host routers and its sign-in notes), the
 * doctor's report (one finding for nextcloud-family), the directory, the
 * backups and the writes. Any other write to the Hub's /api/ is recorded
 * in sent too (answered {} and never sent on), so "nothing was written"
 * sees every write.
 *
 * - running: as recorded;
 * - failed: nextcloud-family's last restart failed;
 * - deleting: nextcloud-family's delete stopped part-way;
 * - refused: PUT hosts answers 409 (another app uses the hostname);
 * - missing: the page of nextcloud-old, an id nothing knows;
 * - deleted-mid-view: nextcloud-family is in the list until
 *   deleteElsewhere(), then every later answer lacks it (Review Focus 1);
 * - impersonating: the real session answer, signed in as someone else;
 *   nextcloud-family runs on nas-garage, moved there 2 days ago (Undo,
 *   Remove the old copy, Lift quarantine, Move to the primary), its admins
 *   group is missing (Create missing groups), a restart runs (Show
 *   progress), gitea is orphaned (Forget…), vaultwarden is stopped
 *   (Enable) and immich's delete stopped part-way (open Delete).
 */
import type { Page, Request } from '@playwright/test';
import type { DomainView, InstanceView, LogLine, LogsView, OpRecord, VPNProviderView, VPNView } from '@portcullis/api';
import { appsDirectory } from '../apps/hub/test/fixtures/apps';
import {
  FAMILY,
  familyBackups,
  familyEnableOk,
  familyStatus,
  haEnableFailed,
  pageCatalogList,
  pageDirectory,
  pageDoctor,
  pageInstances,
  pageServers,
  restartRunning,
} from '../apps/hub/test/fixtures/instance';
import { routeApps, type Sent } from './apps-fixtures';

export type Scenario = 'running' | 'failed' | 'deleting' | 'refused' | 'missing' | 'deleted-mid-view' | 'impersonating';

export { FAMILY };
export const FAMILY_NAME = 'Nextcloud · Family';
export const MISSING_ID = 'nextcloud-old';
export const MOVE_OP_ID = 'op-family-move';
export const HOSTS_REFUSAL = 'family.example.org is used by nextcloud';

/** The 5000-character log line (Review Focus 4): no spaces, so only a forced wrap or a scroll can hold it. */
export const LONG_LINE = 'x'.repeat(4990) + '-long-line';
/** A line that looks like markup: it must show as these characters, never as elements. */
export const HTML_LINE = '<img src="/x.png" alt="x"><b>bold</b> <script>alert(1)</script>';

const line = (o: Partial<LogLine>): LogLine => ({ service: 'app', ts: '2026-12-22T07:41:02Z', level: '', line: '', ...o });

/** GET /api/templates/logs/nextcloud-family (fixed UTC times: the file is the same in every time zone). */
export const e2eLogs: LogsView = {
  lines: [
    line({ line: '[notice] Apache/2.4.62 configured -- resuming normal operations' }),
    line({ service: 'office', ts: '2026-12-22T07:41:09Z', level: 'warn', line: 'wsd-00001: Warning: unable to set seccomp filter' }),
    line({ service: 'office', ts: '2026-12-22T07:41:12Z', level: 'error', line: 'ERROR: loolwsd exited with status 1' }),
    line({ service: 'db', ts: '2026-12-22T07:41:13Z', level: 'info', line: 'LOG:  checkpoint complete' }),
    line({ service: 'redis', ts: '', line: '1:M Ready to accept connections tcp' }),
  ],
  services: ['app', 'db', 'office', 'redis'],
};

/** The logs with the 5000-character line and the markup-looking one (routed by the logs test). */
export const e2eLogsLong: LogsView = {
  ...e2eLogs,
  lines: [
    ...e2eLogs.lines,
    line({ service: 'db', ts: '2026-12-22T07:41:15Z', level: 'info', line: LONG_LINE }),
    line({ service: 'app', ts: '2026-12-22T07:41:16Z', line: HTML_LINE }),
  ],
};

/** GET /api/templates/lastop/nextcloud-family: the unit fixture's enable at a fixed UTC time. */
export const e2eLastOp: OpRecord = { ...familyEnableOk, at: '2026-12-22T07:41:00Z' };

const domain = (name: string, state = 'ready'): DomainView => ({
  name,
  provider: 'porkbun',
  records_ok: state === 'ready',
  cert_not_after: null,
  last_error: '',
  state,
  caa_ok: true,
  dnssec: '',
});

/**
 * GET /api/domains: the Settings → Network mockup's two added domains
 * (Plan 7b; hub-settings-network-fixtures.ts' RECORDED_NETWORK too):
 * team-b waiting for records with its CAA error, photos ready.
 */
export const e2eDomains: DomainView[] = [
  {
    ...domain('team-b.example.org', 'waiting for records'),
    provider: 'cloudflare',
    last_error: 'The CAA record still names the old account: the website certificate can’t be issued yet.',
    caa_ok: false,
    dnssec: 'unsigned',
  },
  { ...domain('photos.family.net'), cert_not_after: '2027-03-19T10:00:00Z' },
];

function provider(id: string, label: string, wired: boolean, o: Partial<VPNProviderView> = {}): VPNProviderView {
  return {
    id,
    label,
    source: 'hook',
    wired,
    stale: false,
    ranges: ['100.64.0.0/10'],
    devices: 2,
    online: 1,
    ...o,
    refreshed_at: null,
    last_error: '',
    compat: null,
    problems: [],
    dns_manual: false,
    dns_acked: false,
    dns_error: '',
    dns_records: [],
    static: [],
    refresh: '60s',
  };
}

/** GET /api/vpn: the Access mockup's frame (server mode, the built-in and NetBird · Family wired, both ticked). */
export const e2eVPN: VPNView = {
  mode: 'server',
  public_enrol: false,
  wg: { up: true, error: '' },
  builtin: { subnet: '10.77.0.0/24', port: 51820, devices: 3, online: 1 },
  providers: [
    provider('netbird', 'NetBird · Family', true),
    provider('tailscale', 'Tailscale', false),
    // Plan 7b's third (Settings → Network → VPN): wired, its map stale.
    provider('headscale', 'Headscale · Home', true, { stale: true, devices: 4, online: 2 }),
  ],
  settings: { users_group: '', devices_per_person: 10, expiry: '1y' },
  failed_closed: [],
  reach: { [FAMILY]: { mode: 'vpn', via: ['builtin', 'netbird'], public_links: true } },
};

/** Each recorded answer (the file under FIXTURES) and the shared fixture it must equal. */
export const RECORDED_INSTANCE: Record<string, unknown> = {
  [`_api_templates_status_${FAMILY}.json`]: familyStatus,
  [`_api_templates_logs_${FAMILY}.json`]: e2eLogs,
  [`_api_templates_lastop_${FAMILY}.json`]: e2eLastOp,
  '_api_servers.json': pageServers,
  '_api_domains.json': e2eDomains,
  '_api_vpn.json': e2eVPN,
};

/** GET /api/templates: the page's catalog, nextcloud with its logo (the header draws it). */
const e2ePageCatalog = pageCatalogList.map((t) =>
  t.id === 'nextcloud' ? { ...t, logo_url: '/api/catalog/nextcloud/logo.svg' } : t
);

const DAY = 24 * 3600 * 1000;

/** The scenario's GET /api/instances. */
function instancesFor(scenario: Scenario): InstanceView[] {
  const edit = (id: string, o: Partial<InstanceView>) => (i: InstanceView) => (i.id === id ? { ...i, ...o } : i);
  if (scenario === 'deleting') return pageInstances.map(edit(FAMILY, { state: 'deleting' }));
  if (scenario === 'impersonating') {
    return pageInstances
      .map(edit(FAMILY, { server: 'nas-garage', moved_from: { server: '', at: new Date(Date.now() - 2 * DAY).toISOString() } }))
      .map(edit('gitea', { state: 'orphaned', server: 'nas-garage' }))
      .map(edit('vaultwarden', { state: 'disabled' }))
      .map(edit('immich', { state: 'deleting' }));
  }
  return pageInstances;
}

/** nextcloud-family's failed restart (the Logs tab shows it first). */
export const familyRestartFailed: OpRecord = {
  ...haEnableFailed,
  op: 'restart',
  op_id: 'op-family-restart',
  error: 'office: container exited with code 1',
};

/** The move's running record (the progress sheet). */
const moveRecord: OpRecord = {
  op: 'move',
  op_id: MOVE_OP_ID,
  at: '2026-12-22T09:00:00Z',
  ok: false,
  running: true,
  stoppable: false,
  steps: [
    { key: 'backup', label: 'Back up the instance', state: 'running', started_at: '2026-12-22T09:00:00Z' },
    { key: 'restore', label: 'Restore it on nas-garage', state: 'waiting' },
  ],
};

const NO_STORE = { 'Cache-Control': 'no-store' };
const isLoopback = (url: URL) => url.hostname === '127.0.0.1';
const on =
  (p: string) =>
  (url: URL): boolean =>
    url.pathname === p && isLoopback(url);

function body(r: Request): unknown {
  const raw = r.postData();
  return raw ? JSON.parse(raw) : null;
}

export interface InstanceRoutes {
  /** Every write: routeApps' answered ones, then the ones answered here (each in order). */
  readonly sent: Sent[];
  /** From now on the logs carry LONG_LINE and HTML_LINE. */
  longLogs(): Promise<void>;
  /** How many times GET /api/instances was answered. */
  instanceReads(): number;
  /** deleted-mid-view: from now on GET /api/instances lacks nextcloud-family. */
  deleteElsewhere(): void;
}

/** Routes one scenario on the page. */
export async function routeInstance(page: Page, scenario: Scenario): Promise<InstanceRoutes> {
  const sent: Sent[] = [];
  // Any write no route below answers (routes added first are matched last):
  // recorded, answered {} and never sent on to the fixture Hub.
  await page.route(
    (url) => isLoopback(url) && url.pathname.startsWith('/api/'),
    (route) => {
      const r = route.request();
      if (r.method() === 'GET' || r.method() === 'HEAD') return route.fallback();
      record(r);
      return route.fulfill({ json: {}, headers: NO_STORE });
    }
  );
  const apps = await routeApps(page, scenario === 'impersonating' ? 'impersonating' : 'idle');
  const record = (r: Request) => sent.push({ method: r.method(), path: new URL(r.url()).pathname, body: body(r) });
  const list = instancesFor(scenario);
  let deleted = false;
  let reads = 0;
  const get = (p: string, answer: () => unknown) =>
    page.route(on(p), (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: answer(), headers: NO_STORE }) : route.fallback()
    );

  await get('/api/instances', () => {
    reads++;
    return deleted ? list.filter((i) => i.id !== FAMILY) : list;
  });
  await get('/api/templates', () => e2ePageCatalog);
  await get('/api/doctor', () => pageDoctor);
  await get(`/api/instances/${FAMILY}/backups`, () => familyBackups);
  if (scenario === 'impersonating') {
    // A restart running (the op banner's Show progress).
    const restart = restartRunning(new Date());
    await get(`/api/templates/lastop/${FAMILY}`, () => restart);
    await get(`/api/instances/${FAMILY}/op`, () => restart);
  } else {
    await get(`/api/instances/${FAMILY}/op`, () => moveRecord);
  }
  if (scenario === 'failed') await get(`/api/templates/lastop/${FAMILY}`, () => familyRestartFailed);
  // The page's directory (routeApps answers the Apps list's), or, impersonating, one without nextcloud-family's admins group
  // (Create missing groups shows).
  await get('/api/directory', () => (scenario === 'impersonating' ? appsDirectory : pageDirectory));

  await page.route(on(`/api/instances/${FAMILY}/move`), (route) => {
    const r = route.request();
    if (r.method() !== 'POST') return route.fallback();
    record(r);
    return route.fulfill({
      status: 202,
      json: { op_id: MOVE_OP_ID, op: 'move', instance: FAMILY, poll: `/api/instances/${FAMILY}/op?op_id=${MOVE_OP_ID}` },
      headers: NO_STORE,
    });
  });
  await page.route(on(`/api/instances/${FAMILY}/hosts`), (route) => {
    const r = route.request();
    if (r.method() !== 'PUT') return route.fallback();
    record(r);
    if (scenario === 'refused') return route.fulfill({ status: 409, json: { error: HOSTS_REFUSAL }, headers: NO_STORE });
    return route.fulfill({ json: list.find((i) => i.id === FAMILY), headers: NO_STORE });
  });

  return {
    get sent() {
      return [...apps.sent, ...sent];
    },
    longLogs: async () => {
      await get(`/api/templates/logs/${FAMILY}`, () => e2eLogsLong);
    },
    instanceReads: () => reads,
    deleteElsewhere() {
      deleted = true;
    },
  };
}
