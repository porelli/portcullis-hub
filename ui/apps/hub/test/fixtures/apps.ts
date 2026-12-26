/**
 * The Apps list fixtures: the data the approved `apps.html` mockup draws
 * (plan3-apps/content/apps.html), as the Hub's API answers it. Shared by
 * the Apps model, list, Marketplace and e2e tests (Plan 3a Tasks 5, 6, 7
 * and 11).
 *
 * The mockup draws ten instance rows of nine apps; the eleventh instance
 * is `ghost`, an instance of a template the catalog doesn't know (Review
 * Focus 1), on a server whose containers can't be read: its status is
 * null with a status_error (Review Focus 2).
 */
import type {
  Bypass,
  CatalogEntry,
  DirectoryGroup,
  DirectoryUser,
  DirectoryView,
  DriftReport,
  InstanceStatus,
  InstanceView,
  MissingGroups,
  OpRecord,
  OpSummary,
  UserSweepStatus,
} from '@portcullis/api';
import type { CatalogMap } from '../../lib/apps/model';

const AT = '2026-12-22T10:00:00Z';
const ZERO = '0001-01-01T00:00:00Z';

function inst(id: string, template: string, o: Partial<InstanceView> & { state: InstanceView['state'] }): InstanceView {
  return {
    id,
    template,
    default: id === template,
    hosts: {},
    access_group: 'users_' + id,
    admin_group: 'admin_' + id,
    keycloak_clients: [],
    project: 'pc-' + id,
    label: '',
    name: '',
    groups_mode: 'new',
    setup: { locked: false },
    server: '',
    bypass: [],
    status: null,
    ...o,
  };
}

const st = (running: number, total: number, job: InstanceStatus['job'] = ''): InstanceStatus => ({
  running,
  total,
  job,
});

/** immich's bypass: two public paths (the mockup's open details). */
export const immichBypass: Bypass = {
  kind: 'public_paths',
  hosts: ['photos.example.org'],
  paths: [
    { path: '/share/', match: 'prefix' },
    { path: '/api/shared-link/', match: 'prefix' },
  ],
  tier: 'default',
  reason: "Shared albums open without signing in (the app checks the link's key and password).",
  note: 'Family album links for grandparents',
};

export const sambaBypass: Bypass = {
  kind: 'open_host',
  hosts: ['samba.example.org'],
  paths: [],
  tier: 'protected@file',
  vpn_only: true,
  reason: 'SMB clients sign in with their own SMB password, not a browser certificate.',
};

export const vaultwardenBypass: Bypass = {
  kind: 'weak_tls',
  hosts: ['vault.example.org'],
  paths: [],
  tier: 'public@file',
  reason: 'The Bitwarden apps and browser extensions have no client certificate.',
};

/** GET /api/instances: the mockup's instances, plus ghost. */
export const appsInstances: InstanceView[] = [
  inst('gitea', 'gitea', {
    state: 'disabled',
    hosts: { gitea: 'git.example.org' },
    label: 'Gitea',
    name: 'Gitea',
  }),
  inst('homeassistant', 'homeassistant', {
    state: 'error',
    hosts: { homeassistant: 'home.example.org' },
    label: 'Home Assistant',
    name: 'Home Assistant',
  }),
  inst('immich', 'immich', {
    state: 'enabled',
    hosts: { immich: 'photos.example.org' },
    label: 'Immich',
    name: 'Immich',
    bypass: [immichBypass],
    status: st(4, 4),
  }),
  inst('jellyfin', 'jellyfin', {
    state: 'enabled',
    hosts: { jellyfin: 'tv.example.org' },
    label: 'Jellyfin',
    name: 'Jellyfin',
    status: st(1, 4),
  }),
  inst('nextcloud-family', 'nextcloud', {
    state: 'enabled',
    hosts: { nextcloud: 'family.example.org' },
    label: 'Family',
    name: 'Nextcloud · Family',
    status: st(4, 5),
  }),
  inst('nextcloud', 'nextcloud', {
    state: 'enabled',
    hosts: { nextcloud: 'cloud.example.org', office: 'office.example.org' },
    label: 'Home',
    name: 'Nextcloud · Home',
    status: st(5, 5, 'done'),
  }),
  inst('paperless', 'paperless', {
    state: 'restoring',
    hosts: { paperless: 'docs.example.org' },
    label: 'Paperless-ngx',
    name: 'Paperless-ngx',
  }),
  inst('samba', 'samba', {
    state: 'enabled',
    label: 'Samba',
    name: 'Samba',
    bypass: [sambaBypass],
    status: st(1, 1),
  }),
  inst('stalwart', 'stalwart', {
    state: 'enabled',
    hosts: { stalwart: 'mail.example.org' },
    access_group: '',
    admin_group: '',
    label: 'Stalwart',
    name: 'Stalwart',
    status: st(1, 1),
  }),
  inst('vaultwarden', 'vaultwarden', {
    state: 'created',
    hosts: { vaultwarden: 'vault.example.org' },
    label: 'Vaultwarden',
    name: 'Vaultwarden',
    bypass: [vaultwardenBypass],
  }),
  inst('ghost', 'ghost', {
    state: 'enabled',
    server: 'worker-1',
    label: 'ghost',
    name: 'ghost',
    status_error: "server worker-1 can't be reached: dial tcp 10.0.0.2:2376: i/o timeout",
  }),
];

/** One of appsInstances by id (throws for an unknown id). */
export function fixtureInstance(id: string): InstanceView {
  const i = appsInstances.find((x) => x.id === id);
  if (!i) throw new Error('no fixture instance ' + id);
  return i;
}

function entry(
  id: string,
  name: string,
  instances: string[],
  o: { multi?: boolean; mail?: boolean } = {}
): CatalogEntry {
  return {
    id,
    template: id,
    source: 'portcullis-templates',
    manifest: {
      name,
      description: name + ' on your server.',
      instances: o.multi ? 'multi' : 'single',
      icon: '',
      category: 'productivity',
      tags: [],
      auth: {
        method: 'forward-auth',
        sso: null,
        group_access: true,
        group_admin: false,
        access_group: 'users_' + id,
        admin_group: '',
        notes: '',
      },
      ports: [],
      env: [],
      keycloak_clients: [],
      config_files: [],
      urls: [],
    },
    enabled: instances.length > 0,
    mail_provider: !!o.mail,
    subdomains: [id],
    host_routers: null,
    host_form: '',
    hosts: null,
    instances,
    category_label: 'Productivity',
    category_rank: 1,
    routerless: false,
  };
}

/** GET /api/templates (a list; the model keys it by id). ghost is not in it. */
export const appsCatalogList: CatalogEntry[] = [
  entry('gitea', 'Gitea', ['gitea']),
  entry('homeassistant', 'Home Assistant', ['homeassistant']),
  entry('immich', 'Immich', ['immich']),
  entry('jellyfin', 'Jellyfin', ['jellyfin']),
  entry('nextcloud', 'Nextcloud', ['nextcloud', 'nextcloud-family'], { multi: true }),
  entry('paperless', 'Paperless-ngx', ['paperless']),
  entry('samba', 'Samba', ['samba'], { multi: true }),
  entry('stalwart', 'Stalwart', ['stalwart'], { mail: true }),
  entry('vaultwarden', 'Vaultwarden', ['vaultwarden']),
];

export const appsCatalog: CatalogMap = Object.fromEntries(appsCatalogList.map((t) => [t.id, t]));

/** GET /api/drift: gitea's and homeassistant's drift items. */
export const appsDrift: DriftReport = {
  checked_at: AT,
  items: [
    {
      id: 'gitea',
      kind: 'running_disabled',
      message: 'disabled, but its containers are running',
      running: 2,
      total: 3,
      template_exists: true,
      actions: ['stop', 'adopt'],
    },
    {
      id: 'homeassistant',
      kind: 'enabled_not_running',
      message: 'enabled, but not running',
      running: 0,
      total: 2,
      template_exists: true,
      actions: ['start', 'disable'],
    },
  ],
};

/** GET /api/instances/missing-groups: homeassistant's users group. */
export const appsMissingGroups: MissingGroups = {
  instances: [{ instance: 'homeassistant', creatable: ['users_homeassistant'] }],
};

function summary(op: string, o: Partial<OpSummary> = {}): OpSummary {
  return { op, op_id: op + '-1', running: false, stopping: false, stoppable: false, ok: true, at: AT, ...o };
}

/** GET /api/instances/ops: homeassistant's enable failed, jellyfin's runs. */
export const appsOps: Record<string, OpSummary> = {
  homeassistant: summary('enable', { op_id: 'op-ha', ok: false }),
  jellyfin: summary('enable', { op_id: 'op-jf', running: true, stoppable: true }),
  immich: summary('restart', { op_id: 'op-im' }),
};

/** jellyfin's running enable: step 2 of 4. */
export const jellyfinEnableRecord: OpRecord = {
  op: 'enable',
  op_id: 'op-jf',
  at: AT,
  ok: false,
  running: true,
  stoppable: true,
  steps: [
    { key: 'check', label: 'Check the settings', state: 'done' },
    { key: 'pull', label: 'Download the images', state: 'running', percent: 40 },
    { key: 'start', label: 'Start the containers', state: 'waiting' },
    { key: 'verify', label: 'Check it answers', state: 'waiting' },
  ],
};

/** GET /api/keycloak/user-sweep: running fine (no banner). */
export const appsUserSweep: UserSweepStatus = {
  paused: false,
  paused_at: ZERO,
  skipped_since: ZERO,
  last_ok_count: 9,
  last_ok_at: AT,
  last_run_at: AT,
  resumed_at: ZERO,
  configured: true,
};

function user(username: string, display_name: string): DirectoryUser {
  return {
    username,
    email: username + '@example.org',
    email_verified: true,
    display_name,
    created: AT,
    groups: [],
    memberships: [],
    can: {
      edit: false,
      mark_verified: false,
      delete: false,
      add_to_group: false,
      invite: false,
      sign_in: false,
      apps: false,
      history: false,
    },
  };
}

function group(name: string, members: string[]): DirectoryGroup {
  return { name, created: AT, members, used_by: [], rule_allowed: true, rule: null, exceptions: [], expiry: {} };
}

export const appsUsers: DirectoryUser[] = [
  user('anna', 'Anna Bianchi'),
  user('lea', 'Lea Müller'),
  user('mrossi', 'Marco Rossi'),
  user('tom', 'Tom Baker'),
  user('ugo', 'Ugo Conti'),
  user('zoe', ''),
  user('bruno', 'Bruno Neri'),
  user('carla', 'Carla Verdi'),
  user('dario', 'Dario Galli'),
];

const nine = appsUsers.map((u) => u.username);

/** GET /api/directory (the admin view): the users groups' members. */
export const appsDirectory: DirectoryView = {
  available: true,
  me: 'admin',
  service_user: 'portcullis',
  users: appsUsers,
  groups: [
    group('users_gitea', ['zoe', 'tom', 'mrossi', 'lea', 'ugo', 'anna']),
    group('users_immich', nine.slice(0, 5)),
    group('users_jellyfin', nine.slice(0, 8)),
    group('users_nextcloud-family', nine.slice(0, 4)),
    group('users_nextcloud', nine),
    group('users_paperless', nine.slice(0, 2)),
    group('users_samba', nine.slice(0, 7)),
    group('users_vaultwarden', nine),
  ],
  suggestions: [],
  fields: [],
  invites_available: true,
  password_on: true,
  authenticator_on: false,
  admin: true,
  perms: [],
  permissions: {},
  cycles: [],
};
