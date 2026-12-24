/**
 * The Backups suite's scenarios (backups.spec.ts, Plan 4). The fixture Hub
 * answers the static GETs (internal/httpapi/testdata/uismoke/next/hub/:
 * _api_backups.json — the mockup's 14 archives of 6 instances, gitea's
 * deleted —, _api_backups_core.json, _api_backups_schedules.json,
 * _api_nav-counts.json, _api_doctor.json's backup_stale and
 * server_no_recent_backup findings; the session's time zone is
 * Europe/Rome), after the approved backups.html mockup. What changes during
 * a test, or answers a write, is routed here, in the real handlers' shapes:
 *
 * - GET /api/instances: the archives' five live instances (gitea is gone);
 * - GET /api/backups: the static list, with the new archive first once the
 *   backup ended, without the archives deleted here (prepend: extra
 *   archives first, e.g. LONG_ENTRY);
 * - GET /api/instances/ops: nothing running (backing-up: immich backing up);
 * - POST /api/instances/nextcloud-family/backups: 202 and a running backup
 *   record with two volume lines; POST …/op/stop 202; finish() ends the op
 *   with NEW_ARCHIVE written;
 * - DELETE /api/backups/<id>/<name>: 204, the archive gone;
 * - core-states: the core records can't be read (data-bk-core-error);
 * - schedules-502: GET /api/backups/schedules answers 502;
 * - empty: no archive at all;
 * - impersonating: the real session answer, signed in as someone else.
 *
 * Nothing leaves the machine: every non-loopback request is aborted. Every
 * write to /api/ is recorded (sent), answered or not.
 */
import type { Page, Request, Route } from '@playwright/test';
import type { AsyncOp, BackupEntry, InstanceView, OpRecord, OpSummary } from '@portcullis/api';
import { fixtureInstance } from '../apps/hub/test/fixtures/apps';
import { FAMILY } from '../apps/hub/test/fixtures/instance';
import type { Sent } from './apps-fixtures';

export type Scenario = 'idle' | 'backing-up' | 'core-states' | 'schedules-502' | 'empty' | 'impersonating';

export { FAMILY };
export const OP_ID = 'op-family-backup';
export const IMMICH_OP_ID = 'op-immich-backup';
/** The archive the Back up flow writes (newest: the list's first row once it ended). */
export const NEW_ARCHIVE = `${FAMILY}/2026-12-23T1015.tar.zst`;
/** gitea was deleted: its archive's delete panel says it may be the only copy. */
export const GITEA_ARCHIVE = 'gitea/2026-12-18T0951.tar.zst';
/** The newest archive (Restore here's row). */
export const NEWEST = `${FAMILY}/2026-12-22T0312.tar.zst`;
export const VOLUMES = [`pc-${FAMILY}_data`, `pc-${FAMILY}_db`];
export const CORE_ERROR = 'open /var/lib/node_exporter/textfile/backup.prom: permission denied';
export const SCHEDULES_ERROR = "the servers' backup schedules can't be read";

/** A 63-character instance id (the longest the old #backups?instance= accepts). */
export const LONG_ID = 'nextcloud-family-archive-with-the-longest-possible-instance-idx';
if (LONG_ID.length !== 63) throw new Error(`LONG_ID is ${LONG_ID.length} characters, want 63`);
export const LONG_ENTRY: BackupEntry = {
  archive: `${LONG_ID}/2026-12-23T0300.tar.zst`,
  instance: LONG_ID,
  template: 'nextcloud',
  created_at: '2026-12-23T02:00:00Z',
  reason: 'scheduled',
  size: 2.4 * 1024 ** 3,
  instance_exists: true,
  in_core: 'not_yet',
};

const GiB = 1024 ** 3;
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

/** The archives' live instances, as GET /api/instances answers them. */
export const LIVE = ['immich', 'jellyfin', FAMILY, 'paperless', 'vaultwarden'];
const instances: InstanceView[] = LIVE.map(fixtureInstance);

const at = (s: number) => new Date(Date.now() - s * 1000).toISOString();

/** nextcloud-family's backup: copying its two volumes; ended once finish() was called. */
function familyRecord(ended: boolean, stopping: boolean): OpRecord {
  const started = at(20);
  if (ended) {
    return {
      op: 'backup',
      op_id: OP_ID,
      at: started,
      ok: true,
      running: false,
      stoppable: false,
      actor: 'admin@example.org',
      result: { archive: NEW_ARCHIVE },
      steps: [
        { key: 'backup', label: 'Stopping the app and backing it up', state: 'done', started_at: started, ended_at: at(1) },
        { key: 'start', label: 'Starting the app again', state: 'done', started_at: at(1), ended_at: at(0) },
      ],
    };
  }
  return {
    op: 'backup',
    op_id: OP_ID,
    at: started,
    ok: false,
    running: true,
    stoppable: !stopping,
    stopping,
    actor: 'admin@example.org',
    steps: [
      {
        key: 'backup',
        label: 'Stopping the app and backing it up',
        state: 'running',
        started_at: started,
        volumes: [
          { volume: VOLUMES[0]!, done_bytes: 1.1 * GiB, total_bytes: 2.0 * GiB },
          { volume: VOLUMES[1]!, done_bytes: 0, total_bytes: 0.4 * GiB },
        ],
      },
      { key: 'start', label: 'Starting the app again', state: 'waiting' },
    ],
  };
}

const opSummary = (op: string, opId: string): OpSummary => ({
  op,
  op_id: opId,
  running: true,
  stopping: false,
  stoppable: true,
  ok: false,
  at: at(30),
});

export interface BackupsRoutes {
  /** Every write to /api/ (each in order), answered here or not. */
  readonly sent: Sent[];
  /** How many times a GET path was answered here. */
  reads(path: string): number;
  /** Ends nextcloud-family's backup: NEW_ARCHIVE written, first in the list. */
  finish(): void;
}

/** Routes one scenario on the page. */
export async function routeBackups(
  page: Page,
  scenario: Scenario,
  opts: { prepend?: BackupEntry[] } = {}
): Promise<BackupsRoutes> {
  const sent: Sent[] = [];
  const counts: Record<string, number> = {};
  const deleted = new Set<string>();
  let started = false;
  let ended = false;
  let stopping = false;
  const answer = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json, headers: NO_STORE });
  const count = (p: string) => (counts[p] = (counts[p] ?? 0) + 1);

  // Nothing leaves the machine.
  await page.context().route(
    (url) => !isLoopback(url),
    (route) => route.abort()
  );
  if (scenario === 'impersonating') {
    await page.route(on('/api/session'), async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      json.impersonation = {
        admin: 'alice',
        target: 'bob',
        expires_at: new Date(Date.now() + 20 * 60_000).toISOString(),
      };
      await route.fulfill({ response: res, json });
    });
  }

  await page.route(on('/api/instances'), (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    count('/api/instances');
    return answer(route, instances);
  });

  await page.route(on('/api/instances/ops'), (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const ops: Record<string, OpSummary> = {};
    if (scenario === 'backing-up') ops.immich = opSummary('backup', IMMICH_OP_ID);
    if (started && !ended) ops[FAMILY] = { ...opSummary('backup', OP_ID), stopping, stoppable: !stopping };
    return answer(route, ops);
  });

  await page.route(on('/api/backups'), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    count('/api/backups');
    if (scenario === 'empty') return answer(route, []);
    const res = await route.fetch();
    let list = (await res.json()) as BackupEntry[];
    if (ended) list = [{ ...list[0]!, archive: NEW_ARCHIVE, created_at: at(0), reason: 'manual' }, ...list];
    list = [...(opts.prepend ?? []), ...list].filter((b) => !deleted.has(b.archive));
    return answer(route, list);
  });

  await page.route(on('/api/backups/core'), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    count('/api/backups/core');
    if (scenario !== 'core-states') return route.fallback();
    const res = await route.fetch();
    const core = await res.json();
    return answer(route, { ...core, error: CORE_ERROR });
  });

  await page.route(on('/api/backups/schedules'), (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    count('/api/backups/schedules');
    if (scenario !== 'schedules-502') return route.fallback();
    return answer(route, { error: SCHEDULES_ERROR }, 502);
  });

  // Back up nextcloud-family: the op, its record, Stop.
  await page.route(on(`/api/instances/${FAMILY}/backups`), (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    started = true;
    const op: AsyncOp = { op_id: OP_ID, op: 'backup', instance: FAMILY, poll: `/api/instances/${FAMILY}/op?op_id=${OP_ID}` };
    return answer(route, op, 202);
  });
  await page.route(on(`/api/instances/${FAMILY}/op`), (route) => {
    const r = route.request();
    if (r.method() !== 'GET' || new URL(r.url()).searchParams.get('op_id') !== OP_ID) return route.fallback();
    count(`/api/instances/${FAMILY}/op`);
    return answer(route, familyRecord(ended, stopping));
  });
  await page.route(on(`/api/instances/${FAMILY}/op/stop`), (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    stopping = true;
    return answer(route, familyRecord(false, true), 202);
  });
  // immich's running backup (backing-up): its record for Show progress.
  await page.route(on('/api/instances/immich/op'), (route) => {
    const r = route.request();
    if (r.method() !== 'GET' || new URL(r.url()).searchParams.get('op_id') !== IMMICH_OP_ID) return route.fallback();
    const rec = familyRecord(false, false);
    const steps = rec.steps!.map((s) => ({
      ...s,
      ...(s.volumes ? { volumes: s.volumes.map((v) => ({ ...v, volume: v.volume.replace(FAMILY, 'immich') })) } : {}),
    }));
    return answer(route, { ...rec, op_id: IMMICH_OP_ID, steps });
  });

  await page.route(on(/^\/api\/backups\/[^/]+\/[^/]+$/), (route) => {
    const r = route.request();
    if (r.method() !== 'DELETE') return route.fallback();
    const [, , , id, name] = new URL(r.url()).pathname.split('/');
    deleted.add(decodeURIComponent(id!) + '/' + decodeURIComponent(name!));
    return route.fulfill({ status: 204, headers: NO_STORE });
  });

  // Last, so matched first: every write is recorded, then handled above
  // (or by the fixture Hub).
  await page.route(on(/^\/api\//), (route) => {
    const r = route.request();
    if (r.method() !== 'GET') sent.push({ method: r.method(), path: new URL(r.url()).pathname, body: body(r) });
    return route.fallback();
  });

  return {
    sent,
    reads: (p) => counts[p] ?? 0,
    finish: () => {
      ended = true;
    },
  };
}
