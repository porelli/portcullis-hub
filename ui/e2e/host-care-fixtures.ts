/**
 * The Doctor page's Host care section (host care plan 03 Task 6;
 * host-care.spec.ts): one server's GET /api/servers/{id}/hostcare per
 * scenario (contract §21.6, §21.16), its settings PUT and its reboot POST.
 * Built on routeServers (hub-settings-servers-fixtures.ts: the Docker list,
 * the session's fresh sign-in parameters and the fake authorize popup).
 *
 * The recorded file _api_servers_primary_hostcare.json (served by the
 * fixture Hub to the suites that don't route host care, e.g. doctor.spec;
 * TestUIFixtureHostCare checks its keys and its status with hostcare's own
 * reader) is ON_OK; the spec checks they are equal.
 *
 * The list (GET /api/servers) is the primary alone, plus the scenario's
 * worker in the worker_ scenarios; any other id would answer 404.
 *
 * Every time is fixed: read_at is the Hub's clock (READ_AT), the server's
 * zone Europe/Rome.
 *
 * Scenarios:
 * - off: host care is off on the primary;
 * - on_ok: on, nothing to do (the recorded answer);
 * - on_pending: a newer kernel, a reboot pending; host care rebooted 3 h
 *   ago (the 24 h limit holds a request until LAST_AT + 24 h);
 * - scheduled: a reboot scheduled for the next window, announced;
 * - postponed: the scheduled reboot postponed (the core backup failed);
 * - hold: a boot-loop hold;
 * - stale: the status is 5 h old by the Hub's clock;
 * - unreadable: the status can't be read;
 * - unreadable_pending: the same, with the Hub's settings (seq 8) and a
 *   reboot request the host hasn't taken;
 * - many_groups: 50 kernel groups (the contract's cap) with long subjects
 *   and samples, 3 dropped,
 *   and warnings in the checks;
 * - pending_settings: the Hub wrote seq 8, the host still runs seq 7;
 * - worker_on: the NAS worker, on, its reboot postponed (ops_file_stale);
 * - worker_older_agent: the NAS worker's agent has no host care routes;
 * - worker_offline_stale: the offline worker (Attic Pi), its last good
 *   status 5 h old;
 * - worker_offline_unreadable: the offline worker, no last status.
 *
 * The PUT answers 409 (the Hub's off text) in `off`, 400 bad_grace for a
 * grace of 77 days (REFUSED_GRACE), else 200 {seq: 8}; the POST answers
 * 202 {request_id}. routes.puts / routes.posts record the bodies.
 */
import type { Page, Route } from '@playwright/test';
import type { components } from '@portcullis/api';
import { NO_STORE, answer, on, requestBody } from './hub-settings-fixtures';
import { ATTIC_PI, NAS, PRIMARY, routeServers, type ServersRoutes } from './hub-settings-servers-fixtures';

export type HostCareView = components['schemas']['HostCareView'];
export type HostCareStatus = components['schemas']['HostCareStatus'];

export type HostCareScenario =
  | 'off'
  | 'on_ok'
  | 'on_pending'
  | 'scheduled'
  | 'postponed'
  | 'hold'
  | 'stale'
  | 'unreadable'
  | 'unreadable_pending'
  | 'many_groups'
  | 'pending_settings'
  | WorkerScenario;

/** The scenarios that list a worker too (the primary is then on_ok). */
export type WorkerScenario = 'worker_on' | 'worker_older_agent' | 'worker_offline_stale' | 'worker_offline_unreadable';

/** The Hub's clock at its answer. */
export const READ_AT = '2026-12-22T11:05:00Z';
export const WRITTEN_AT = '2026-12-22T11:04:00Z';
/** on_pending: host care's own reboot, 3 h before READ_AT. */
export const LAST_AT = '2026-12-22T08:05:00Z';
/** The next window: Sunday 27 Dec, 03:00–05:00 in Rome. */
export const WINDOW_START = '2026-12-27T02:00:00Z';
export const WINDOW_END = '2026-12-27T04:00:00Z';
export const REQUEST_ID = '3f9a0c1d2e4b5a69';
/** A grace the form allows that the fixture refuses (400 bad_grace). */
export const REFUSED_GRACE = 77;
export const OFF_409 = 'host care is off on primary: enable it on the host with ./portcullis host enable';
export const HOLD_WHY = 'unhealthy after the host-care reboot: ./portcullis status --json exited 1';
export const POSTPONED_TEXT = 'the core backup failed: no space left on /srv/backups';

type Check = HostCareStatus['checks'][number];
const ok = (id: Check['id'], text: string, value: number | null = 0): Check => ({ id, severity: 'ok', text, value });

const CHECKS: Check[] = [
  ok('run', 'the run finished'),
  ok('disk_root', '42 % free', 0.42),
  ok('disk_data', '61 % free on /var/lib/docker', 0.61),
  ok('boot_space', '61 % free (590 MiB)', 0.61),
  ok('time_sync', 'synchronised (NTP)', 0.003),
  ok('failed_units', 'no failed units'),
  ok('os_eol', 'Debian 13 is supported until 2030-06-30', 1286),
  ok('reboot_pending', 'no reboot needed'),
  ok('updates_tool', 'unattended-upgrades ran 2026-12-22 07:25 without failing'),
];

const withCheck = (checks: Check[], c: Check) => checks.map((x) => (x.id === c.id ? c : x));

function onStatus(): HostCareStatus {
  return {
    v: 1,
    server: 'primary',
    carrier: 'primary',
    written_at: WRITTEN_AT,
    version: '0.1.0',
    tz: 'Europe/Rome',
    boot_id: '6c1f0e9a2b3d4c5e8f7a6b5c4d3e2f10',
    uptime_seconds: 1929192,
    os: {
      id: 'debian',
      version_id: '13',
      pretty_name: 'Debian GNU/Linux 13 (trixie)',
      family: 'debian',
      eol_date: '2030-06-30',
      eol_state: 'supported',
      next_step: null,
    },
    settings: {
      source: 'hub',
      seq: 7,
      effective: { mode: 'C', window: { days: ['sun'], start: '03:00', minutes: 120 }, grace_days: 14, updates: 'security' },
      refused: null,
    },
    updates: {
      tool: 'unattended-upgrades',
      security_pending: 0,
      other_pending: 3,
      held: [],
      checked_at: '2026-12-22T11:03:00Z',
      auto_last_run_at: '2026-12-22T06:25:41Z',
      auto_last_result: 'ok',
    },
    reboot: {
      required: false,
      since: null,
      reasons: [],
      running_kernel: '6.12.74-amd64',
      newest_kernel: '6.12.74-amd64',
      services: [],
      window_next: { start: WINDOW_START, end: WINDOW_END },
      scheduled: null,
      postponed: null,
      hold: null,
      last: null,
      request: null,
    },
    checks: CHECKS,
    kernel: { groups: [], dropped: 0, since: '2026-11-22T11:04:00Z' },
    fixes: [],
    maintenance: null,
  };
}

function viewOf(status: HostCareStatus | null, over: Partial<HostCareView> = {}): HostCareView {
  return {
    server: 'primary',
    state: 'on',
    status,
    read_at: READ_AT,
    pending_settings: null,
    pending_request: null,
    last_off: null,
    zone: null,
    windows: [],
    fresh_auth: null,
    ...over,
  };
}

/** The recorded answer: on, nothing to do. */
export const ON_OK: HostCareView = viewOf(onStatus());

const pendingReboot = (s: HostCareStatus): HostCareStatus => ({
  ...s,
  reboot: {
    ...s.reboot,
    required: true,
    since: '2026-12-20T05:00:00Z',
    reasons: ['kernel', 'reboot_required_file'],
    newest_kernel: '6.12.80-amd64',
  },
  checks: withCheck(s.checks, {
    id: 'reboot_pending',
    severity: 'note',
    text: 'a reboot is pending since 2026-12-20',
    value: 1,
  }),
});

const GROUP_CATS = ['io_error', 'fs_readonly', 'oom_kill', 'machine_check', 'segfault'] as const;
const SEV = { io_error: 'warning', fs_readonly: 'critical', oom_kill: 'warning', machine_check: 'critical', segfault: 'note' } as const;

function manyGroups(): HostCareStatus['kernel']['groups'] {
  return Array.from({ length: 50 }, (_, i) => {
    const category = GROUP_CATS[i % GROUP_CATS.length]!;
    const hex = (n: number) => n.toString(16).padStart(16, '0');
    return {
      id: hex(0x9e1f0000 + i),
      category,
      subject: i === 0 ? 'nvme0n1-'.repeat(8) : `disk${i}`,
      container_id: i % 3 === 0 ? 'ab'.repeat(32) : null,
      severity: SEV[category],
      count: 50 - i,
      first_at: '2026-12-18T22:41:07Z',
      last_at: `2026-12-22T${String(10 - (i % 10)).padStart(2, '0')}:12:55Z`,
      sample:
        i === 0
          ? 'blk_update_request: I/O error, dev nvme0n1, sector … op 0x0:(READ) flags 0x0 phys_seg 1 prio class 0 ' + 'x'.repeat(60)
          : `kernel: ${category} on disk${i}, sector …`,
    };
  });
}

/** The Hub's settings the host hasn't applied yet (seq 8; it runs seq 7). */
const PENDING_SETTINGS: NonNullable<HostCareView['pending_settings']> = {
  v: 1,
  seq: 8,
  mode: 'A',
  window: { days: ['mon', 'thu'], start: '22:30', minutes: 180 },
  grace_days: 7,
  updates: 'all',
  written_at: '2026-12-22T11:00:00Z',
  actor: 'root',
};

const workerStatus = (id: string): HostCareStatus => ({ ...onStatus(), server: id, carrier: 'worker' });

/** The primary's answer per scenario. */
export const VIEWS: Record<Exclude<HostCareScenario, WorkerScenario>, HostCareView> = {
  off: viewOf(null, { state: 'off' }),
  on_ok: ON_OK,
  on_pending: (() => {
    const s = pendingReboot(onStatus());
    s.reboot.last = { at: LAST_AT, by: 'hostcare', result: 'healthy', detail: '' };
    return viewOf(s);
  })(),
  scheduled: (() => {
    const s = pendingReboot(onStatus());
    s.reboot.scheduled = { at: WINDOW_START, kind: 'auto', announced_at: '2026-12-21T11:05:00Z', sign_in_down: true };
    return viewOf(s);
  })(),
  postponed: (() => {
    const s = pendingReboot(onStatus());
    s.reboot.postponed = { at: '2026-12-20T02:00:04Z', until: WINDOW_START, reason: 'backup_failed', text: POSTPONED_TEXT };
    return viewOf(s);
  })(),
  hold: (() => {
    const s = pendingReboot(onStatus());
    s.reboot.hold = { since: '2026-12-20T02:21:40Z', why: HOLD_WHY };
    s.reboot.last = { at: '2026-12-20T02:06:12Z', by: 'hostcare', result: 'unhealthy', detail: 'status exited 1' };
    return viewOf(s);
  })(),
  stale: viewOf({ ...pendingReboot(onStatus()), written_at: '2026-12-22T06:05:00Z' }, { state: 'stale' }),
  unreadable: viewOf(null, { state: 'unreadable' }),
  many_groups: (() => {
    const s = onStatus();
    s.kernel = { groups: manyGroups(), dropped: 3, since: '2026-11-22T11:04:00Z' };
    s.checks = withCheck(
      withCheck(s.checks, { id: 'disk_data', severity: 'critical', text: '2 % free on /var/lib/docker', value: 0.02 }),
      { id: 'failed_units', severity: 'warning', text: '1 failed unit: smartd.service', value: 1 }
    );
    return viewOf(s);
  })(),
  pending_settings: viewOf(onStatus(), { pending_settings: PENDING_SETTINGS }),
  unreadable_pending: viewOf(null, {
    state: 'unreadable',
    pending_settings: PENDING_SETTINGS,
    pending_request: { v: 1, id: REQUEST_ID, kind: 'reboot_window', at: '2026-12-22T11:01:00Z', actor: 'root' },
  }),
};

/** The worker each worker_ scenario lists, and its answer. */
export const WORKERS: Record<WorkerScenario, { server: typeof NAS; view: HostCareView }> = {
  worker_on: {
    server: NAS,
    view: (() => {
      const s = pendingReboot(workerStatus(NAS.id));
      s.reboot.postponed = {
        at: '2026-12-20T02:00:04Z',
        until: WINDOW_START,
        reason: 'ops_file_stale',
        text: 'the running operations are not known',
      };
      return viewOf(s, { server: NAS.id });
    })(),
  },
  worker_older_agent: { server: NAS, view: viewOf(null, { server: NAS.id, state: 'older_agent' }) },
  worker_offline_stale: {
    server: ATTIC_PI,
    view: viewOf({ ...workerStatus(ATTIC_PI.id), written_at: '2026-12-22T06:05:00Z' }, { server: ATTIC_PI.id, state: 'stale' }),
  },
  worker_offline_unreadable: { server: ATTIC_PI, view: viewOf(null, { server: ATTIC_PI.id, state: 'unreadable' }) },
};

const isWorkerScenario = (s: HostCareScenario): s is WorkerScenario => s in WORKERS;

export type HostCareRoutes = ServersRoutes & {
  /** The settings PUT bodies, in order. */
  puts: unknown[];
  /** The reboot POST bodies, in order. */
  posts: unknown[];
};

const idOf = (route: Route) => decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3] || '');

/** routeServers (docker, or impersonating) and one host care scenario. */
export async function routeHostCare(
  page: Page,
  scenario: HostCareScenario,
  opts: { impersonating?: boolean } = {}
): Promise<HostCareRoutes> {
  const base = await routeServers(page, opts.impersonating ? 'impersonating' : 'docker');
  const puts: unknown[] = [];
  const posts: unknown[] = [];

  const worker = isWorkerScenario(scenario) ? WORKERS[scenario] : null;
  const primary = isWorkerScenario(scenario) ? ON_OK : VIEWS[scenario];
  await page.route(on('/api/servers'), (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const servers = worker ? [PRIMARY, worker.server] : [PRIMARY];
    return answer(route, { servers, fresh_auth: null, add_kind: 'worker' });
  });

  await page.route(on(/^\/api\/servers\/[^/]+\/hostcare$/), (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const id = idOf(route);
    if (worker && id === worker.server.id) return answer(route, worker.view);
    if (id !== 'primary') return answer(route, { error: 'unknown server' }, 404);
    return answer(route, primary);
  });

  await page.route(on(/^\/api\/servers\/[^/]+\/hostcare\/settings$/), (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const b = requestBody(route.request()) as { grace_days?: number } | null;
    puts.push(b);
    if (scenario === 'off') return text(route, 409, OFF_409);
    if (b?.grace_days === REFUSED_GRACE)
      return text(route, 400, 'invalid host care settings: hostcare: invalid document: bad_grace');
    return answer(route, { seq: 8 });
  });

  await page.route(on(/^\/api\/servers\/[^/]+\/hostcare\/reboot$/), (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    posts.push(requestBody(route.request()));
    return answer(route, { request_id: REQUEST_ID }, 202);
  });

  return { ...base, puts, posts };
}

/**
 * Kubernetes (plan 05): the cluster's nodes (KUBE_PAGE: n1, n2, n3; the
 * enrolling n4 gets no card, so it is never read) each read through nodeadm. Every
 * node's report is the on status as its own (carrier kubernetes,
 * maintenance none), zone Europe/Rome pinned.
 *
 * - kube_nodes: every node on;
 * - kube_node_off: n2 off after a local off (no last_off);
 * - kube_node_turned_off_by: n2 turned off from the Hub by alice;
 * - kube_maintenance_wanted: n1 waits for nodeadm's maintenance window;
 * - kube_windows: n1's own window log (one closed, one open); n2's entry
 *   is n2's only.
 *
 * PUT …/hostcare/node answers 204 (offs records the node and body).
 */
export type KubeHostCareScenario =
  | 'kube_nodes'
  | 'kube_node_off'
  | 'kube_node_turned_off_by'
  | 'kube_maintenance_wanted'
  | 'kube_windows';

export const KUBE_ZONE = 'Europe/Rome';
export const OFF_ACTOR = 'alice';
export const OFF_AT = '2026-12-21T09:30:00Z';

function kubeStatus(node: string, maintenance: HostCareStatus['maintenance'] = { state: 'none', until: null, why: null }): HostCareStatus {
  return { ...onStatus(), server: node, carrier: 'kubernetes', maintenance };
}

const kubeOn = (node: string, over: Partial<HostCareView> = {}): HostCareView =>
  viewOf(kubeStatus(node), { server: node, zone: KUBE_ZONE, ...over });
const kubeOff = (node: string, over: Partial<HostCareView> = {}): HostCareView =>
  viewOf(null, { server: node, state: 'off', ...over });

const KUBE_NODES = ['n1', 'n2', 'n3'] as const;
const allOn = (): Record<string, HostCareView> => Object.fromEntries(KUBE_NODES.map((n) => [n, kubeOn(n)]));

export const KUBE_VIEWS: Record<KubeHostCareScenario, Record<string, HostCareView>> = {
  kube_nodes: allOn(),
  kube_node_off: { ...allOn(), n2: kubeOff('n2') },
  kube_node_turned_off_by: { ...allOn(), n2: kubeOff('n2', { last_off: { actor: OFF_ACTOR, at: OFF_AT } }) },
  kube_maintenance_wanted: { ...allOn(), n1: viewOf(kubeStatus('n1', { state: 'wanted', until: null, why: null }), { server: 'n1', zone: KUBE_ZONE }) },
  kube_windows: {
    ...allOn(),
    n1: kubeOn('n1', {
      windows: [
        { on_at: '2026-12-20T02:00:00Z', off_at: '2026-12-20T02:25:00Z', why: 'window' },
        { on_at: '2026-12-22T10:50:00Z', off_at: null, why: 'request' },
      ],
    }),
    n2: kubeOn('n2', { windows: [{ on_at: '2026-12-13T02:00:00Z', off_at: '2026-12-13T02:30:00Z', why: 'window' }] }),
  },
};

export type KubeHostCareRoutes = ServersRoutes & {
  /** The node switch's requests: the node id and the body, in order. */
  offs: { id: string; body: unknown }[];
  puts: unknown[];
};

/** routeServers (kubernetes) and one Kubernetes host care scenario. */
export async function routeKubeHostCare(page: Page, scenario: KubeHostCareScenario): Promise<KubeHostCareRoutes> {
  const base = await routeServers(page, 'kubernetes');
  const offs: { id: string; body: unknown }[] = [];
  const puts: unknown[] = [];
  const views = { ...KUBE_VIEWS[scenario] };
  await page.route(on(/^\/api\/servers\/[^/]+\/hostcare$/), (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const v = views[idOf(route)];
    if (!v) return answer(route, { error: 'unknown server' }, 404);
    return answer(route, v);
  });
  await page.route(on(/^\/api\/servers\/[^/]+\/hostcare\/node$/), (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const id = idOf(route);
    offs.push({ id, body: requestBody(route.request()) });
    // nodeadm's off order: the node reads off, turned off by the admin.
    views[id] = kubeOff(id, { last_off: { actor: 'root', at: READ_AT } });
    return route.fulfill({ status: 204, headers: NO_STORE });
  });
  await page.route(on(/^\/api\/servers\/[^/]+\/hostcare\/settings$/), (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    puts.push(requestBody(route.request()));
    return answer(route, { seq: 8 });
  });
  return { ...base, offs, puts };
}

const text = (route: Route, status: number, body: string) =>
  route.fulfill({
    status,
    contentType: 'text/plain; charset=utf-8',
    body: body + '\n',
    headers: { ...NO_STORE, 'X-Content-Type-Options': 'nosniff' },
  });
