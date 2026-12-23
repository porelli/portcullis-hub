/**
 * The data tabs suite's scenarios (data-tabs.spec.ts, Plan 3e): the
 * instance page's Database, Backups, Usage, File sharing and Availability
 * tabs, after the approved instance-tabs.html mockup (its Database,
 * Backups, Usage, File sharing and Availability frames) and the tabs' unit
 * fixtures (components/database/test-fixtures.ts, test/fixtures/usage.ts,
 * the File sharing and Availability tests' frames). On top of
 * routeInstance's answers (the page, the shell's polls, every other write
 * recorded and answered {} and never sent on), each tab's GETs and writes
 * are routed here, in the real handlers' shapes:
 *
 * - GET /api/instances: nextcloud-family declares db (PostgreSQL 16 → 17,
 *   upgradable) and redis; held: db's rollback failed instead;
 * - GET …/db-upgrade: the preview, its fresh-auth client on AUTHORIZE_URL
 *   (Plan 2's fresh-auth e2e helper answers the popup); POST: 202 and a
 *   running db_upgrade record (the progress sheet);
 * - POST …/db-hold/release: {databases, released};
 * - GET …/backups: the mockup's three archives plus LONG_ARCHIVE (60
 *   characters); POST /api/instances/restore: 409 {error, field: "id", code: "taken"}
 *   for TAKEN_ID; DELETE /api/backups/<id>/<name>: 204, the archive gone;
 * - GET /api/usage/instances/nextcloud-family: the Usage frame, with the
 *   db volume measured 50 h ago (dimmed: the Disk card too), a volume not
 *   measured (permission denied) and the shared folder and image;
 * - samba's template has the SMB_PASSWORD person_secret option (the File
 *   sharing tab); GET …/credentials: the frame's array; DELETE …/<user>:
 *   204, then the person is revoked; GET /api/doctor: the LAN-only
 *   finding for samba (Rebind…);
 * - kube, kube-n1-down: the runtime is Kubernetes; GET …/availability:
 *   the frame (High on pc-node1 + pi-small, three nodes); a PUT raising to
 *   Critical answers 409 {error, n_minus_1} unless it carries
 *   confirm_n_minus_1; kube-n1-down: the check can't judge the cluster
 *   (every node's result is unknown: no "fits");
 * - impersonating: the real session answer, signed in as someone else;
 *   every tab above at once (Kubernetes, db upgradable and redis held).
 */
import type { Page, Request, Route } from '@playwright/test';
import type {
  AsyncOp,
  AvailabilityBody,
  AvailabilityView,
  BackupView,
  CatalogEntry,
  CredentialsView,
  DatabaseView,
  DBHoldReleased,
  DoctorFinding,
  InstanceUsage,
  InstanceView,
  OpRecord,
} from '@portcullis/api';
import { DB_PENDING, REDIS, preview } from '../apps/hub/components/database/test-fixtures';
import { mktRuntime } from '../apps/hub/test/fixtures/marketplace';
import { FAMILY, pageCatalogList, pageDoctor, pageInstances } from '../apps/hub/test/fixtures/instance';
import { ctr, familyUsage, item } from '../apps/hub/test/fixtures/usage';
import type { Sent } from './apps-fixtures';
import { HUB_URL } from './fixtures-hub';
import { routeInstance } from './instance-fixtures';
import { AUTHORIZE_URL, FRESH_CLIENT, routeFreshAuth } from './updates-fixtures';

export type Scenario =
  | 'database'
  | 'held'
  | 'backups'
  | 'usage'
  | 'filesharing'
  | 'kube'
  | 'kube-n1-down'
  | 'impersonating';

export { FAMILY };
export const SAMBA = 'samba';
export const DB_OP_ID = 'op-family-dbup';
export const DB_PLAN = 'plan-7a1c';
export const DB_PHRASE = 'upgrade nextcloud-family';

export const NEWEST = `${FAMILY}/2026-12-22T0300.tar.zst`;
export const BEFORE_UPDATE = `${FAMILY}/2026-12-21T1802.tar.zst`;
export const OLDER = `${FAMILY}/2026-12-21T0300.tar.zst`;
/** A 60-character archive name (the delete panel at 390 px). */
export const LONG_ARCHIVE = `${FAMILY}/2026-12-20T0300-before-v31.0-update.tar.zst`;
/** An id another instance already has (restore as new refused at #inst-restore-id). */
export const TAKEN_ID = 'nextcloud-taken';
/** restoreInstanceAs's words (internal/hub/restore.go), answered as {error, field: "id", code: "taken"}. */
export const TAKEN_REFUSAL = `instance ${TAKEN_ID} already exists`;

export const LAN_FP = 'fp-lan-samba';
export const LAN_TITLE = 'SMB listens on every interface.';

export const RAISE_REFUSAL = 'raising nextcloud-family to Critical would leave no room if pc-node2 fails.';

const NO_STORE = { 'Cache-Control': 'no-store' };
const GiB = 1024 ** 3;
const isLoopback = (url: URL) => url.hostname === '127.0.0.1';
const on =
  (p: string | RegExp) =>
  (url: URL): boolean =>
    isLoopback(url) && (typeof p === 'string' ? url.pathname === p : p.test(url.pathname));

function body(r: Request): unknown {
  const raw = r.postData();
  return raw ? JSON.parse(raw) : null;
}

// --- Database ---

/** db's rollback failed: the instance is held (the hold card). */
export const DB_FAILED: DatabaseView = {
  ...DB_PENDING,
  status: 'failed',
  upgradable: false,
  reason: 'restore the backup it names',
};
const REDIS_FAILED: DatabaseView = { ...REDIS, status: 'failed', reason: 'restore the backup it names' };

function databasesFor(scenario: Scenario): DatabaseView[] {
  if (scenario === 'held') return [DB_FAILED, REDIS];
  if (scenario === 'impersonating') return [DB_PENDING, REDIS_FAILED];
  return [DB_PENDING, REDIS];
}

/** GET …/db-upgrade: the Database frame's plan, its fresh-auth client answered by routeFreshAuth. */
export const dbPreview = preview({
  plan_hash: DB_PLAN,
  typed: DB_PHRASE,
  fresh_auth: { authorize_url: AUTHORIZE_URL, client_id: FRESH_CLIENT, redirect_uri: HUB_URL },
});

function dbRecord(now: Date): OpRecord {
  const started = new Date(now.getTime() - 2_000).toISOString();
  return {
    op: 'db_upgrade',
    op_id: DB_OP_ID,
    at: started,
    ok: false,
    running: true,
    stoppable: true,
    steps: [
      { key: 'backup', label: 'Stop the app and back it up', state: 'running', started_at: started },
      { key: 'verify', label: 'Verify the backup', state: 'waiting' },
    ],
  };
}

// --- Backups ---

const localAt = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString();

function backup(archive: string, o: Partial<BackupView> = {}): BackupView {
  return {
    archive,
    instance: FAMILY,
    template: 'nextcloud',
    created_at: localAt(22, 3, 0),
    reason: 'scheduled',
    size: 2_400_000_000,
    instance_exists: true,
    in_core: 'offsite',
    ...o,
  };
}

/** The Backups frame's three archives (newest first), then the long-named one. */
export const e2eBackups: BackupView[] = [
  backup(NEWEST),
  backup(BEFORE_UPDATE, { created_at: localAt(21, 18, 2), reason: 'before update' }),
  backup(OLDER, { created_at: localAt(21, 3, 0), size: 2_300_000_000 }),
  backup(LONG_ARCHIVE, { created_at: localAt(20, 3, 0), reason: 'before update', size: 2_200_000_000 }),
];

// --- Usage ---

const hoursAgo = (n: number) => new Date(Date.now() - n * 3600_000).toISOString();

/** The Usage frame now: db measured 50 h ago, one volume not measured. */
export function e2eUsage(): InstanceUsage {
  const fresh = hoursAgo(3);
  return {
    ...familyUsage,
    containers: [ctr('app', 0.164, 820 * 1024 ** 2), ctr('db', 0.072, 610 * 1024 ** 2)],
    storage: {
      ...familyUsage.storage!,
      items: [
        item('volume', 'pc-nextcloud-family_data', 201 * GiB, { measured_at: fresh }),
        item('volume', 'pc-nextcloud-family_db', 11.8 * GiB, { measured_at: hoursAgo(50) }),
        item('volume', 'pc-nextcloud-family_redis', null, { error: 'permission denied', measured_at: null }),
        item('folder', '/srv/photos', 1.2 * 1024 * GiB, {
          partial: true,
          partial_reason: 'time',
          in_total: false,
          measured_at: fresh,
        }),
        item('layer', 'app', 412 * 1024 ** 2, { measured_at: fresh }),
        item('image', 'nextcloud:30-apache', 1.3 * GiB, { in_total: false, measured_at: fresh }),
        item('hub_files', '/srv/portcullis/apps/nextcloud-family', null, { in_total: false, measured_at: null }),
      ],
    },
  };
}

// --- File sharing ---

/** GET /api/templates: the page's catalog (nextcloud's logo), samba with its SMB password option. */
const e2eCatalog: CatalogEntry[] = pageCatalogList.map((t) => {
  if (t.id === 'nextcloud') return { ...t, logo_url: '/api/catalog/nextcloud/logo.svg' };
  if (t.id !== SAMBA) return t;
  return {
    ...t,
    manifest: {
      ...t.manifest,
      settings: {
        options: [{ key: 'SMB_PASSWORD', label: 'SMB password', type: 'person_secret' }],
      },
    },
  } as CatalogEntry;
});

/** The File sharing frame's view (its rows; marco revoked once his password went). */
export function smbView(revoked: readonly string[] = []): CredentialsView {
  const active = (user: string, since: string, uid: number, home: string) =>
    revoked.includes(user)
      ? { user, status: 'revoked' as const, reason: 'admin', since: '2026-12-23T09:00:00', ids: { uid } }
      : { user, status: 'active' as const, since, ids: { uid }, values: { home } };
  return {
    instance: SAMBA,
    key: 'SMB_PASSWORD',
    label: 'SMB password',
    population: 7,
    active: 2 - revoked.length,
    rows: [
      active('lea', '2026-12-03T12:00:00', 1001, '120 GB'),
      active('marco', '2026-11-09T12:00:00', 1002, '80 GB'),
      { user: 'tom', status: 'revoked', reason: 'leave', since: '2026-12-01T12:00:00', ids: { uid: 1003 } },
      { user: 'anna', status: 'voided', since: '2026-12-20T12:00:00', ids: { uid: 1004 } },
    ],
    folders: [{ option: 'HOME', name: 'giulia', uid: 1005, former: true, bytes: 14.2 * GiB }],
    last_sync: { unit: 'samba-users', ok: true, message: '7 users', at: '2026-12-22T07:40:00' },
  } as CredentialsView;
}

const lanFinding: DoctorFinding = {
  fp: LAN_FP,
  kind: 'lan_only_exposed',
  severity: 'warning',
  title: LAN_TITLE,
  why: '',
  instances: [SAMBA],
  fix_class: 'one_click',
  fix_kind: 'rebind_port',
  token: 't-lan',
};

// --- Availability ---

/** The Availability frame: High, only on pc-node1 and pi-small, three nodes. */
export const availView: AvailabilityView = {
  priority: 'high',
  runs_on: { mode: 'only', nodes: ['pc-node1', 'pi-small'] },
  nodes: [
    { name: 'pc-node1', class: 'home', site: 'garage', small: false },
    { name: 'pc-node2', class: 'home', site: 'attic', small: false },
    { name: 'pi-small', class: 'home', site: 'garage', small: true },
  ],
  n_minus_1: [
    { node: 'pc-node1', level: 'green', unplaced: [], evicted: [] },
    { node: 'pc-node2', level: 'yellow', unplaced: ['immich'], evicted: ['jellyfin'] },
    { node: 'pi-small', level: 'green', unplaced: [], evicted: [] },
  ],
} as AvailabilityView;

/** kube-n1-down: the check can't judge (every level unknown). */
export const availUnknown: AvailabilityView = {
  ...availView,
  n_minus_1: availView.n_minus_1.map((r) => ({ ...r, level: 'unknown', unplaced: [], evicted: [] })),
} as AvailabilityView;

export const raiseRefusal = {
  error: RAISE_REFUSAL,
  n_minus_1: [
    { node: 'pc-node1', level: 'green', unplaced: [], evicted: [] },
    { node: 'pc-node2', level: 'red', unplaced: ['nextcloud-family', 'immich'], evicted: [] },
  ],
};

const raises = (p: string) => p === 'critical' || p === 'high';

// --- The routes ---

export interface DataTabsRoutes {
  /** Every write: routeInstance's, then the ones answered here (each in order). */
  readonly sent: Sent[];
  /** The fresh-auth authorize URLs the popup opened. */
  authorizes: URL[];
  /** How many times a GET path was answered here (the db upgrade's record: its path with ?op_id=DB_OP_ID). */
  reads(path: string): number;
}

/** Routes one scenario on the page. */
export async function routeDataTabs(page: Page, scenario: Scenario): Promise<DataTabsRoutes> {
  const imp = scenario === 'impersonating';
  const inst = await routeInstance(page, imp ? 'impersonating' : 'running');
  const authorizes: URL[] = [];
  await routeFreshAuth(page, authorizes);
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

  let databases = databasesFor(scenario);
  const list = (): InstanceView[] =>
    pageInstances.map((i) => {
      if (i.id !== FAMILY) return i;
      return { ...i, databases };
    });
  await get('/api/instances', list);
  await get('/api/templates', () => e2eCatalog);
  const kube = scenario === 'kube' || scenario === 'kube-n1-down' || imp;
  if (kube) await get('/api/runtime', () => ({ ...mktRuntime, runtime: 'kubernetes' }));

  // Database.
  await page.route(on(`/api/instances/${FAMILY}/db-upgrade`), (route) => {
    const r = route.request();
    if (r.method() === 'GET') return answer(route, dbPreview);
    if (r.method() !== 'POST') return route.fallback();
    record(r);
    const op: AsyncOp = { op_id: DB_OP_ID, op: 'db_upgrade', instance: FAMILY, poll: `/api/instances/${FAMILY}/op?op_id=${DB_OP_ID}` };
    return answer(route, op, 202);
  });
  await page.route(on(`/api/instances/${FAMILY}/op`), (route) => {
    const r = route.request();
    if (r.method() !== 'GET' || new URL(r.url()).searchParams.get('op_id') !== DB_OP_ID) return route.fallback();
    const key = `/api/instances/${FAMILY}/op?op_id=${DB_OP_ID}`;
    counts[key] = (counts[key] ?? 0) + 1;
    return answer(route, dbRecord(new Date()));
  });
  await page.route(on(`/api/instances/${FAMILY}/db-hold/release`), (route) => {
    const r = route.request();
    if (r.method() !== 'POST') return route.fallback();
    record(r);
    databases = databases.map((d) => (d.status === 'failed' ? { ...d, status: 'pending', upgradable: true, reason: '' } : d));
    const res: DBHoldReleased = { databases, released: true };
    return answer(route, res);
  });

  // Backups.
  let backups = e2eBackups;
  await get(`/api/instances/${FAMILY}/backups`, () => backups);
  await page.route(on('/api/instances/restore'), (route) => {
    const r = route.request();
    if (r.method() !== 'POST') return route.fallback();
    record(r);
    const b = body(r) as { id?: string };
    if (b.id === TAKEN_ID) return answer(route, { error: TAKEN_REFUSAL, field: 'id', code: 'taken' }, 409);
    return answer(route, { op_id: 'op-restore-new', op: 'restore', instance: b.id, poll: '' }, 202);
  });
  await page.route(on(/^\/api\/backups\/[^/]+\/[^/]+$/), (route) => {
    const r = route.request();
    if (r.method() !== 'DELETE') return route.fallback();
    record(r);
    const [, , , id, name] = new URL(r.url()).pathname.split('/');
    const archive = decodeURIComponent(id!) + '/' + decodeURIComponent(name!);
    backups = backups.filter((x) => x.archive !== archive);
    return route.fulfill({ status: 204, headers: NO_STORE });
  });

  // Usage.
  await get(`/api/usage/instances/${FAMILY}`, e2eUsage);

  // File sharing.
  const revoked: string[] = [];
  await get(`/api/instances/${SAMBA}/credentials`, () => [smbView(revoked)]);
  await page.route(on(new RegExp(`^/api/instances/${SAMBA}/credentials/SMB_PASSWORD/[^/]+$`)), (route) => {
    const r = route.request();
    if (r.method() !== 'DELETE') return route.fallback();
    record(r);
    revoked.push(decodeURIComponent(new URL(r.url()).pathname.split('/').pop()!));
    return route.fulfill({ status: 204, headers: NO_STORE });
  });
  await get('/api/doctor', () => ({ ...pageDoctor, findings: [...pageDoctor.findings, lanFinding] }));

  // Availability.
  let avail = scenario === 'kube-n1-down' ? availUnknown : availView;
  await page.route(on(`/api/instances/${FAMILY}/availability`), (route) => {
    const r = route.request();
    if (r.method() === 'GET') return answer(route, avail);
    if (r.method() !== 'PUT') return route.fallback();
    record(r);
    const b = body(r) as AvailabilityBody;
    if (raises(b.priority) && b.priority !== avail.priority && !b.confirm_n_minus_1) {
      return answer(route, raiseRefusal, 409);
    }
    avail = { ...avail, priority: b.priority, runs_on: b.runs_on } as AvailabilityView;
    return answer(route, avail);
  });

  return {
    get sent() {
      return [...inst.sent, ...sent];
    },
    authorizes,
    reads: (p) => counts[p] ?? 0,
  };
}
