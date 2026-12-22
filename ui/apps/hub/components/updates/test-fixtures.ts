/**
 * Update previews for the card's tests, after the Plan 2 mockups
 * (major-confirm.html: nextcloud's held major; instance-update.html: the
 * paused card after a failed update).
 */
import type { OpRecord, OpStep, UpdatePreview, UpdatesList, UpdateView } from '@portcullis/api';

export const PLAN_HASH = 'plan-5c2f0e8a';
export const FAILED_OP_ID = 'fedcba9876543210';

/** nextcloud on auto_minor: its major update is held for the admin. */
export function heldMajor(over: Partial<UpdatePreview> = {}): UpdatePreview {
  return {
    instance: 'nextcloud',
    template: 'nextcloud',
    enabled: true,
    mode: 'auto_minor',
    status: 'available',
    kind: 'major',
    automatic: false,
    reason: 'its mode applies patch and minor updates only',
    since: '2026-12-18T11:05:00Z',
    current: {
      commit: 'e01b7a9c44d2f00d1e2b3c4d5e6f708192a3b4c5',
      recorded_at: '2026-12-02T03:40:00Z',
      images: { app: 'nextcloud:32.0.4-apache', redis: 'redis:7.4.2-alpine' },
    },
    target: {
      commit: '5c2f0e8a1b39aa77bb66cc55dd44ee33ff221100',
      images: { app: 'nextcloud:33.0.1-apache', redis: 'redis:8.0.3-alpine' },
    },
    changes: [
      {
        service: 'app',
        change: 'major',
        from: 'docker.io/library/nextcloud:32.0.4-apache@sha256:9c1e',
        to: 'docker.io/library/nextcloud:33.0.1-apache@sha256:41ad',
      },
      { service: 'redis', change: 'major', from: 'redis:7.4.2-alpine', to: 'redis:8.0.3-alpine' },
    ],
    template_major: { from: 2, to: 3 },
    databases: [],
    shared_files_mixed: false,
    plan_hash: PLAN_HASH,
    refusals: [],
    steps: [],
    dropped_settings: [],
    ...over,
  };
}

/** gitea: its last update failed and was rolled back (automatic updates paused). */
export function paused(over: Partial<UpdatePreview> = {}): UpdatePreview {
  return {
    ...heldMajor(),
    instance: 'gitea',
    template: 'gitea',
    status: 'failed',
    kind: 'minor',
    automatic: false,
    reason: undefined,
    template_major: undefined,
    changes: [{ service: 'gitea', change: 'minor', from: 'gitea/gitea:1.24.6', to: 'gitea/gitea:1.25.1' }],
    failed: {
      at: new Date(2026, 11, 21, 3, 12).toISOString(),
      error: 'gitea: not healthy within 10 min',
      archive: 'gitea-20261221-030212-update.tar.zst',
      op_id: FAILED_OP_ID,
    },
    ...over,
  };
}

const DAY = 24 * 60 * 60 * 1000;

/** One fleet row: an app on auto_minor with nothing to do, then `over`. */
function row(instance: string, over: Partial<UpdateView> = {}): UpdateView {
  return {
    instance,
    template: instance,
    enabled: true,
    mode: 'auto_minor',
    status: 'current',
    automatic: false,
    current: { images: {} },
    changes: [],
    shared_files_mixed: false,
    ...over,
  };
}

const chg = (service: string, change: string, from: string, to: string) => ({ service, change, from, to });

/** The 14 up-to-date apps the mockup hides ("14 apps are up to date"). */
export const CURRENT_APPS = [
  'jellyfin', 'mealie', 'paperless-ngx', 'audiobookshelf', 'bookstack', 'freshrss', 'grafana',
  'homeassistant', 'kavita', 'linkding', 'miniflux', 'navidrome', 'outline', 'syncthing',
];

/**
 * GET /api/updates as updates-list.html draws it (_api_updates.json): 7
 * apps that wait (firefly-iii updating, immich, nextcloud held major,
 * vaultwarden past its security delay, gitea paused, wikijs behind its
 * database, stalwart the mail provider) and 14 up to date; templates
 * checked today 14:02 (browser time), the window 03:00–05:00 server time.
 */
export function fleetList(now: Date = new Date()): UpdatesList {
  const today = (h: number, m: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m).toISOString();
  return {
    window: { start: '03:00', end: '05:00' },
    security_days: 7,
    last_sync: {
      trigger: 'schedule',
      running: false,
      started_at: today(14, 1),
      finished_at: today(14, 2),
      started_unix: 0,
      ok: true,
      sources: [],
    },
    counts: {},
    instances: [
      row('firefly-iii', {
        status: 'available',
        kind: 'patch',
        automatic: true,
        changes: [chg('core', 'patch', 'fireflyiii/core:6.7.15', 'fireflyiii/core:6.7.18')],
        updating: {
          op_id: 'aa11bb22cc33dd44',
          step: 'Downloading the new images',
          index: 2,
          total: 8,
          started_at: new Date(now.getTime() - 100_000).toISOString(),
          step_at: new Date(now.getTime() - 72_000).toISOString(),
          steps: [],
          stoppable: true,
        },
      }),
      row('immich', {
        status: 'available',
        kind: 'minor',
        automatic: true,
        changes: [
          chg('server', 'minor', 'ghcr.io/immich-app/immich-server:v2.3.1', 'ghcr.io/immich-app/immich-server:v2.4.0'),
          chg('machine-learning', 'minor', 'ghcr.io/immich-app/immich-machine-learning:v2.3.1', 'ghcr.io/immich-app/immich-machine-learning:v2.4.0'),
        ],
      }),
      row('nextcloud', {
        status: 'available',
        kind: 'major',
        automatic: false,
        reason: 'its mode applies patch and minor updates only',
        changes: [chg('app', 'major', 'nextcloud:32.0.4', 'nextcloud:33.0.1'), chg('redis', 'major', 'redis:7.4.2', 'redis:8.0.3')],
      }),
      row('vaultwarden', {
        mode: 'manual',
        status: 'available',
        kind: 'patch',
        security: { advisories: ['GHSA-xxxx-yyyy-zzzz'], since: new Date(now.getTime() - 9.5 * DAY).toISOString(), overdue: true },
        changes: [chg('server', 'patch', 'vaultwarden/server:1.34.1', 'vaultwarden/server:1.34.3')],
      }),
      row('gitea', {
        status: 'failed',
        kind: 'minor',
        changes: [chg('gitea', 'minor', 'gitea/gitea:1.24.6', 'gitea/gitea:1.25.0')],
        failed: { at: today(3, 12), error: 'gitea: not healthy within 10 min', op_id: FAILED_OP_ID },
      }),
      row('wikijs', {
        mode: 'auto_all',
        status: 'database',
        kind: 'major',
        databases: [{ service: 'db', from: '16', to: '18' }],
        changes: [
          chg('wiki', 'patch', 'ghcr.io/requarks/wiki:2.5.307', 'ghcr.io/requarks/wiki:2.5.312'),
          chg('db', 'major', 'postgres:16', 'postgres:18'),
        ],
      }),
      row('stalwart', {
        mode: 'manual',
        status: 'mail',
        mail_held: true,
        kind: 'minor',
        changes: [chg('mail', 'minor', 'stalwartlabs/stalwart:v0.13.2', 'stalwartlabs/stalwart:v0.14.0')],
      }),
      ...CURRENT_APPS.map((id) => row(id)),
    ],
    databases: [
      { instance: 'wikijs', service: 'db', engine: 'postgres', from: '16', to: '18', state: 'kept' },
      { instance: 'mealie', service: 'postgres', engine: 'postgres', from: '17', to: '18', state: 'pending' },
    ],
  };
}

/**
 * The fleet of major-confirm.html's batch confirms: five patch or minor
 * updates (firefly-iii, immich, vaultwarden, jellyfin, mealie) and two
 * majors (nextcloud, paperless-ngx), none running.
 */
export function batchList(): UpdatesList {
  const avail = (id: string, kind: 'patch' | 'minor' | 'major', changes: UpdateView['changes']) =>
    row(id, { status: 'available', kind, changes });
  return {
    ...fleetList(),
    instances: [
      avail('firefly-iii', 'patch', [chg('core', 'patch', 'fireflyiii/core:6.7.15', 'fireflyiii/core:6.7.18')]),
      avail('immich', 'minor', [chg('server', 'minor', 'immich-server:v2.3.1', 'immich-server:v2.4.0')]),
      avail('nextcloud', 'major', [chg('app', 'major', 'nextcloud:32.0.4', 'nextcloud:33.0.1'), chg('redis', 'major', 'redis:7.4.2', 'redis:8.0.3')]),
      avail('vaultwarden', 'patch', [chg('server', 'patch', 'vaultwarden/server:1.34.1', 'vaultwarden/server:1.34.3')]),
      avail('jellyfin', 'patch', [chg('jellyfin', 'patch', 'jellyfin/jellyfin:10.11.4', 'jellyfin/jellyfin:10.11.5')]),
      avail('paperless-ngx', 'major', [chg('webserver', 'major', 'paperless-ngx:2.14.7', 'paperless-ngx:3.0.0')]),
      avail('mealie', 'minor', [chg('mealie', 'minor', 'mealie:v3.4.0', 'mealie:v3.5.0')]),
    ],
    databases: [],
  };
}

/** The fleet list with one row (the card reads its `updating`). */
export function listOf(...rows: Partial<UpdateView>[]): UpdatesList {
  return {
    instances: rows.map((r) => ({ ...heldMajor(), ...r }) as UpdateView),
    window: { start: '03:00', end: '05:00' },
    security_days: 7,
    last_sync: null,
    counts: {},
    databases: [],
  };
}

/** The batch of batch.html (Update all by admin@example.org at 14:00). */
export const BATCH_OP_ID = 'b7f3c1d2e4a5f607';
/** Each batch app's own update op id. */
export const BATCH_OPS: Record<string, string> = {
  immich: '1111aaaa2222bbbb',
  gitea: '3333cccc4444dddd',
  jellyfin: '5555eeee6666ffff',
  'firefly-iii': 'aa11bb22cc33dd44',
};

const todayAt = (now: Date, h: number, m: number, s = 0) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, s).toISOString();

/** The batch's steps as batch.html draws them while it runs (at 14:22). */
function runningSteps(now: Date): OpStep[] {
  const t = (h: number, m: number, s = 0) => todayAt(now, h, m, s);
  return [
    { key: 'instance:immich', label: 'Updating immich', state: 'done', outcome: 'updated', detail: 'updated (minor)', op_id: BATCH_OPS.immich, started_at: t(14, 0, 10), ended_at: t(14, 3, 50), changes: [chg('server', 'minor', 'ghcr.io/immich-app/immich-server:v2.3.1', 'ghcr.io/immich-app/immich-server:v2.4.0'), chg('machine-learning', 'minor', 'ghcr.io/immich-app/immich-machine-learning:v2.3.1', 'ghcr.io/immich-app/immich-machine-learning:v2.4.0')] },
    { key: 'instance:gitea', label: 'Updating gitea', state: 'done', outcome: 'failed', detail: 'failed: rolled back; automatic updates paused', op_id: BATCH_OPS.gitea, started_at: t(14, 4), ended_at: t(14, 14, 2) },
    { key: 'instance:jellyfin', label: 'Updating jellyfin', state: 'done', outcome: 'updated', detail: 'updated (patch)', op_id: BATCH_OPS.jellyfin, started_at: t(14, 14, 10), ended_at: t(14, 16, 25), changes: [chg('jellyfin', 'patch', 'jellyfin/jellyfin:10.11.2', 'jellyfin/jellyfin:10.11.4')] },
    { key: 'instance:firefly-iii', label: 'Updating firefly-iii', state: 'running', op_id: BATCH_OPS['firefly-iii'], started_at: t(14, 21) },
    { key: 'instance:vaultwarden', label: 'Updating vaultwarden', state: 'waiting' },
    { key: 'instance:wikijs', label: 'Updating wikijs', state: 'done', outcome: 'skipped', detail: 'skipped: its database upgrade comes first', started_at: t(14, 16, 30), ended_at: t(14, 16, 31) },
    { key: 'instance:mealie', label: 'Updating mealie', state: 'waiting' },
  ];
}

/**
 * GET /api/updates while batch.html's Update all runs (now = 14:22): immich
 * and jellyfin updated (up to date now), gitea failed (paused),
 * firefly-iii updating (step 2 of 8), vaultwarden and mealie queued,
 * wikijs skipped behind its database; nextcloud (a held major) and
 * stalwart (the mail provider) are not in the batch.
 */
export function batchRunningList(now: Date = new Date()): UpdatesList {
  const base = fleetList(now);
  const by = new Map((base.instances || []).map((u) => [u.instance, u]));
  const firefly = by.get('firefly-iii')!;
  return {
    ...base,
    instances: [
      { ...by.get('immich')!, status: 'current', kind: undefined, changes: [] },
      by.get('gitea')!,
      row('jellyfin'),
      {
        ...firefly,
        updating: {
          ...firefly.updating!,
          op_id: BATCH_OPS['firefly-iii']!,
          started_at: todayAt(now, 14, 21),
          step_at: new Date(now.getTime() - 72_000).toISOString(),
          steps: [
            { key: 'check', label: 'Checking that the update can run', state: 'done', started_at: todayAt(now, 14, 21), ended_at: todayAt(now, 14, 21, 2) },
            { key: 'pull', label: 'Downloading the new images', state: 'running', percent: 45, started_at: todayAt(now, 14, 21, 2) },
            { key: 'backup', label: 'Stopping the app and backing it up', state: 'waiting' },
          ],
          actor: 'admin@example.org',
        },
      },
      by.get('vaultwarden')!,
      by.get('wikijs')!,
      row('mealie', { status: 'available', kind: 'minor', changes: [chg('mealie', 'minor', 'mealie:v3.4.0', 'mealie:v3.5.1')] }),
      by.get('nextcloud')!,
      by.get('stalwart')!,
      ...CURRENT_APPS.filter((id) => id !== 'jellyfin' && id !== 'mealie').map((id) => row(id)),
    ],
    batch: {
      op: 'update_batch',
      op_id: BATCH_OP_ID,
      at: todayAt(now, 14, 0),
      ok: false,
      running: true,
      stoppable: true,
      actor: 'admin@example.org',
      steps: runningSteps(now),
    },
  };
}

/**
 * The same batch once ended (14:31), stopped by admin@example.org at
 * 14:25: firefly-iii's turn when Stop came (its own update still finished:
 * "stopped" with its op_id), vaultwarden and mealie not started.
 */
export function batchEndedList(now: Date = new Date()): UpdatesList {
  const l = batchRunningList(now);
  const t = (h: number, m: number, s = 0) => todayAt(now, h, m, s);
  const steps = runningSteps(now).map((s): OpStep => {
    if (s.key === 'instance:firefly-iii')
      return { ...s, state: 'done', outcome: 'stopped', detail: 'stopped: the batch was stopped', ended_at: t(14, 30) };
    if (s.state === 'waiting') return { ...s, state: 'done', outcome: 'not_started', detail: 'not started: the batch was stopped' };
    return s;
  });
  return {
    ...l,
    instances: (l.instances || []).map((u) =>
      u.instance === 'firefly-iii' ? { ...u, status: 'current', kind: undefined, changes: [], updating: undefined } : u
    ),
    batch: {
      ...l.batch!,
      running: false,
      stoppable: false,
      at: t(14, 31),
      stopped_by: 'admin@example.org',
      stopped_at: t(14, 25),
      steps,
    },
  };
}

/** A batch app's own update record (ended), with the archive it took. */
export function childRecord(instance: string, over: Partial<OpRecord> = {}): OpRecord {
  return {
    op: 'update',
    op_id: BATCH_OPS[instance],
    at: new Date().toISOString(),
    ok: true,
    running: false,
    actor: 'admin@example.org',
    result: { archive: `${instance}-20261222-update.tar.zst` },
    steps: [{ key: 'check', label: 'Checking that the update can run', state: 'done' }],
    ...over,
  };
}
