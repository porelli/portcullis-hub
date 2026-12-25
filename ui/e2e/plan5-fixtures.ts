/**
 * The Doctor, Usage and Live suites' scenarios (doctor.spec.ts,
 * usage.spec.ts, live.spec.ts, Plan 5). The fixture Hub answers the static
 * GETs (internal/httpapi/testdata/uismoke/next/hub/), recorded from the
 * approved mockups (doctor.html, usage.html, live.html) and from the data
 * below (RECORDED_PLAN5; a test checks they agree):
 *
 * - _api_doctor.json: one problem (the /srv disk nearly full), three
 *   warnings (Immich's host networking, with Rebind…; Backups' two:
 *   backup_stale and server_no_recent_backup), two notes (Jellyfin outside
 *   the bind roots; Gitea's AI leaver mark, with Dismiss mark…) and Home
 *   Assistant's muted warning;
 * - _api_nav-counts.json: the sidebar's Doctor counts (3 warnings, 1
 *   problem) beside Backups' amber count (and Settings' 2, Plan 7.0's);
 * - _api_usage.json: usage.html's apps, containers, unknown project and
 *   core (the unit fixture pageView), with 3a's primary host (the
 *   Marketplace drawer's: 3 GiB of RAM, 50 GiB free; apps-fixtures.ts
 *   records it as e2eUsage);
 * - _api_usage_storage.json: the engine disk (915 GiB, 59 % used, the
 *   reclaim commands) and the /srv disk (97 % used), the apps' items, the
 *   four shared folders, core, the images and the app backups;
 * - _api_live.json: the strip, a running impersonation, people, two
 *   running operations and a failed one, the apps (nine quiet) and the last
 *   hour's sign-ins;
 * - _api_folders.json: the shared folders' names (settings-fixtures.ts
 *   records it), the doctor's facts line's Family photos among them.
 *
 * What changes during a test, or answers a write, is routed here, in the
 * real handlers' shapes:
 *
 * - every timestamp of the usage, storage and live answers moves by the
 *   time since ANCHOR (the mockups' "8 s ago", "3 h ago", "for 2 min");
 *   GET /api/usage answers usage.html's host (8 CPUs, 31.3 GiB) and the
 *   window asked for;
 * - GET /api/instances: the apps the pages name;
 * - GET /api/doctor: the recorded report less what was dismissed, with
 *   what was muted here muted (fix-rebind: without Immich's finding once
 *   its fix ended);
 * - POST …/preview: REBIND_PLAN; POST …/apply: 202, Immich's op running
 *   until finish() (fix-409: 409, the plan is out of date);
 * - POST …/mute: 204; POST /api/instances/gitea/ai/dismiss: 204;
 * - POST /api/doctor/scan: 202, running until finish() (scanning: one is
 *   already running: 409, and Live lists it);
 * - POST /api/usage/storage/measure: 202, the measurement running (the
 *   _usage sheet's record) until finish(); measuring: one runs from the
 *   start (Storage's "measuring… 4 of 11");
 * - live-502: GET /api/live answers once, then a proxy's 502;
 * - impersonating: the real session answer, signed in as someone else.
 *
 * Nothing leaves the machine: every non-loopback request is aborted. Every
 * write to /api/ is recorded (sent), answered or not.
 */
import type { Locator, Page, Request, Route } from '@playwright/test';
import type {
  AsyncOp,
  DoctorFinding,
  DoctorReport,
  FixPlan,
  InstanceView,
  LiveOp,
  LiveView,
  NavCounts,
  OpRecord,
  StorageView,
  UsageView,
} from '@portcullis/api';
import { fixtureInstance } from '../apps/hub/test/fixtures/apps';
import { pageView } from '../apps/hub/test/fixtures/usage-page';
import type { Sent } from './apps-fixtures';
import { HUB_URL, LONG_PORTAL_NAME } from './fixtures-hub';
import { expect } from './helpers';
import { SETTINGS_BASE } from './hub-settings-fixtures';

export type Scenario = 'idle' | 'fix-rebind' | 'fix-409' | 'scanning' | 'measuring' | 'live-502' | 'impersonating';

const KiB = 1024;
const MiB = 1024 ** 2;
const GiB = 1024 ** 3;
const TiB = 1024 ** 4;
const NO_STORE = { 'Cache-Control': 'no-store' };

/** The recorded answers' "now": every usage, storage and live time is relative to it. */
export const ANCHOR = '2026-12-23T10:40:00Z';
const ANCHOR_MS = Date.parse(ANCHOR);
const before = (s: number) => new Date(ANCHOR_MS - s * 1000).toISOString();

/** Rounds every byte count and PID figure (the API's integers). */
function ints<T>(v: T): T {
  const walk = (x: unknown, key = ''): unknown => {
    if (Array.isArray(x)) return x.map((y) => walk(y));
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y, k)]));
    if (typeof x === 'number' && /bytes|pids/.test(key)) return Math.round(x);
    return x;
  };
  return walk(v) as T;
}

// ── Doctor ──────────────────────────────────────────────────────────

export const FP_DISK = '9d4c2e71b05a83f6';
export const FP_HOSTNET = '3f1e9a7c2b4d6e80';
export const FP_ROOTS = '6a0b5c9d1e2f3a47';
export const FP_LEAVER = 'e7d8c9b0a1f2e3d4';
export const FP_HA = '1c2d3e4f5a6b7c8d';
/** Backups' two findings (backups.spec.ts reads them). */
export const FP_BACKUP = 'fp-backup-stale';
export const FP_SERVER_BACKUP = 'fp-server-no-backup';
export const REBIND_ADDRESS = '192.168.1.10';
export const MUTE_REASON = 'the media disk is mounted by hand';
export const LEAVER = 'mark';
export const PLAN_CONFLICT = 'the plan is out of date: the setup changed since the preview';
export const SCAN_BUSY = 'a disk scan is already running';

const diskFull: DoctorFinding = {
  fp: FP_DISK,
  kind: 'disk_nearly_full',
  severity: 'problem',
  title: 'The disk with `/srv` is nearly full.',
  why: '97 % used, 100 GiB free of 3.6 TiB. Apps that write to it fail once it is full.',
  fix_text: 'Free space on that disk, or move a shared folder to another one.',
  instances: ['immich', 'nextcloud-family'],
  folders: ['family-photos'],
  paths: ['/srv'],
  fix_class: 'explain',
  steps: [
    "Open Usage → Storage and look at the disk's largest items.",
    "Delete what you don't need inside the apps (old photos, trash, versions).",
    'Or move *Family photos* to a bigger disk under Settings → Storage.',
  ],
  link: {
    instance: '',
    option: '',
    hash: '#usage/storage',
    open: { route: '/usage/', params: { view: 'storage' }, label: 'Open Usage → Storage' },
  },
  token: 't-disk-1',
};

const hostNet: DoctorFinding = {
  fp: FP_HOSTNET,
  kind: 'host_network',
  severity: 'warning',
  title: 'Immich: LAN-only port `2283` uses host networking (`network_mode: host`).',
  why: "With host networking the port listens on every address of the server, so the LAN-only rule can't keep it off the internet-facing address.",
  fix_text: 'Bind the port to one LAN address.',
  instances: ['immich'],
  fix_class: 'one_click',
  fix_kind: 'rebind_port',
  fixes: [
    {
      kind: 'rebind_port',
      label: 'Rebind…',
      params: [
        {
          name: 'address',
          label: 'LAN address to bind to',
          placeholder: REBIND_ADDRESS,
          hint: "An address in this server's Local networks: 192.168.1.0/24",
        },
      ],
    },
  ],
  steps: ['Bind the port to one LAN address (Rebind…), or turn host networking off in its settings.'],
  link: {
    instance: 'immich',
    option: '',
    tab: 'settings',
    hash: '#apps/immich/settings',
    open: { route: '/apps/instance/', params: { id: 'immich', tab: 'settings' }, label: 'Open Settings tab' },
  },
  token: 't-hostnet-1',
};

/** Backups' core card reads it (data-bk-core-finding). */
const backupStale: DoctorFinding = {
  fp: FP_BACKUP,
  kind: 'backup_stale',
  severity: 'warning',
  title: 'No core backup to the backup destination in the last 26 hours.',
  why: '',
  fix_class: 'explain',
  token: 't-backup-stale',
};

/** Backups' schedules card counts it (data-bk-sched-findings). */
const serverNoBackup: DoctorFinding = {
  fp: FP_SERVER_BACKUP,
  kind: 'server_no_recent_backup',
  severity: 'warning',
  title: 'nas-2 has no recent scheduled backup.',
  why: '',
  fix_class: 'explain',
  token: 't-server-no-backup',
};

const outsideRoots: DoctorFinding = {
  fp: FP_ROOTS,
  kind: 'path_outside_roots',
  severity: 'info',
  title: 'Jellyfin (`/mnt/media`) is outside the bind roots.',
  why: "The Hub can't check who else writes there, and backups skip it.",
  instances: ['jellyfin'],
  paths: ['/mnt/media'],
  fix_class: 'one_click',
  fix_kind: 'manage_as_folder',
  fixes: [{ kind: 'manage_as_folder', label: 'Manage as shared folder…' }],
  token: 't-roots-1',
};

const leaver: DoctorFinding = {
  fp: FP_LEAVER,
  kind: 'ai_credentials_revoking',
  severity: 'info',
  title: 'Gitea: the AI sign-ins of Gitea AI need attention.',
  why: "`mark` left the family but still has a Gitea account: Gitea signs people in with its own OAuth tokens, so the Hub can't revoke them.",
  fix_text: 'Do what each line says in the app (its people or user settings), then dismiss the entry.',
  instances: ['gitea'],
  fix_class: 'link',
  dismiss: [{ instance: 'gitea', companion: 'gitea-ai', user: LEAVER }],
  link: {
    instance: 'gitea',
    option: '',
    tab: 'ai',
    hash: '#apps/gitea/ai',
    open: { route: '/apps/instance/', params: { id: 'gitea', tab: 'ai' }, label: 'Open AI tab' },
  },
  token: 't-leaver-1',
};

const mutedHA: DoctorFinding = {
  fp: FP_HA,
  kind: 'host_network',
  severity: 'warning',
  title: 'Home Assistant: LAN-only port `8123` uses host networking (`network_mode: host`).',
  why: 'With host networking the port listens on every address of the server.',
  instances: ['homeassistant'],
  fix_class: 'one_click',
  fix_kind: 'rebind_port',
  fixes: [{ kind: 'rebind_port', label: 'Rebind…' }],
  muted: { actor: 'admin@example.org', at: '2026-12-12T10:02:00Z', reason: 'known, handled by the firewall' },
  token: 't-ha-1',
};

/** The report's counts: the unmuted findings by severity, and the muted ones. */
function recount(findings: DoctorFinding[]): Pick<DoctorReport, 'counts' | 'muted'> {
  const counts: Record<string, number> = { problem: 0, warning: 0, info: 0 };
  for (const f of findings) if (!f.muted) counts[f.severity] = (counts[f.severity] ?? 0) + 1;
  return { counts, muted: findings.filter((f) => f.muted).length };
}

const doctorFindings = [diskFull, backupStale, hostNet, serverNoBackup, outsideRoots, leaver, mutedHA];

/** GET /api/doctor (the recorded file). */
export const e2eDoctor: DoctorReport = {
  findings: doctorFindings,
  ...recount(doctorFindings),
  scans: [
    { target: '/srv', at: '2026-12-23T04:00:00Z', partial: false, entries: 18_342 },
    { target: '/mnt/media', at: '2026-12-22T04:00:00Z', partial: false, entries: 2_210 },
  ],
};

/** GET /api/nav-counts (the recorded file): Backups' amber count, the Doctor's grey 3 and red 1, Settings' 2 (hub-settings-fixtures.ts). */
export const e2eNavCounts: NavCounts = {
  backups: { core_stale: true, core_overdue: false, skipped_schedules: 1 },
  doctor: { problems: 1, warnings: 3 },
  settings: SETTINGS_BASE,
};

/** The Rebind preview (doctor.html's fix panel): three lines, a warning, Immich's downtime. */
export const REBIND_PLAN: FixPlan = {
  fp: FP_HOSTNET,
  fix_kind: 'rebind_port',
  lines: [
    "Bind Immich's port `2283` to `192.168.1.10` only (in its compose override).",
    'Switch `immich-server` from host networking to the bridge network with that one port.',
    'Record the change in the audit log; the finding goes away on the next run.',
  ],
  warnings: ['Other apps on this server keep `network_mode: host`.'],
  assign: {
    folder: '',
    gid: 0,
    path: '',
    uses: [],
    restarts: ['immich'],
    downtime: 'about 15 s',
    lines: [],
    plan_hash: 'h-rebind',
  },
  plan_hash: 'h-rebind',
  touches_data: false,
};

export const REBIND_OP_ID = 'op-rebind';
export const SCAN_OP_ID = 'op-scan';
export const MEASURE_OP_ID = 'op-measure';

// ── Usage ───────────────────────────────────────────────────────────

/** 3a's primary host, as recorded (the Marketplace drawer and the setup dialog read it). */
const HOST_3A: UsageView['hosts'][string] = {
  name: 'primary',
  cpus: 4,
  memory_bytes: 3 * GiB,
  disk_free_bytes: 50 * GiB,
  cpu_used_cores: null,
  mem_used_bytes: null,
  blk_read_bps: null,
  blk_write_bps: null,
};

/** usage.html's host: 8 CPUs (26 % used), 31.3 GiB (64 % used), 15.7 MiB/s of disk IO. */
export const USAGE_HOST: UsageView['hosts'][string] = ints({
  name: 'hub-1',
  cpus: 8,
  memory_bytes: 31.3 * GiB,
  disk_free_bytes: 369 * GiB,
  cpu_used_cores: 2.08,
  mem_used_bytes: 20.2 * GiB,
  blk_read_bps: 10.2 * MiB,
  blk_write_bps: 5.5 * MiB,
});

/** GET /api/usage (the recorded file): pageView's apps with 3a's host. */
export const e2eUsageView: UsageView = ints({
  ...pageView({ sampled_at: before(8), interval_s: 15, window: 'last' }),
  hosts: { primary: HOST_3A },
});

/** The 12 containers the By container view lists (pageView's). */
export const CONTAINERS = 12;

const DOCKER_DEV = 2049;
const SRV_DEV = 2065;

type Item = StorageView['core'][number];
function item(owner: string, kind: string, target: string, bytes: number | null, o: Partial<Item> = {}): Item {
  return {
    target,
    kind,
    owner,
    alloc_bytes: bytes,
    apparent_bytes: bytes,
    partial: false,
    partial_reason: '',
    in_total: kind === 'volume' || kind === 'layer',
    ...(kind === 'volume' || kind === 'folder' ? { dev: kind === 'folder' ? SRV_DEV : DOCKER_DEV } : {}),
    measured_at: before(3 * 3600),
    duration_ms: 1200,
    ...o,
  } as Item;
}

function group(instance: string, name: string, items: Item[]): StorageView['apps'][number] {
  const total = items.filter((i) => i.in_total && typeof i.alloc_bytes === 'number').reduce((a, i) => a + (i.alloc_bytes as number), 0);
  return { instance, name, server: 'primary', items, total_alloc_bytes: total, partial: false };
}

/** GET /api/usage/storage (the recorded file), after usage.html's Storage cards. */
export const e2eStorage: StorageView = ints({
  measured_at: before(3 * 3600),
  running_op: null,
  metrics_scraped: true,
  disks: [
    {
      server: 'primary',
      dev: DOCKER_DEV,
      device: '8:1',
      role: 'docker_data',
      path: '/var/lib/docker',
      free_bytes: 369 * GiB,
      total_bytes: 915 * GiB,
      used_percent: 59.7,
      owners: ['immich', 'nextcloud-family', 'paperless', 'gitea', 'jellyfin', 'wiki', 'vaultwarden'],
      core_backups: '/var/backups/portcullis',
      other_includes: ['system', 'container_logs', 'writable_layers', 'build_cache', 'core_backups'],
      reclaim: [
        { cmd: 'docker image prune -a', what: 'unused_images' },
        { cmd: 'docker builder prune', what: 'build_cache' },
      ],
    },
    {
      server: 'primary',
      dev: SRV_DEV,
      device: '8:17',
      role: 'folder_root',
      path: '/srv',
      free_bytes: 100 * GiB,
      total_bytes: 3.6 * TiB,
      used_percent: 97.3,
      owners: ['nextcloud-family', 'immich', 'jellyfin', 'paperless'],
      other_includes: ['system'],
      reclaim: [],
    },
  ],
  apps: [
    group('immich', 'Immich', [
      item('immich', 'volume', 'pc-immich_library', 198 * GiB, { services: ['immich-server.1'] }),
      item('immich', 'volume', 'pc-immich_pgdata', 9.4 * GiB, { services: [] }),
      item('immich', 'volume', 'pc-immich_model-cache', 4.6 * GiB, { services: ['immich-machine-learning.1'] }),
      item('immich', 'image', 'ghcr.io/immich-app/immich-server:v2.4.1', 1.9 * GiB),
      item('immich', 'folder', 'family-photos', 1.9 * TiB),
    ]),
    group('nextcloud-family', 'Nextcloud · Family', [
      item('nextcloud-family', 'volume', 'pc-nextcloud-family_data', 84.2 * GiB, { services: ['app.1'] }),
      item('nextcloud-family', 'volume', 'pc-nextcloud-family_db', 11.8 * GiB, { services: ['db.1'] }),
      item('nextcloud-family', 'image', 'nextcloud:30-apache', 1.3 * GiB),
      item('nextcloud-family', 'folder', 'family-photos', 1.9 * TiB),
    ]),
    group('paperless', 'Paperless', [
      item('paperless', 'volume', 'pc-paperless_data', 31 * GiB),
      item('paperless', 'image', 'ghcr.io/paperless-ngx/paperless-ngx:2.14', 1.4 * GiB),
      item('paperless', 'folder', 'scans', 0.31 * TiB),
    ]),
    group('gitea', 'Gitea', [item('gitea', 'volume', 'pc-gitea_data', 13.6 * GiB)]),
    group('jellyfin', 'Jellyfin', [
      item('jellyfin', 'volume', 'pc-jellyfin_config', 5.8 * GiB, { services: ['jellyfin.1'] }),
      item('jellyfin', 'image', 'jellyfin/jellyfin:10.10', 1.1 * GiB),
      item('jellyfin', 'folder', 'family-media', 1.2 * TiB),
      item('jellyfin', 'folder', 'music', null, { measured_at: null, why: 'not measured yet' }),
    ]),
    group('wiki', 'Wiki', [item('wiki', 'volume', 'pc-wiki_data', 2.1 * GiB)]),
    group('vaultwarden', 'Vaultwarden', [item('vaultwarden', 'volume', 'pc-vaultwarden_data', 0.5 * GiB, { services: ['vaultwarden.1'] })]),
  ],
  folders: [
    { id: 'family-photos', name: 'Family photos', server: 'primary', alloc_bytes: 1.9 * TiB, partial: false, used_by: ['immich', 'nextcloud-family'], measured_at: before(6 * 3600) },
    { id: 'family-media', name: 'Family media', server: 'primary', alloc_bytes: 1.2 * TiB, partial: false, used_by: ['jellyfin'], measured_at: before(6 * 3600) },
    { id: 'scans', name: 'Scans', server: 'primary', alloc_bytes: 0.31 * TiB, partial: false, used_by: ['paperless'], measured_at: before(6 * 3600) },
    { id: 'music', name: 'Music', server: 'primary', alloc_bytes: null, partial: false, used_by: ['jellyfin'], measured_at: null, note: 'not measured yet' },
  ],
  core: [
    item('', 'volume', 'hub_data', 56.6 * GiB),
    item('', 'image', 'ghcr.io/portcullis/hub:2026.12', 0.6 * GiB),
  ],
  images: [
    {
      server: 'primary',
      measured_at: before(3 * 3600),
      total: 55,
      core: { count: 0, untagged: 0, bytes: null, bytes_max: 0 },
      other: { count: 0, untagged: 0, bytes: null, bytes_max: 0 },
      unused: { count: 23, untagged: 4, bytes: 41.5 * GiB, bytes_max: 52 * GiB },
    },
  ],
  backups: { alloc_bytes: 38.2 * GiB, archives: 14, partial: false, dev: DOCKER_DEV, inside: 'hub_data', measured_at: before(3 * 3600) },
} as StorageView);

export const RECLAIM = ['docker image prune -a', 'docker builder prune'];

// ── Live ────────────────────────────────────────────────────────────

function liveOp(o: Partial<LiveOp> & Pick<LiveOp, 'key' | 'op' | 'op_id' | 'target_label' | 'target_kind' | 'actor_label'>): LiveOp {
  return { step: '', index: 0, total: 0, at: before(60), actor: '', stoppable: false, stopping: false, link: '', ...o };
}

export const NC_UPDATE_OP_ID = 'op-nc-update';
export const IMP_ID = '5f0c1d2e3a4b5c6d7e8f90a1b2c3d4e5';

/** The doctor's scan, running (Live lists it in the scanning scenario). */
const scanOp = liveOp({
  key: '_doctor',
  op: 'doctor_scan',
  op_id: SCAN_OP_ID,
  step: '/srv/family-photos',
  index: 5,
  total: 12,
  at: before(14),
  actor: 'admin@example.org',
  target_label: 'the doctor’s scan',
  target_kind: 'doctor',
  actor_label: 'admin@example.org',
  link: '#doctor',
  open: { route: '/doctor/', label: 'Open' },
});

const quiet = (instance: string, name: string) => ({
  instance,
  name,
  opened: [],
  net_rx_bps: 120,
  net_tx_bps: 80,
  net_partial: false,
  oidc_active: null,
  oidc_offline: null,
  quiet: true,
});

/** GET /api/live (the recorded file), after live.html. */
export const e2eLive: LiveView = {
  generated_at: ANCHOR,
  people: {
    rows: [
      { user: 'anna', by: '', impersonated_by: '', sessions: 2, started: '2026-12-23T08:14:00Z', last_access: before(40), active: true },
      { user: 'anna', by: 'admin@example.org', impersonated_by: '', sessions: 1, started: '2026-12-23T10:22:00Z', last_access: before(70), active: true },
      { user: 'bob', by: '', impersonated_by: '', sessions: 1, started: '2026-12-23T07:40:00Z', last_access: before(12 * 60), active: false },
      { user: 'carla', by: '', impersonated_by: '', sessions: 3, started: '2026-12-23T06:55:00Z', last_access: before(20), active: true },
      { user: 'dad', by: '', impersonated_by: '', sessions: 1, started: '2026-12-23T05:30:00Z', last_access: before(2 * 3600), active: false },
      { user: 'ema', by: '', impersonated_by: 'admin@example.org', sessions: 1, started: '2026-12-23T09:20:00Z', last_access: before(40 * 60), active: false },
    ],
    sessions: 9,
    total: 11,
    truncated: true,
    marks_partial: false,
  },
  impersonations: [
    {
      id: IMP_ID,
      admin: 'admin@example.org',
      person: 'anna',
      reason: 'checking her calendar sync',
      started: '2026-12-23T10:22:00Z',
      until: '2026-12-23T10:52:00Z',
    },
  ],
  apps: {
    rows: [
      {
        instance: 'nextcloud-family',
        name: 'Nextcloud · Family',
        opened: [
          { user: 'anna', at: before(9 * 60), by: '' },
          { user: 'carla', at: before(12 * 60), by: '' },
        ],
        net_rx_bps: 1.2 * MiB,
        net_tx_bps: 610 * KiB,
        net_partial: false,
        oidc_active: 4,
        oidc_offline: 2,
        quiet: false,
      },
      {
        instance: 'immich',
        name: 'Immich',
        opened: [{ user: 'anna', at: before(35 * 60), by: 'admin@example.org' }],
        net_rx_bps: 410 * KiB,
        net_tx_bps: 220 * KiB,
        net_partial: false,
        oidc_active: 1,
        oidc_offline: 0,
        quiet: false,
      },
      {
        instance: 'jellyfin',
        name: 'Jellyfin',
        opened: [],
        net_rx_bps: 30 * KiB,
        net_tx_bps: 4.2 * MiB,
        net_partial: false,
        oidc_active: null,
        oidc_offline: null,
        quiet: false,
      },
      {
        instance: 'homeassistant',
        name: 'Home Assistant',
        opened: [{ user: 'dad', at: before(42 * 60), by: '' }],
        net_rx_bps: 12 * KiB,
        net_tx_bps: 9 * KiB,
        net_partial: true,
        oidc_active: null,
        oidc_offline: null,
        quiet: false,
      },
      quiet('vaultwarden', 'Vaultwarden'),
      quiet('paperless', 'Paperless'),
      quiet('gitea', 'Gitea'),
      quiet('wiki', 'Wiki'),
      quiet('navidrome', 'Navidrome'),
      quiet('firefly-iii', 'Firefly III'),
      quiet('wikijs', 'Wiki.js'),
      quiet('stalwart', 'Stalwart'),
      quiet('homebox', 'Homebox'),
    ],
    incomplete: false,
    partial: true,
  },
  ops: [
    liveOp({
      key: 'nextcloud-family',
      instance: 'nextcloud-family',
      name: 'Nextcloud · Family',
      op: 'update',
      op_id: NC_UPDATE_OP_ID,
      step: 'Pulling images',
      index: 3,
      total: 7,
      at: before(2 * 60 + 5),
      actor: 'admin@example.org',
      stoppable: true,
      target_label: 'Nextcloud · Family',
      target_kind: 'instance',
      actor_label: 'admin@example.org',
    }),
    liveOp({
      key: '_usage',
      op: 'usage_measure',
      op_id: 'op-usage-scheduled',
      step: 'paperless',
      index: 4,
      total: 11,
      at: before(65),
      stoppable: true,
      link: '#usage/storage',
      target_label: 'storage',
      target_kind: 'usage',
      actor_label: 'schedule',
      open: { route: '/usage/', params: { view: 'storage' }, label: 'Open' },
    }),
  ],
  failed_ops: [
    liveOp({
      key: 'gitea',
      instance: 'gitea',
      name: 'Gitea',
      op: 'restore',
      op_id: 'op-gitea-restore',
      step: 'Restoring the volumes',
      index: 2,
      total: 4,
      at: '2026-12-23T09:51:00Z',
      actor: 'admin@example.org',
      error: 'volume pc-gitea_data: no space left on device',
      target_label: 'Gitea',
      target_kind: 'instance',
      actor_label: 'admin@example.org',
    }),
  ],
  signins: {
    events: [
      { at: before(2 * 60), user: 'carla', kind: 'sign_in', methods: ['security_key'], error: '', by: '' },
      { at: before(9 * 60), user: 'anna', kind: 'failed', methods: ['totp'], error: 'invalid code', by: '' },
      { at: before(18 * 60), user: 'anna', kind: 'impersonation', methods: [], error: '', by: 'admin@example.org' },
      { at: before(33 * 60), user: 'bob', kind: 'step_up', methods: ['yubikey_cert'], error: '', by: '' },
      { at: before(36 * 60), user: '', removed: true, kind: 'failed', methods: ['password'], error: '', by: '' },
      { at: before(39 * 60), user: '', unresolved: true, kind: 'confirmed', methods: ['passkey_synced'], error: '', by: '' },
    ],
    truncated: false,
    failures: 4,
    failures_incomplete: false,
    unknown_failures: 2,
    failed_ips: [
      { ip: '203.0.113.48', count: 3 },
      { ip: '198.51.100.7', count: 1 },
    ],
  },
  extras: { vpn_online: 5, ai_active: 1, ai_incomplete: true },
};

/** Each recorded answer (the file under FIXTURES) and the data it must equal. */
export const RECORDED_PLAN5: Record<string, unknown> = {
  '_api_doctor.json': e2eDoctor,
  '_api_nav-counts.json': e2eNavCounts,
  '_api_usage_storage.json': e2eStorage,
  '_api_live.json': e2eLive,
};

// ── Routes ──────────────────────────────────────────────────────────

const isLoopback = (url: URL) => url.hostname === '127.0.0.1';
const on =
  (p: string | RegExp) =>
  (url: URL): boolean =>
    isLoopback(url) && (typeof p === 'string' ? url.pathname === p : p.test(url.pathname));

function body(r: Request): unknown {
  const raw = r.postData();
  return raw ? JSON.parse(raw) : null;
}

const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/;

/** Every timestamp in v moved by ms. */
function shifted<T>(v: T, ms: number): T {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]));
    if (typeof x === 'string' && ISO.test(x)) return new Date(Date.parse(x) + ms).toISOString();
    return x;
  };
  return walk(v) as T;
}

/** The apps the three pages name, as GET /api/instances answers them. */
export const APPS = ['immich', 'nextcloud-family', 'jellyfin', 'paperless', 'vaultwarden', 'gitea', 'homeassistant'];
const instances: InstanceView[] = APPS.map(fixtureInstance);

const at = (s: number) => new Date(Date.now() - s * 1000).toISOString();

/** Immich's rebind: at step 2 of 3 while it runs, done once finish() was called. */
function rebindRecord(ended: boolean): OpRecord {
  const steps: NonNullable<OpRecord['steps']> = [
    { key: 'override', label: 'writing the compose override', state: 'done', started_at: at(9), ended_at: at(7) },
    { key: 'restart', label: 'restarting immich', state: ended ? 'done' : 'running', started_at: at(7) },
    { key: 'audit', label: 'recording the change', state: ended ? 'done' : 'waiting' },
  ];
  if (!ended) return { op: 'rebind', op_id: REBIND_OP_ID, at: at(9), ok: false, running: true, actor: 'admin@example.org', steps };
  return {
    op: 'rebind',
    op_id: REBIND_OP_ID,
    at: at(0),
    ok: true,
    running: false,
    actor: 'admin@example.org',
    result: { instance: 'immich' },
    steps,
  };
}

/** The disk scan: 5 of 12 done while it runs; 11 of 12 scanned, /mnt/usb skipped, once finish() was called. */
function scanRecord(ended: boolean): OpRecord {
  if (ended) {
    return {
      op: 'doctor_scan',
      op_id: SCAN_OP_ID,
      at: at(0),
      ok: true,
      running: false,
      actor: 'admin@example.org',
      warnings: ['/srv/family-photos was read in part (the time limit).'],
      scan: { targets: 12, scanned: 11, failed: 0, skipped: 1, skipped_paths: [{ path: '/mnt/usb', why: "isn't mounted" }] },
    };
  }
  return {
    op: 'doctor_scan',
    op_id: SCAN_OP_ID,
    at: at(14),
    ok: false,
    running: true,
    actor: 'admin@example.org',
    steps: Array.from({ length: 12 }, (_, i) => ({
      key: 't' + i,
      label: '/srv/t' + i,
      state: i < 5 ? ('done' as const) : i === 5 ? ('running' as const) : ('waiting' as const),
    })),
  };
}

/** The storage measurement (the _usage sheet's record): stoppable while it runs. */
function measureRecord(): OpRecord {
  return {
    op: 'usage_measure',
    op_id: MEASURE_OP_ID,
    at: at(5),
    ok: false,
    running: true,
    stoppable: true,
    actor: 'admin@example.org',
    steps: [{ key: 'measure', label: 'Measure storage', state: 'running', started_at: at(5) }],
  };
}

/** Nextcloud · Family's running update (Live's Show progress). */
function updateRecord(): OpRecord {
  return {
    op: 'update',
    op_id: NC_UPDATE_OP_ID,
    at: at(125),
    ok: false,
    running: true,
    stoppable: true,
    actor: 'admin@example.org',
    steps: [
      { key: 'backup', label: 'Backing up', state: 'done', started_at: at(125), ended_at: at(70) },
      { key: 'pull', label: 'Pulling images', state: 'running', started_at: at(70) },
      { key: 'start', label: 'Starting the app again', state: 'waiting' },
    ],
  };
}

export interface Plan5Routes {
  /** Every write to /api/ (each in order), answered here or not. */
  readonly sent: Sent[];
  /** How many times a GET path was answered here. */
  reads(path: string): number;
  /** Ends what runs: Immich's rebind (done) and the disk scan (done). */
  finish(): void;
}

/** Routes one scenario on the page. */
export async function routePlan5(page: Page, scenario: Scenario): Promise<Plan5Routes> {
  const sent: Sent[] = [];
  const counts: Record<string, number> = {};
  const muted = new Map<string, { reason: string; at: string }>();
  const dismissed = new Set<string>();
  let applied = false;
  let scanning = false;
  let measuring = scenario === 'measuring';
  let ended = false;
  const answer = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json, headers: NO_STORE });
  const count = (p: string) => (counts[p] = (counts[p] ?? 0) + 1);
  const get = (path: string | RegExp, fn: (route: Route) => unknown) =>
    page.route(on(path), (route) => (route.request().method() === 'GET' ? fn(route) : route.fallback()));
  const post = (path: string | RegExp, fn: (route: Route) => unknown) =>
    page.route(on(path), (route) => (route.request().method() === 'POST' ? fn(route) : route.fallback()));
  const delta = () => Date.now() - ANCHOR_MS;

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

  await get('/api/instances', (route) => answer(route, instances));

  // The Doctor: the recorded report, with this test's mutes and dismissals.
  await get('/api/doctor', async (route) => {
    count('/api/doctor');
    const res = await route.fetch();
    const rep = (await res.json()) as DoctorReport;
    let findings = (rep.findings || [])
      .filter((f) => !(f.dismiss || []).some((d) => dismissed.has(d.user)))
      .map((f) => {
        const m = muted.get(f.fp);
        return m ? { ...f, muted: { actor: 'admin@example.org', ...m } } : f;
      });
    if (scenario === 'fix-rebind' && ended) findings = findings.filter((f) => f.fp !== FP_HOSTNET);
    return answer(route, { ...rep, findings, ...recount(findings) });
  });
  await post(/^\/api\/doctor\/findings\/[0-9a-f]{16}\/preview$/, (route) => answer(route, REBIND_PLAN));
  await post(/^\/api\/doctor\/findings\/[0-9a-f]{16}\/apply$/, (route) => {
    if (scenario === 'fix-409') return answer(route, { error: PLAN_CONFLICT }, 409);
    applied = true;
    const op: AsyncOp = { op_id: REBIND_OP_ID, op: 'rebind', instance: 'immich', poll: `/api/instances/immich/op?op_id=${REBIND_OP_ID}` };
    return answer(route, op, 202);
  });
  await get('/api/instances/immich/op', (route) => {
    if (!applied || new URL(route.request().url()).searchParams.get('op_id') !== REBIND_OP_ID) return route.fallback();
    count('/api/instances/immich/op');
    return answer(route, rebindRecord(ended));
  });
  await post(/^\/api\/doctor\/findings\/[0-9a-f]{16}\/mute$/, (route) => {
    const fp = new URL(route.request().url()).pathname.split('/')[4]!;
    const b = body(route.request()) as { reason: string };
    muted.set(fp, { reason: b.reason, at: new Date().toISOString() });
    return route.fulfill({ status: 204, headers: NO_STORE });
  });
  await post('/api/instances/gitea/ai/dismiss', (route) => {
    dismissed.add((body(route.request()) as { user: string }).user);
    return route.fulfill({ status: 204, headers: NO_STORE });
  });
  await post('/api/doctor/scan', (route) => {
    if (scenario === 'scanning') return answer(route, { error: SCAN_BUSY }, 409);
    scanning = true;
    const op: AsyncOp = { op_id: SCAN_OP_ID, op: 'doctor_scan', instance: '_doctor', poll: '/api/doctor/op' };
    return answer(route, op, 202);
  });
  await get('/api/doctor/op', (route) => {
    if (!scanning && scenario !== 'scanning') return route.fallback();
    count('/api/doctor/op');
    return answer(route, scanRecord(ended && scenario !== 'scanning'));
  });

  // Usage: the recorded view on usage.html's host, the window asked for, now.
  await get('/api/usage', async (route) => {
    count('/api/usage');
    const res = await route.fetch();
    const v = shifted((await res.json()) as UsageView, delta());
    const window = new URL(route.request().url()).searchParams.get('window') === '1h' ? '1h' : 'last';
    return answer(route, { ...v, hosts: { ...v.hosts, primary: USAGE_HOST }, window });
  });
  await get('/api/usage/storage', async (route) => {
    count('/api/usage/storage');
    const res = await route.fetch();
    const st = shifted((await res.json()) as StorageView, delta());
    const running_op = measuring ? { op_id: MEASURE_OP_ID, op: 'usage_measure', instance: '_usage', done: 4, total: 11 } : null;
    return answer(route, { ...st, running_op });
  });
  await post('/api/usage/storage/measure', (route) => {
    measuring = true;
    const op: AsyncOp = { op_id: MEASURE_OP_ID, op: 'usage_measure', instance: '_usage', poll: '/api/usage/storage/op' };
    return answer(route, op, 202);
  });
  await get('/api/usage/storage/op', (route) => {
    if (!measuring) return route.fallback();
    count('/api/usage/storage/op');
    return answer(route, measureRecord());
  });

  // Live: the recorded view, now (scanning: the doctor's scan runs too); live-502: once, then a proxy's 502.
  await get('/api/live', async (route) => {
    const n = count('/api/live');
    if (scenario === 'live-502' && n > 1) {
      return route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body>502 Bad Gateway</body></html>', headers: NO_STORE });
    }
    const res = await route.fetch();
    const v = shifted((await res.json()) as LiveView, delta());
    if (scenario === 'scanning') v.ops = [...v.ops, shifted(scanOp, delta())];
    return answer(route, v);
  });
  await get(`/api/instances/nextcloud-family/op`, (route) => {
    if (new URL(route.request().url()).searchParams.get('op_id') !== NC_UPDATE_OP_ID) return route.fallback();
    return answer(route, updateRecord());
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

// ── Shared checks ───────────────────────────────────────────────────

export const READ_ONLY = 'Read-only while impersonating';
export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** The shell is up and the page's heading is drawn. */
export async function openPage(page: Page, path: string, root: string, title: string) {
  await page.goto(new URL(path, HUB_URL).href);
  await expect(page.locator('header').getByText(LONG_PORTAL_NAME)).toBeVisible();
  await expect(page.locator(`${root} h1`)).toHaveText(title);
}

/** A write control: disabled, and described by a "Read-only while impersonating" line. */
export async function expectReadOnly(control: Locator) {
  await expect(control).toBeDisabled();
  const ids = ((await control.getAttribute('aria-describedby')) || '').split(/\s+/).filter(Boolean);
  const reasons = await control
    .page()
    .evaluate((list) => list.map((id) => document.getElementById(id)?.textContent || ''), ids);
  expect(reasons, 'the read-only reason it points at').toContain(READ_ONLY);
}

/**
 * A tap on a donut slice: at the middle of its arc (an SVG path's box
 * centre may be off the ring), with the real mouse, so hover and click
 * both happen as a person's would.
 */
export async function tapSlice(slice: Locator) {
  const { x, y } = await slice.evaluate((el) => {
    const p = el as SVGPathElement;
    p.scrollIntoView({ block: 'center' });
    const mid = p.getPointAtLength(p.getTotalLength() / 2);
    const m = p.getScreenCTM()!;
    return { x: mid.x * m.a + mid.y * m.c + m.e, y: mid.x * m.b + mid.y * m.d + m.f };
  });
  await slice.page().mouse.click(x, y);
}
