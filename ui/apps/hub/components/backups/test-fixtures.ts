/**
 * The Backups page's test fixtures: a fixed clock (TestBackupsCoreCard's
 * 18 Dec 2026, 12:00 UTC), core backup statuses, schedules, doctor
 * findings, the mockup's 14 archives and their API (serveArchives).
 */
import type {
  BackupEntry,
  BackupScheduleView,
  CoreBackupRun,
  CoreBackupStatus,
  DoctorFinding,
  DoctorReport,
  OpSummary,
  Session,
} from '@portcullis/api';
import { json, makeSession, mockApi, type Route } from '../../../../packages/ui/test/session-fixture';

export const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);

/** The instant h hours before NOW (negative: after). */
export const hoursAgo = (h: number) => new Date(NOW - h * 3600000).toISOString();

export function run(h: number, d: number | null, s: number | null, stale = h > 26): CoreBackupRun {
  return { last_success: hoursAgo(h), duration_s: d, size: s, stale };
}

export function core(o: Partial<CoreBackupStatus> = {}): CoreBackupStatus {
  return {
    source: 'textfile',
    local: null,
    offsite: null,
    destination: null,
    config_reported: false,
    next_run: null,
    config_at: null,
    error: '',
    stale: false,
    overdue: false,
    ...o,
  };
}

export function sched(o: Partial<BackupScheduleView> = {}): BackupScheduleView {
  return {
    server: 'primary',
    name: 'Primary',
    state: 'ready',
    schedule: { mode: 'daily', hour: 3, weekday: 0 },
    next_run: hoursAgo(-15),
    instances: 9,
    skipped: false,
    ...o,
  };
}

export function finding(o: Partial<DoctorFinding> = {}): DoctorFinding {
  return {
    fp: 'fp-stale-1',
    kind: 'backup_stale',
    severity: 'warning',
    title: 'No core backup to the backup destination in the last 26 hours.',
    why: '',
    token: 't',
    ...o,
  };
}

export function doctor(findings: DoctorFinding[] = []): DoctorReport {
  return { findings, counts: {}, muted: 0, scans: [] };
}

export function entry(o: Partial<BackupEntry> = {}): BackupEntry {
  return {
    archive: 'immich/20261218T030000Z.tar',
    instance: 'immich',
    template: 'immich',
    reason: 'scheduled',
    size: 1024 ** 3,
    created_at: '2026-12-18T03:00:00Z',
    instance_exists: true,
    in_core: 'local',
    ...o,
  };
}

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

/** An archive "<instance>/<stamp>.tar.zst" (stamp "2026-12-22T0312") created at its stamp, UTC. */
export function arch(instance: string, stamp: string, o: Partial<BackupEntry> = {}): BackupEntry {
  return entry({
    archive: `${instance}/${stamp}.tar.zst`,
    instance,
    template: instance.split('-')[0],
    created_at: `${stamp.slice(0, 10)}T${stamp.slice(11, 13)}:${stamp.slice(13, 15)}:00Z`,
    ...o,
  });
}

/** The mockup's 14 archives, newest first (8 drawn, 6 older). */
export const ARCHIVES: BackupEntry[] = [
  arch('nextcloud-family', '2026-12-22T0312', { size: 2.4 * GiB, in_core: 'not_yet' }),
  arch('immich', '2026-12-22T0304', { size: 9.8 * GiB, in_core: 'not_yet' }),
  arch('nextcloud-family', '2026-12-21T1802', { reason: 'update', size: 2.4 * GiB }),
  arch('nextcloud-family', '2026-12-21T0310', { size: 2.3 * GiB }),
  arch('vaultwarden', '2026-12-19T2014', { reason: 'manual', size: 48 * MiB, in_core: 'offsite' }),
  arch('gitea', '2026-12-18T0951', { reason: 'delete', size: 1.1 * GiB, in_core: 'offsite', instance_exists: false }),
  arch('paperless', '2026-12-17T2205', { reason: 'db_upgrade', size: 3.2 * GiB, in_core: 'offsite' }),
  arch('jellyfin', '2026-12-16T0302', { size: 640 * MiB, in_core: 'offsite' }),
  arch('nextcloud-family', '2026-12-15T0310', { size: 2.3 * GiB, in_core: 'offsite' }),
  arch('immich', '2026-12-15T0304', { size: 9.6 * GiB, in_core: 'offsite' }),
  arch('paperless', '2026-12-14T1200', { reason: 'restore', size: 3.1 * GiB, in_core: 'offsite' }),
  arch('jellyfin', '2026-12-13T0302', { size: 630 * MiB, in_core: 'unknown' }),
  arch('vaultwarden', '2026-12-12T0900', { reason: 'move', size: 47 * MiB, in_core: 'offsite' }),
  arch('gitea', '2026-12-11T0300', { size: 1.0 * GiB, in_core: 'offsite', instance_exists: false }),
];

export interface Sent {
  method: string;
  path: string;
  query: string;
  body: unknown;
}

/**
 * The archives' API for the Backups page tests: the session, the list
 * (a function: read n), the instances' op summaries, plus routes; every
 * request is logged.
 */
export function serveArchives(
  o: {
    list?: BackupEntry[] | ((n: number) => BackupEntry[]);
    ops?: Record<string, OpSummary>;
    session?: Session;
    routes?: Record<string, Route>;
  } = {}
): Sent[] {
  const sent: Sent[] = [];
  let reads = 0;
  const all: Record<string, Route> = {
    'GET /api/session': () => json(o.session ?? makeSession()),
    'GET /api/backups': () => {
      const n = reads++;
      const l = o.list ?? ARCHIVES;
      return json(typeof l === 'function' ? l(n) : l);
    },
    'GET /api/instances/ops': () => json(o.ops ?? {}),
    'GET /api/nav-counts': () => json({}),
    ...o.routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const u = new URL(req.url);
      const text = req.method === 'GET' ? '' : await req.clone().text();
      sent.push({ method: req.method, path: u.pathname, query: u.search, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  mockApi(wrapped);
  return sent;
}

/** An instance's running op summary. */
export function runningOp(op: string, opId = 'op-' + op): OpSummary {
  return { op, op_id: opId, running: true, stopping: false, stoppable: false, ok: false, at: hoursAgo(0) };
}
