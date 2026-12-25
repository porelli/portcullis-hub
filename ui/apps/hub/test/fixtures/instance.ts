/**
 * The instance page's fixtures: the data the approved
 * `instance-overview.html` mockup draws (plan3-apps/content/), as the
 * Hub's API answers it. nextcloud-family is the Overview frame (just set
 * up: the page flash, a running restart, one doctor finding);
 * homeassistant is the notices frame (last enable failed, can't run, a
 * refused Rootless Podman verdict); matrix-synapse is a template that
 * isn't installed and nextcloud-old an id nothing knows.
 */
import type {
  BackupEntry,
  CatalogEntry,
  ContainerStatus,
  DirectoryView,
  DoctorFinding,
  DoctorReport,
  InstanceView,
  OpRecord,
  ServersPage,
  ServerView,
} from '@portcullis/api';
import type { CatalogMap } from '../../lib/apps/model';
import { appsCatalogList, appsDirectory, appsInstances, fixtureInstance } from './apps';

export const FAMILY = 'nextcloud-family';

/** nextcloud-family with its two routers (web, office), its Keycloak client and its setup choices fixed. */
export const familyInstance: InstanceView = {
  ...fixtureInstance(FAMILY),
  hosts: { nextcloud: 'family.example.org', office: 'family-office.example.org' },
  keycloak_clients: [FAMILY],
  setup: { locked: true },
};

export const HA_ERROR = "the template's compose file refers to a missing image.";
export const HA_REASONS = [
  'It needs host networking (network_mode: host) for mDNS discovery.',
  'It binds port 80 inside the container as root.',
];

/** homeassistant: the error state with a refused Rootless Podman verdict. */
export const haInstance: InstanceView = {
  ...fixtureInstance('homeassistant'),
  error: HA_ERROR,
  compat: { runtime: 'podman', status: 'refused', reasons: HA_REASONS },
};

/** GET /api/instances for the page tests. */
export const pageInstances: InstanceView[] = appsInstances.map((i) =>
  i.id === FAMILY ? familyInstance : i.id === 'homeassistant' ? haInstance : i
);

const matrix: CatalogEntry = {
  ...appsCatalogList.find((t) => t.id === 'gitea')!,
  id: 'matrix-synapse',
  template: 'matrix-synapse',
  enabled: false,
  instances: [],
};
matrix.manifest = { ...matrix.manifest, name: 'Matrix Synapse' };

/** The Overview's sign-in notes (manifest.auth.notes_html, as the Hub sanitised them). */
export const FAMILY_NOTES_HTML =
  '<p>People sign in with Portcullis (OpenID Connect). Desktop and phone clients use app passwords, created in Nextcloud under Personal settings → Security.</p>';

/** nextcloud with its host routers, its sign-in notes and a setup choice (the Overview's "Setup choices" fact). */
function withOverview(t: CatalogEntry): CatalogEntry {
  if (t.id !== 'nextcloud') return t;
  return {
    ...t,
    // Its two host routers (the Addresses card's rows).
    host_routers: { nextcloud: 'cloud', office: 'office' },
    manifest: {
      ...t.manifest,
      auth: { ...t.manifest.auth, notes_html: FAMILY_NOTES_HTML },
      settings: { options: [{ key: 'storage', label: 'Storage backend', type: 'enum', setup: true }] },
    },
  };
}

/** GET /api/templates: the Apps list's catalog plus matrix-synapse (not installed). */
export const pageCatalogList: CatalogEntry[] = [...appsCatalogList.map(withOverview), matrix];
export const pageCatalog: CatalogMap = Object.fromEntries(pageCatalogList.map((t) => [t.id, t]));

/** "Restarting · step 1 of 3 · 12 s": started 12 s before now. */
export function restartRunning(now: Date): OpRecord {
  const started = new Date(now.getTime() - 12_000).toISOString();
  return {
    op: 'restart',
    op_id: 'op-restart-1',
    at: started,
    ok: false,
    running: true,
    stoppable: true,
    steps: [
      { key: 'stop', label: 'Stop the containers', state: 'running', started_at: started },
      { key: 'start', label: 'Start the containers', state: 'waiting' },
      { key: 'check', label: 'Check it answers', state: 'waiting' },
    ],
  };
}

/** homeassistant's failed enable (22 Dec 07:41). */
export const haEnableFailed: OpRecord = {
  op: 'enable',
  op_id: 'op-ha-enable',
  at: '2026-12-22T07:41:00Z',
  ok: false,
  error: 'port 8123 is already in use',
  steps: [{ key: 'start', label: 'Start the containers', state: 'failed' }],
  stoppable: false,
};

const finding = (o: Partial<DoctorFinding> & Pick<DoctorFinding, 'fp' | 'title'>): DoctorFinding => ({
  kind: 'restarting',
  severity: 'warning',
  why: '',
  token: 't-' + o.fp,
  ...o,
});

/** GET /api/doctor: one finding for nextcloud-family, a muted one, and one for another app. */
export const pageDoctor: DoctorReport = {
  findings: [
    finding({ fp: 'f1', title: 'the office container keeps restarting', instances: [FAMILY] }),
    finding({
      fp: 'f2',
      title: 'a muted finding',
      instances: [FAMILY],
      muted: { reason: 'known', actor: 'alice', at: '2026-12-20T10:00:00Z' },
    }),
    finding({ fp: 'f3', title: 'gitea is old', instances: ['gitea'] }),
  ],
  counts: { warning: 2 },
  muted: 1,
  scans: [],
};

export const emptyDoctor: DoctorReport = { findings: [], counts: {}, muted: 0, scans: [] };

/** GET /api/templates/status/nextcloud-family: the Overview's containers (4 of 5 running). */
export const familyStatus: ContainerStatus[] = [
  { name: 'pc-nextcloud-family-app-1', service: 'app', state: 'running', status: 'running (healthy)' },
  { name: 'pc-nextcloud-family-db-1', service: 'db', state: 'running', status: 'running (healthy)' },
  { name: 'pc-nextcloud-family-redis-1', service: 'redis', state: 'running', status: 'running' },
  { name: 'pc-nextcloud-family-office-1', service: 'office', state: 'restarting', status: 'restarting (3 times)' },
  { name: 'pc-nextcloud-family-setup-1', service: 'setup', state: 'exited', status: 'exited (0)', job: true, job_state: 'done' },
];

/** The browser's local 22 Dec 2026 at h:m (the cards show local time). */
const localAt = (h: number, m: number) => new Date(2026, 11, 22, h, m).toISOString();

/** nextcloud-family's last operation: enable, ok, 22 Dec 2026, 07:41. */
export const familyEnableOk: OpRecord = {
  op: 'enable',
  op_id: 'op-family-enable',
  at: localAt(7, 41),
  ok: true,
  stoppable: false,
  steps: [
    { key: 'start', label: 'Start the containers', state: 'done' },
    { key: 'check', label: 'Check it answers', state: 'done' },
  ],
};

/** GET /api/instances/nextcloud-family/backups (hub.BackupEntry; newest first). */
export const familyBackups: BackupEntry[] = [
  {
    archive: 'nextcloud-family/2026-12-22T0300.tar.zst',
    instance: FAMILY,
    template: 'nextcloud',
    created_at: localAt(3, 0),
    reason: 'nightly',
    size: 2_400_000_000,
    instance_exists: true,
    in_core: 'not_yet',
  },
  {
    archive: 'nextcloud-family/2026-12-21T0300.tar.zst',
    instance: FAMILY,
    template: 'nextcloud',
    created_at: new Date(2026, 11, 21, 3, 0).toISOString(),
    reason: 'nightly',
    size: 2_300_000_000,
    instance_exists: true,
    in_core: 'offsite',
  },
];

/** GET /api/directory for the page: the Apps list's, plus nextcloud-family's admins group (1). */
export const pageDirectory: DirectoryView = {
  ...appsDirectory,
  groups: [...appsDirectory.groups, { ...appsDirectory.groups.find((g) => g.name === 'users_' + FAMILY)!, name: 'admin_' + FAMILY, members: ['anna'] }],
};

/** A server of GET /api/servers. */
export function server(id: string, name: string, o: Partial<ServerView> = {}): ServerView {
  return {
    id,
    name,
    state: 'ready',
    runtime: 'docker',
    rootless: false,
    arch: 'amd64',
    cpus: 4,
    // 8 GiB (not 8 << 30: a 32-bit shift, 0 in JS).
    mem_bytes: 8 * 2 ** 30,
    disk_total: 1e12,
    disk_free: 4.1e11,
    data_total: 1e12,
    data_free: 4.1e11,
    instances: [],
    kind: id === 'primary' ? '' : 'worker',
    problem: null,
    backup_schedule: { mode: 'off', hour: 0, weekday: 0 },
    ...o,
  };
}

/** GET /api/servers: the primary and one ready worker (the mockup's nas-garage). */
export const pageServers: ServersPage = {
  servers: [server('primary', 'primary'), server('nas-garage', 'nas-garage')],
  fresh_auth: null,
  add_kind: 'worker',
};

/** GET /api/servers with the primary alone. */
export const primaryOnly: ServersPage = { ...pageServers, servers: [server('primary', 'primary')] };
