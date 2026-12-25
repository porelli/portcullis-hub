/**
 * The Settings and Expert suites' scenarios (settings-tab.spec.ts,
 * expert.spec.ts), after the approved instance-settings.html and
 * expert.html mockups and the tabs' unit fixtures
 * (apps/hub/test/fixtures/settings.ts and expert.ts). The fixture Hub
 * answers the static GETs from internal/httpapi/testdata/uismoke/next/hub/
 * (RECORDED_SETTINGS below, a test checks they agree with the shared
 * fixtures): samba's settings panel and sign-in choices (the records
 * frame: Samba · Shares; its page's last operation, none, and its one
 * container), nextcloud-family's panel, sign-in choices, env rows and
 * compose layers, and the shared folders. On top of
 * routeInstance's answers (the page, the shell's polls, every other write
 * recorded and answered {}), the writes are answered here, each in the
 * real handler's shape:
 *
 * - POST …/settings/preview: a preview (effect reload);
 * - PUT …/settings: saved (SaveResult);
 * - POST …/settings/records/shares: the empty record cccccccc, rev r2;
 * - POST …/settings/retry: a delivery report;
 * - PUT / DELETE …/env/<name>: {row, effect: restart};
 * - PUT /api/templates/compose/<id>: {restart_required, status};
 * - POST /api/templates/restart/<id>: 202 with the operation, and
 *   GET …/op?op_id= its running record (the progress sheet);
 * - POST /api/templates/exec/<id>: {output, exitCode}.
 *
 * Scenarios:
 * - samba, nextcloud: as recorded;
 * - conflict: the save answers 409 (the shares changed elsewhere, the
 *   Hub's records_save.go words), and from then on the panel has a fourth
 *   share added elsewhere (rev r2): Reload shows it (Review Focus 1);
 * - impersonating: the real session answer, signed in as someone else
 *   (Review Focus 6).
 */
import type { Page, Request, Route } from '@playwright/test';
import type {
  AsyncOp,
  ContainerStatus,
  DeliveryReport,
  EnvChange,
  ExecResult,
  FolderView,
  InstanceSignIn,
  OpRecord,
  OverrideSaved,
  RecordAdded,
  SaveResult,
  SettingsPanel,
} from '@portcullis/api';
import { familyCompose, familyEnv } from '../apps/hub/test/fixtures/expert';
import { FAMILY_SETTINGS, familyPanel, familySignIn, previewOf, sambaPanel } from '../apps/hub/test/fixtures/settings';
import type { Sent } from './apps-fixtures';
import { FAMILY_PHOTOS, MEDIA, SCANS } from './hub-settings-storage-fixtures';
import { routeInstance } from './instance-fixtures';

export type Scenario = 'samba' | 'nextcloud' | 'conflict' | 'impersonating';

export const SAMBA = 'samba';
export const SAMBA_NAME = 'Samba';
export const FAMILY = FAMILY_SETTINGS;
export const FAMILY_NAME = 'Nextcloud · Family';
/** The record POST …/settings/records/shares stores (8 characters of [a-z2-7], as the Hub draws them). */
export const NEW_SHARE = 'cccccccc';
/** The share added elsewhere (conflict). */
export const ELSEWHERE_SHARE = 'dddddddd';
export const STALE_REFUSAL = 'the shares changed since you opened the panel: reload it';
export const RESTART_OP_ID = 'op-family-restart-e2e';
export const SHELL_OUTPUT = 'Linux family-app 6.8.0 x86_64\n<b>not bold</b>';

/** GET /api/instances/samba/settings: the records frame under the Apps list's samba (its name). */
export const e2eSambaPanel: SettingsPanel = { ...sambaPanel, name: SAMBA_NAME };

/** GET /api/instances/samba/signin: samba takes no sign-in template (the Hub's InstanceSignIn for one). */
export const e2eSambaSignIn: InstanceSignIn = {
  instance: SAMBA,
  name: SAMBA_NAME,
  takes_template: false,
  template: '',
  inherits: false,
  default: 'standard',
  choices: [],
  blocked: [],
};

/** GET /api/templates/status/samba: its one container (the Apps list's samba runs 1 of 1). */
export const e2eSambaStatus: ContainerStatus[] = [
  { name: 'pc-samba-samba-1', service: 'samba', state: 'running', status: 'running (healthy)' },
];

const folder = (id: string, name: string, path: string): FolderView => ({
  id,
  name,
  path,
  server: '',
  description: '',
  gid: 10100,
  adopted: false,
  uses: [],
});

/**
 * GET /api/folders: the shares' folders (photos, docs), as the editors'
 * unit tests have them, then the Doctor's facts line's (Plan 5:
 * family-photos, family-media; plan5-fixtures.ts), then Plan 7c's
 * Storage folders (hub-settings-storage-fixtures.ts: family-photos with
 * its uses and last apply, media, scans).
 */
export const e2eFolders = {
  folders: [
    folder('photos', 'Photos', '/srv/photos'),
    folder('docs', 'Paperwork', '/srv/docs'),
    { ...folder('family-photos', 'Family photos', '/srv/family-photos'), ...FAMILY_PHOTOS },
    folder('family-media', 'Family media', '/srv/family-media'),
    MEDIA,
    SCANS,
  ],
};

/** Each recorded answer (the file under FIXTURES) and the shared fixture it must equal. */
export const RECORDED_SETTINGS: Record<string, unknown> = {
  [`_api_instances_${SAMBA}_settings.json`]: e2eSambaPanel,
  [`_api_instances_${SAMBA}_signin.json`]: e2eSambaSignIn,
  // samba's page reads its last operation (none yet) and, on Overview, its one container.
  [`_api_templates_lastop_${SAMBA}.json`]: null,
  [`_api_templates_status_${SAMBA}.json`]: e2eSambaStatus,
  [`_api_instances_${FAMILY}_settings.json`]: familyPanel,
  [`_api_instances_${FAMILY}_signin.json`]: familySignIn,
  [`_api_instances_${FAMILY}_env.json`]: familyEnv,
  [`_api_templates_compose_${FAMILY}.json`]: familyCompose,
  '_api_folders.json': e2eFolders,
};

/** The conflict's panel after the save was refused: a fourth share added elsewhere (rev r2). */
export const elsewherePanel: SettingsPanel = {
  ...e2eSambaPanel,
  records: {
    shares: {
      rev: 'r2',
      items: [
        ...e2eSambaPanel.records.shares!.items,
        {
          id: ELSEWHERE_SHARE,
          position: 4,
          title: 'Holiday videos',
          served: true,
          secrets: {},
          mounts: { folder: `/shares/${ELSEWHERE_SHARE}` },
          values: { name: 'Holiday videos', folder: 'folder:photos', readers: ['family_adults'] },
          group_ids: { readers: { family_adults: 3 } },
        },
      ],
    },
  },
};

/** The restart's running record (the progress sheet). */
export function restartRecord(now: Date): OpRecord {
  const started = new Date(now.getTime() - 2_000).toISOString();
  return {
    op: 'restart',
    op_id: RESTART_OP_ID,
    at: started,
    ok: false,
    running: true,
    stoppable: true,
    steps: [
      { key: 'stop', label: 'Stop the containers', state: 'running', started_at: started },
      { key: 'start', label: 'Start the containers', state: 'waiting' },
    ],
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

export interface SettingsRoutes {
  /** Every write: routeInstance's, then the ones answered here (each in order). */
  readonly sent: Sent[];
  /** How many times GET …/settings of id was read. */
  panelReads(id: string): number;
}

/** Routes one scenario on the page. */
export async function routeSettings(page: Page, scenario: Scenario): Promise<SettingsRoutes> {
  const inst = await routeInstance(page, scenario === 'impersonating' ? 'impersonating' : 'running');
  const sent: Sent[] = [];
  const record = (r: Request) => sent.push({ method: r.method(), path: new URL(r.url()).pathname, body: body(r) });
  const reads: Record<string, number> = {};
  let refused = false;
  const answer = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json, headers: NO_STORE });

  // The panels: from the recorded files (route.continue goes past routeApps'
  // own samba panel to the fixture Hub), the conflict's after its refusal.
  for (const id of [SAMBA, FAMILY]) {
    await page.route(on(`/api/instances/${id}/settings`), (route) => {
      const r = route.request();
      if (r.method() === 'GET') {
        reads[id] = (reads[id] ?? 0) + 1;
        if (scenario === 'conflict' && id === SAMBA && refused) return answer(route, elsewherePanel);
        return route.continue();
      }
      if (r.method() !== 'PUT') return route.fallback();
      record(r);
      if (scenario === 'conflict') {
        refused = true;
        return answer(route, { error: STALE_REFUSAL, field: 'settings.shares', code: 'stale' }, 409);
      }
      const b = (body(r) || {}) as { settings?: Record<string, unknown> };
      const res: SaveResult = { effect: 'reload', changed: Object.keys(b.settings || {}), warnings: [] };
      return answer(route, res);
    });
    await page.route(on(`/api/instances/${id}/settings/preview`), (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      return answer(route, previewOf({ effect: 'reload' }));
    });
    await page.route(on(`/api/instances/${id}/settings/retry`), (route) => {
      const r = route.request();
      if (r.method() !== 'POST') return route.fallback();
      record(r);
      const rep: DeliveryReport = { instance: id, units: [] };
      return answer(route, rep);
    });
  }
  await page.route(on(`/api/instances/${SAMBA}/settings/records/shares`), (route) => {
    const r = route.request();
    if (r.method() !== 'POST') return route.fallback();
    record(r);
    const res: RecordAdded = { id: NEW_SHARE, rev: 'r2' };
    return answer(route, res);
  });

  // The Expert tab's writes.
  await page.route(on(new RegExp(`^/api/instances/${FAMILY}/env/[^/]+$`)), (route) => {
    const r = route.request();
    if (r.method() !== 'PUT' && r.method() !== 'DELETE') return route.fallback();
    record(r);
    const name = decodeURIComponent(new URL(r.url()).pathname.split('/').pop()!);
    const value = r.method() === 'PUT' ? ((body(r) as { value: string }).value ?? '') : '';
    const res: EnvChange = {
      row:
        r.method() === 'PUT'
          ? { name, default: '', source: 'custom', value, overridden: true, hub_set: false, secret: false }
          : null,
      effect: 'restart',
    };
    return answer(route, res);
  });
  await page.route(on(`/api/templates/compose/${FAMILY}`), (route) => {
    const r = route.request();
    if (r.method() !== 'PUT') return route.fallback();
    record(r);
    const res: OverrideSaved = { restart_required: true, status: 'saved' };
    return answer(route, res);
  });
  await page.route(on(`/api/templates/restart/${FAMILY}`), (route) => {
    const r = route.request();
    if (r.method() !== 'POST') return route.fallback();
    record(r);
    const op: AsyncOp = {
      op_id: RESTART_OP_ID,
      op: 'restart',
      instance: FAMILY,
      poll: `/api/instances/${FAMILY}/op?op_id=${RESTART_OP_ID}`,
    };
    return answer(route, op, 202);
  });
  await page.route(on(`/api/instances/${FAMILY}/op`), (route) => {
    const r = route.request();
    if (r.method() !== 'GET' || new URL(r.url()).searchParams.get('op_id') !== RESTART_OP_ID) return route.fallback();
    return answer(route, restartRecord(new Date()));
  });
  await page.route(on(`/api/templates/exec/${FAMILY}`), (route) => {
    const r = route.request();
    if (r.method() !== 'POST') return route.fallback();
    record(r);
    const res: ExecResult = { output: SHELL_OUTPUT, exitCode: 0 };
    return answer(route, res);
  });

  return {
    get sent() {
      return [...inst.sent, ...sent];
    },
    panelReads: (id) => reads[id] ?? 0,
  };
}
