/**
 * The setup, delete and op sheet suites' scenarios (setup-delete.spec.ts,
 * ops.spec.ts), after the approved setup.html, remove.html and
 * op-panel.html mockups and the sheet's unit fixtures
 * (apps/hub/components/op/test-fixtures.ts: settingUp, setupPortFailed).
 * On top of routeInstance's answers (the shell's polls, the instance page
 * of nextcloud-family, every other write recorded and answered {}), the
 * fixture Hub answers GET /api/instances/defaults from
 * internal/httpapi/testdata/uismoke/next/hub/_api_instances_defaults.json
 * (nextcloud's, for the id nextcloud-team: RECORDED_SETUP, a test checks it
 * agrees); kanboard's defaults and every write are routed here, each in
 * the real handler's shape:
 *
 * - POST /api/instances: 202 with the create op (or, refusals, the n-th
 *   of REFUSALS), and GET /api/instances/<id>/op?op_id= its record;
 * - DELETE /api/instances/nextcloud-family: 202 with the delete op, whose
 *   record runs for two reads, then ends ok without a backup;
 * - POST /api/templates/enable for gitea: an OpError answer (500).
 *
 * Scenarios:
 * - setup-running: the create's record runs, its images mid-pull (Stop offered);
 * - add-instance: the create's record ends ok (Save without starting);
 * - refusals: each POST /api/instances is refused, in REFUSALS' order;
 * - setup-failed: the create failed on a taken host port and was rolled
 *   back (the ports hint); longRecord() makes the hint long, the Output
 *   200 lines and an image ref 140 characters (Review Focus 4);
 * - delete: nextcloud-family is deleted;
 * - delete-retry: nextcloud-family's delete stopped part-way (deleting);
 * - op-error: gitea's Enable answers an OpError;
 * - impersonating: the real session answer, signed in as someone else
 *   (routeInstance's impersonating frame).
 *
 * Nothing leaves the machine (routeApps aborts every non-loopback request).
 */
import type { Page, Request, Route } from '@playwright/test';
import type { AsyncOp, CatalogEntry, InstanceDefaults, InstanceView, ManifestOption, OpRecord, SettingsPanel } from '@portcullis/api';
import { settingUp, setupPortFailed, SETUP_OP_ID, PORT_HINT } from '../apps/hub/components/op/test-fixtures';
import { fixtureInstance } from '../apps/hub/test/fixtures/apps';
import { pageInstances } from '../apps/hub/test/fixtures/instance';
import { familyPanel } from '../apps/hub/test/fixtures/settings';
import { e2eCatalog, type Sent } from './apps-fixtures';
import { FAMILY, routeInstance } from './instance-fixtures';

export type Scenario =
  | 'add-instance'
  | 'refusals'
  | 'setup-running'
  | 'setup-failed'
  | 'delete'
  | 'delete-retry'
  | 'op-error'
  | 'impersonating';

export { FAMILY, PORT_HINT, SETUP_OP_ID };
export const FAMILY_NAME = 'Nextcloud · Family';
/** The id the Add instance flows create (label "Team"). */
export const TEAM = 'nextcloud-team';
export const TEAM_LABEL = 'Team';
export const DELETE_OP_ID = 'op-family-delete';
/** gitea's Enable OpError (the op-panel.html dialog frame, on gitea). */
export const GITEA_ERROR = 'Bind for 0.0.0.0:3000 failed: port is already allocated';
export const GITEA_HINT = 'Port 3000 is used by another app.';
export const OP_ERROR_STATUS = 500;

/** The 140-character image ref, the long hint and the 200-line Output (Review Focus 4). */
export const LONG_IMAGE = 'registry.example.org/' + 'very-long-namespace/'.repeat(5) + 'nextcloud-with-a-very-long-image-name:30.0.4-apache-x';
export const LONG_HINT =
  'Port 9980 is used by another app: ' +
  'pc-some-other-instance-with-a-very-long-name-office-1-listening-on-every-interface-of-this-server'.repeat(2) +
  '. Change the Office port in Settings → Host ports, or stop the other app first, then press Start again.';
export const LONG_OUTPUT = Array.from(
  { length: 200 },
  (_, i) => `line ${i + 1}: Error response from daemon: driver failed programming external connectivity on endpoint pc-nextcloud-team-office-1`
).join('\n');

/** The mockup's four refusals, each placed by its structured field (none: the general slot). */
export const REFUSALS: Array<{ status: number; body: { error: string; field?: string; code?: string }; slot: string }> = [
  { status: 409, body: { error: `instance ${TEAM} already exists: pick another id.`, field: 'id', code: 'taken' }, slot: 'id' },
  { status: 409, body: { error: 'office-team.example.org is used by collabora', field: 'hosts.office', code: 'taken' }, slot: 'hosts' },
  {
    status: 400,
    body: { error: 'setting profile: office needs the “office” host router', field: 'setup.office', code: 'invalid' },
    slot: 'setup:office',
  },
  { status: 409, body: { error: 'the template source is syncing; try again in a minute' }, slot: 'general' },
];

const GiB = 2 ** 30;

const office: ManifestOption = {
  key: 'office',
  label: 'Office suite',
  type: 'enum',
  setup: true,
  default: 'collabora',
  options: [
    { value: 'collabora', label: 'Collabora' },
    { value: 'none', label: 'None' },
  ],
  profile_memory: { collabora: { bytes: GiB, services: ['office'] } },
} as ManifestOption;
const location: ManifestOption = {
  key: 'data_location',
  label: 'Data location',
  type: 'text',
  setup: true,
  fixed_after_start: true,
  default: '/srv/family',
} as ManifestOption;

/** GET /api/templates: the Marketplace's catalog, Nextcloud with setup.html's groups, choices and memory need. */
export const setupCatalog: CatalogEntry[] = e2eCatalog.map((t) =>
  t.id === 'nextcloud'
    ? ({
        ...t,
        manifest: {
          ...t.manifest,
          instances: 'multi',
          auth: { ...t.manifest.auth!, access_group: 'users_nextcloud', admin_group: 'admin_nextcloud', group_admin: true },
          settings: { options: [location, office] },
          resources: { min_memory_mib: 4096 },
        },
      } as CatalogEntry)
    : t
);

/** GET /api/instances/defaults?template=nextcloud&id=nextcloud-team (the recorded file). */
export const e2eDefaults: InstanceDefaults = {
  template: 'nextcloud',
  id: TEAM,
  domain: 'example.org',
  multi: true,
  legacy: false,
  routers: [
    { router: 'office', subdomain: 'office', immutable: false },
    { router: 'web', subdomain: 'cloud', immutable: false },
  ],
  domains: [
    { name: 'example.org', main: true, assignable: true },
    { name: 'family.example.net', main: false, state: 'ready', assignable: true },
  ],
  hosts: { web: 'cloud-team.example.org', office: 'office-team.example.org' },
};

/** kanboard's defaults (routed: the recorded file is nextcloud's). */
const kanboardDefaults: InstanceDefaults = {
  template: 'kanboard',
  id: 'kanboard',
  domain: 'example.org',
  multi: false,
  legacy: false,
  routers: [{ router: 'kanboard', subdomain: 'kanboard', immutable: false }],
  domains: e2eDefaults.domains,
  hosts: { kanboard: 'kanboard.example.org' },
};

/** Each recorded answer (the file under FIXTURES) and the shared fixture it must equal. */
export const RECORDED_SETUP: Record<string, unknown> = {
  '_api_instances_defaults.json': e2eDefaults,
};

/** nextcloud-team once created (stopped). */
export const teamInstance: InstanceView = {
  ...fixtureInstance(FAMILY),
  id: TEAM,
  label: TEAM_LABEL,
  name: 'Nextcloud · Team',
  state: 'created',
  hosts: { web: 'cloud-team.example.org', office: 'office-team.example.org' },
  status: null,
};

/** nextcloud-team's settings: the Office host port (the hint's Open Settings lands on it). */
export const teamPanel: SettingsPanel = {
  ...familyPanel,
  name: 'Nextcloud · Team',
  port_definitions: [
    {
      key: 'OFFICE_PORT',
      label: 'Office',
      description: 'Collabora’s own port.',
      container: 9980,
      protocol: 'tcp',
      default: 9980,
      bind: '0.0.0.0',
      required: false,
      service: 'office',
      network_mode_host: false,
      range: '',
      lan_only: false,
    },
  ],
  ports: {},
};

/** The create of instance id: running (images mid-pull), ok, or failed on the port (long: Review Focus 4). */
function createRecord(id: string, state: 'running' | 'ok' | 'failed', long: boolean): OpRecord {
  if (state === 'running') return settingUp();
  if (state === 'ok') {
    return {
      ...settingUp(),
      running: false,
      stoppable: false,
      ok: true,
      result: { instance: id },
      steps: settingUp().steps!.map((s) => ({ ...s, state: 'done', percent: undefined, images: undefined })),
    };
  }
  const failed = setupPortFailed();
  if (!long) return failed;
  return {
    ...failed,
    hint: LONG_HINT,
    output: LONG_OUTPUT,
    steps: failed.steps!.map((s) =>
      s.key === 'enable:images'
        ? { ...s, state: 'failed', images: [{ ref: LONG_IMAGE, state: 'failed', done: 0, total: 0, sized: false }] }
        : s
    ),
  };
}

/** The delete's record: running (backup skipped, containers going), then ok without a backup. */
function deleteRecord(ended: boolean): OpRecord {
  const step = (key: string, label: string, state: string) => ({ key, label, state }) as NonNullable<OpRecord['steps']>[number];
  return {
    op: 'delete',
    op_id: DELETE_OP_ID,
    at: new Date().toISOString(),
    ok: ended,
    running: !ended,
    stoppable: false,
    actor: 'admin@example.org',
    steps: [
      step('down', 'Removing the containers and volumes', ended ? 'done' : 'running'),
      step('keycloak', 'Removing the Keycloak clients and access role', ended ? 'done' : 'waiting'),
      step('groups', 'Deleting its groups', ended ? 'done' : 'waiting'),
    ],
    ...(ended
      ? {
          result: { no_backup: 'true' },
          warnings: ['Group users_nextcloud-family is kept: the policy of paperless uses it.'],
        }
      : {}),
  };
}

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

export interface SetupRoutes {
  /** Every write: routeInstance's, then the ones answered here (each in order). */
  readonly sent: Sent[];
  /** How many POST /api/instances were sent. */
  creates(): number;
  /** setup-failed: from now on the create's record carries LONG_HINT, LONG_OUTPUT and LONG_IMAGE. */
  longRecord(): void;
}

/** Routes one scenario on the page. */
export async function routeSetup(page: Page, scenario: Scenario): Promise<SetupRoutes> {
  const inst = await routeInstance(
    page,
    scenario === 'impersonating' ? 'impersonating' : scenario === 'delete-retry' ? 'deleting' : 'running'
  );
  const sent: Sent[] = [];
  const record = (r: Request) => sent.push({ method: r.method(), path: new URL(r.url()).pathname, body: body(r) });
  const answer = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json, headers: NO_STORE });
  const get = (p: string | RegExp, json: () => unknown) =>
    page.route(on(p), (route) => (route.request().method() === 'GET' ? answer(route, json()) : route.fallback()));

  let created = '';
  let creates = 0;
  let long = false;
  let deleteReads = 0;
  let deleted = false;
  const base: InstanceView[] =
    scenario === 'delete-retry' ? pageInstances.map((i) => (i.id === FAMILY ? { ...i, state: 'deleting' } : i)) : pageInstances;
  // routeInstance's impersonating list stays as it is.
  if (scenario !== 'impersonating') {
    await get('/api/instances', () => {
      let list = base;
      if (created === TEAM) list = [...list, teamInstance];
      if (deleted) list = list.filter((i) => i.id !== FAMILY);
      return list;
    });
  }
  await get('/api/templates', () => setupCatalog);

  // The defaults: the recorded file for nextcloud, kanboard's here.
  await page.route(on('/api/instances/defaults'), (route) => {
    const r = route.request();
    if (r.method() !== 'GET') return route.fallback();
    if (new URL(r.url()).searchParams.get('template') === 'kanboard') return answer(route, kanboardDefaults);
    return route.continue();
  });

  // The create.
  await page.route(on('/api/instances'), (route) => {
    const r = route.request();
    if (r.method() !== 'POST') return route.fallback();
    record(r);
    const n = creates++;
    if (scenario === 'refusals') {
      const ref = REFUSALS[Math.min(n, REFUSALS.length - 1)]!;
      return answer(route, ref.body, ref.status);
    }
    const id = String((body(r) as { id?: string } | null)?.id || '');
    created = id;
    const op: AsyncOp = { op_id: SETUP_OP_ID, op: 'create', instance: id, poll: `/api/instances/${id}/op?op_id=${SETUP_OP_ID}` };
    return answer(route, op, 202);
  });
  const state = scenario === 'add-instance' ? 'ok' : scenario === 'setup-failed' ? 'failed' : 'running';
  for (const id of ['kanboard', TEAM]) {
    await page.route(on(`/api/instances/${id}/op`), (route) => {
      const r = route.request();
      // ?op_id= is the sheet's poll; no op_id is OpThen's read of the current
      // record THEN_MS after the end: the same operation, so no "then" line
      // (unanswered, a slow run met the fixture Hub's 404).
      const opId = new URL(r.url()).searchParams.get('op_id');
      if (r.method() !== 'GET' || (opId !== null && opId !== SETUP_OP_ID)) return route.fallback();
      return answer(route, createRecord(id, state, long));
    });
  }

  // nextcloud-team's page, once created: its reads (the Settings tab's Host ports).
  await get(`/api/instances/${TEAM}/settings`, () => teamPanel);
  await get(`/api/instances/${TEAM}/signin`, () => ({
    instance: TEAM,
    name: 'Nextcloud · Team',
    takes_template: false,
    template: '',
    inherits: false,
    default: 'standard',
    choices: [],
    blocked: [],
  }));
  await get(`/api/templates/lastop/${TEAM}`, () => null);
  await get(`/api/templates/status/${TEAM}`, () => []);
  await get(`/api/instances/${TEAM}/backups`, () => []);

  // The delete.
  await page.route(on(`/api/instances/${FAMILY}`), (route) => {
    const r = route.request();
    if (r.method() !== 'DELETE') return route.fallback();
    record(r);
    const op: AsyncOp = { op_id: DELETE_OP_ID, op: 'delete', instance: FAMILY, poll: `/api/instances/${FAMILY}/op?op_id=${DELETE_OP_ID}` };
    return answer(route, op, 202);
  });
  await page.route(on(`/api/instances/${FAMILY}/op`), (route) => {
    const r = route.request();
    if (r.method() !== 'GET' || new URL(r.url()).searchParams.get('op_id') !== DELETE_OP_ID) return route.fallback();
    const ended = ++deleteReads > 2;
    if (ended) deleted = true;
    return answer(route, deleteRecord(ended));
  });

  // gitea's Enable: an OpError (its settings first, for the LAN-only check: no port).
  await get('/api/instances/gitea/settings', () => ({ port_definitions: [], ports: {} }));
  await page.route(on('/api/templates/enable'), (route) => {
    const r = route.request();
    if (r.method() !== 'POST' || (body(r) as { id?: string } | null)?.id !== 'gitea' || scenario !== 'op-error') {
      return route.fallback();
    }
    record(r);
    return answer(
      route,
      {
        error: GITEA_ERROR,
        op: 'enable',
        output: 'Error response from daemon: driver failed programming external connectivity on endpoint pc-gitea-gitea-1',
        hint: GITEA_HINT,
        hint_action: 'ports',
        rolled_back: false,
      },
      OP_ERROR_STATUS
    );
  });

  return {
    get sent() {
      return [...inst.sent, ...sent];
    },
    creates: () => creates,
    longRecord() {
      long = true;
    },
  };
}
