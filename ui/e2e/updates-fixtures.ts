/**
 * The Updates suite's scenarios (updates.spec.ts). The fixture Hub answers
 * the static GETs (internal/httpapi/testdata/uismoke/next/hub/:
 * _api_updates.json, _api_settings_updates.json, firefly-iii's,
 * nextcloud's and gitea's previews, firefly-iii's running op), after the
 * Plan 2 mockups. What changes during a test, or answers a write, is routed here:
 *
 * - immich's Update (updates-list.html → instance-update.html): its fresh
 *   preview, the POST {plan_hash} (202), its running op record, Stop (202,
 *   stopping), and the list showing immich updating once it started;
 * - wikijs's refused preview (major-confirm.html "refused"): its database
 *   major must be upgraded first;
 * - Upgrade all databases… (major-confirm.html#db): the preview with the
 *   typed line and a fresh-auth client whose authorize URL answers with a
 *   redirect to the Hub's redirect URI (?code&state), where the real
 *   /freshauth-callback.js posts the code to the opener; then the POST
 *   with the proof (202);
 * - impersonating: the real session answer, signed in as someone else;
 * - op-pulling: the ops' pull steps carry their images (OpStep.images):
 *   immich's three (one at 312 of 690 MB, one done, one waiting), and
 *   firefly-iii's, one with a 140-character digest ref (LONG_REF);
 * - running-batch / ended-batch (batch.html): the list of the unit tests'
 *   batchRunningList / batchEndedList, and the batch apps' own records
 *   (their archives are the backups taken).
 *
 * Nothing leaves the machine: every non-loopback request of the context
 * (the fresh-auth popup's too) is answered here or aborted. No fixture
 * holds a real secret: the fresh-auth code is a fixed placeholder.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page, Request, Route } from '@playwright/test';
import type { AsyncOp, DBBatchPreview, ImagePull, OpRecord, OpStep, UpdatePreview, UpdatesList } from '@portcullis/api';
import { failedAfterSwitch, running } from '../apps/hub/components/op/test-fixtures';
import { BATCH_OPS, batchEndedList, batchRunningList, childRecord } from '../apps/hub/components/updates/test-fixtures';
import { HUB_URL, REPO_ROOT } from './fixtures-hub';

/** nextcloud's logo (its catalog entry has logo_url): the instance page's header draws it. */
const LOGO = resolve(REPO_ROOT, 'internal/httpapi/testdata/uismoke/next/hub/_api_catalog_nextcloud_logo.svg');

export type Scenario = 'idle' | 'impersonating' | 'op-pulling' | 'running-batch' | 'ended-batch';

export const IMMICH_OP_ID = '1a2b3c4d5e6f7a8b';
export const IMMICH_PLAN = 'plan-2b4c91d0';
export const FIREFLY_OP_ID = 'aa11bb22cc33dd44';
export const WIKIJS_REFUSAL = 'the database db (PostgreSQL 16 → 18) must be upgraded first';
export const DB_PHRASE = 'upgrade the databases of 2 apps';
export const DB_PLAN = 'dbplan-7a1c';
/** The fresh-auth popup's code: a fixed placeholder, never a real one. */
export const FRESH_CODE = 'e2e-fresh-auth-code';
export const AUTHORIZE_URL = 'https://auth.example.org/realms/portcullis/protocol/openid-connect/auth';
export const FRESH_CLIENT = 'hub-fresh-auth';

/** A write the suite answered: its method, path and JSON body. */
export type Sent = { method: string; path: string; body: unknown };

export interface UpdatesRoutes {
  /** Every POST/PUT routed here, in order. */
  sent: Sent[];
  /** The fresh-auth authorize URLs the popup opened. */
  authorizes: URL[];
  /** How many times immich's and wikijs's previews were read. */
  previewReads: Record<string, number>;
}

const at = (hhmm: string) => `2026-12-22T${hhmm}Z`;
const waiting = (key: string, label: string): OpStep => ({ key, label, state: 'waiting' });

const immichChanges = [
  {
    service: 'server',
    change: 'minor',
    from: 'ghcr.io/immich-app/immich-server:v2.3.1',
    to: 'ghcr.io/immich-app/immich-server:v2.4.0',
  },
  {
    service: 'machine-learning',
    change: 'minor',
    from: 'ghcr.io/immich-app/immich-machine-learning:v2.3.1',
    to: 'ghcr.io/immich-app/immich-machine-learning:v2.4.0',
  },
];

function preview(instance: string, over: Partial<UpdatePreview>): UpdatePreview {
  return {
    instance,
    template: instance,
    enabled: true,
    mode: 'auto_minor',
    status: 'available',
    automatic: false,
    current: { images: {} },
    changes: [],
    databases: [],
    shared_files_mixed: false,
    plan_hash: '',
    refusals: [],
    steps: [],
    dropped_settings: [],
    ...over,
  };
}

/** immich's fresh preview: a minor update the window would apply. */
export const immichPreview = preview('immich', {
  kind: 'minor',
  automatic: true,
  since: at('14:02:00'),
  current: {
    commit: '7d1f0c2a9e8b4c3d2e1f0a9b8c7d6e5f4a3b2c1d',
    recorded_at: '2026-12-01T03:30:00Z',
    images: {
      server: 'ghcr.io/immich-app/immich-server:v2.3.1',
      'machine-learning': 'ghcr.io/immich-app/immich-machine-learning:v2.3.1',
    },
  },
  target: {
    commit: '2b4c91d0e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0',
    images: {
      server: 'ghcr.io/immich-app/immich-server:v2.4.0',
      'machine-learning': 'ghcr.io/immich-app/immich-machine-learning:v2.4.0',
    },
  },
  changes: immichChanges,
  plan_hash: IMMICH_PLAN,
});

/**
 * wikijs's fresh preview: its app update waits for the database major
 * (db 16 → 18), so the start is refused (the drawn "refused" card).
 */
export const wikijsPreview = preview('wikijs', {
  mode: 'auto_all',
  kind: 'major',
  current: { commit: '0c9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b', images: { wiki: 'ghcr.io/requarks/wiki:2.5.307', db: 'postgres:16' } },
  target: { commit: '9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e', images: { wiki: 'ghcr.io/requarks/wiki:2.5.312', db: 'postgres:18' } },
  changes: [
    { service: 'wiki', change: 'patch', from: 'ghcr.io/requarks/wiki:2.5.307', to: 'ghcr.io/requarks/wiki:2.5.312' },
    { service: 'db', change: 'major', from: 'postgres:16', to: 'postgres:18' },
  ],
  databases: [{ service: 'db', from: '16', to: '18' }],
  plan_hash: 'plan-9f8e7d6c',
  refusals: [WIKIJS_REFUSAL],
});

const MB = 1_000_000;
const image = (ref: string, state: ImagePull['state'], done = 0, total = 0): ImagePull => ({
  ref,
  state,
  done,
  total,
  sized: total > 0,
});

/** immich's three images mid-pull (op-pulling): 312 of 690 MB, done, waiting. */
export const IMMICH_IMAGES: ImagePull[] = [
  image('ghcr.io/immich-app/immich-server:v2.4.0', 'pulling', 312 * MB, 690 * MB),
  image('ghcr.io/immich-app/immich-machine-learning:v2.4.0', 'done', 120 * MB, 120 * MB),
  image('ghcr.io/immich-app/postgres:14-vectorchord0.4.3', 'waiting'),
];

/** A 140-character image ref: a deep registry path pinned by its digest. */
export const LONG_REF =
  'registry.example.org/mirrors/hubs/fireflyiii/core-app:version-6.7.18@sha256:' +
  '9c1e41ad5b7f30e2c8d6a4f1b2e3d4c5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1';

/** firefly-iii's running op (op-pulling): its pull step with the long ref. */
function fireflyPulling(): OpRecord {
  const r = running({ op_id: FIREFLY_OP_ID });
  return {
    ...r,
    steps: r.steps!.map((s) =>
      s.key === 'pull'
        ? {
            ...s,
            images: [
              image(LONG_REF, 'pulling', 312 * MB, 690 * MB),
              image('docker.io/library/mariadb:11.8.2', 'waiting'),
            ],
          }
        : s
    ),
  };
}

/** The batch apps' own records by op id (gitea's failed and rolled back, with its archive). */
function batchRecords(ended: boolean): Map<string, OpRecord> {
  const gitea: OpRecord = {
    ...failedAfterSwitch(),
    op_id: BATCH_OPS.gitea,
    actor: 'admin@example.org',
    result: { archive: 'gitea-20261222-140400-update.tar.zst' },
  };
  const firefly = ended ? childRecord('firefly-iii') : running({ op_id: BATCH_OPS['firefly-iii'] });
  return new Map(
    [childRecord('immich'), gitea, childRecord('jellyfin'), firefly].map((r) => [r.op_id ?? '', r] as const)
  );
}

/** immich's update op, pulling its images; stopping once Stop was sent. */
function immichRecord(stopping: boolean, images?: ImagePull[]): OpRecord {
  return {
    op: 'update',
    op_id: IMMICH_OP_ID,
    at: at('14:30:00'),
    ok: false,
    running: true,
    stoppable: !stopping,
    stopping,
    actor: 'admin@example.org',
    ...(stopping ? { stopped_by: 'admin@example.org', stopped_at: at('14:31:00') } : {}),
    steps: [
      {
        key: 'check',
        label: 'Checking that the update can run',
        state: 'done',
        started_at: at('14:30:00'),
        ended_at: at('14:30:02'),
      },
      {
        key: 'pull',
        label: 'Downloading the new images',
        state: 'running',
        percent: 30,
        detail: `pulling ${images?.length ?? 2} images`,
        ...(images ? { images } : {}),
        started_at: at('14:30:02'),
      },
      waiting('backup', 'Stopping the app and backing it up'),
      waiting('switch', 'Switching to the new template version'),
      waiting('start', 'Starting the app on the new version'),
      waiting('healthy', 'Waiting for the app to be healthy'),
      waiting('verify', "Checking the app (its health and the template's checks)"),
      waiting('finish', 'Finishing'),
    ],
  };
}

const services = (service: string, engine: string, from: string, to: string, instance: string) => [
  {
    service,
    engine,
    from,
    to,
    volume: `${instance}_${service}`,
    volume_key: service,
    from_image: `${engine}:${from}`,
    to_image: `${engine}:${to}`,
    helper: '',
    from_path: '/var/lib/old',
    to_path: '/var/lib/new',
    database_only_backup: false,
  },
];

/** Upgrade all databases…: wikijs and mealie run, matomo is refused (major-confirm.html#db). */
export const dbPreview: DBBatchPreview = {
  items: [
    { instance: 'wikijs', plan_hash: 'wikijs-plan', refusals: [], services: services('db', 'postgres', '16', '18', 'wikijs') },
    {
      instance: 'mealie',
      plan_hash: 'mealie-plan',
      refusals: [],
      services: services('postgres', 'postgres', '17', '18', 'mealie'),
    },
    {
      instance: 'matomo',
      plan_hash: 'matomo-plan',
      refusals: ['matomo is being backed up'],
      services: services('db', 'mariadb', '10.11', '11.8', 'matomo'),
    },
  ],
  plan_hash: DB_PLAN,
  typed: DB_PHRASE,
  fresh_auth: { authorize_url: AUTHORIZE_URL, client_id: FRESH_CLIENT, redirect_uri: HUB_URL },
};

const NO_STORE = { 'Cache-Control': 'no-store' };
const path = (r: Request) => new URL(r.url()).pathname;
const isLoopback = (url: URL) => url.hostname === '127.0.0.1';
/** A route matcher for one path of the fixture Hub (each handler checks the method). */
const on =
  (p: string) =>
  (url: URL): boolean =>
    url.pathname === p && isLoopback(url);

function body(r: Request): unknown {
  const raw = r.postData();
  return raw ? JSON.parse(raw) : null;
}

/**
 * The fresh-auth popup (Plan 2's fresh-auth e2e helper; shared with the
 * data tabs' suite): every non-loopback request of the page's context is
 * aborted, but AUTHORIZE_URL, which answers with Keycloak's redirect to the
 * Hub's redirect URI (?code=FRESH_CODE&state=<the flow's own state>), where
 * the real /freshauth-callback.js posts the code to the opener. Each
 * authorize URL the popup opened is pushed to authorizes.
 */
export async function routeFreshAuth(page: Page, authorizes: URL[]) {
  const context = page.context();
  // Nothing leaves the machine (routes added later are matched first).
  await context.route(
    (url) => !isLoopback(url),
    (route) => route.abort()
  );
  await context.route(
    (url) => url.href.startsWith(AUTHORIZE_URL),
    async (route) => {
      const u = new URL(route.request().url());
      authorizes.push(u);
      const back = new URL(HUB_URL);
      back.searchParams.set('code', FRESH_CODE);
      back.searchParams.set('state', u.searchParams.get('state') || '');
      // A page, not a 302: WebKit can't fulfill a redirect.
      await route.fulfill({
        contentType: 'text/html',
        headers: NO_STORE,
        body: `<!doctype html><meta http-equiv="refresh" content="0;url=${back.href.replace(/&/g, '&amp;')}"><title>Sign in</title>`,
      });
    }
  );
}

/** Routes one scenario on the page (and its context, for the fresh-auth popup). */
export async function routeUpdates(page: Page, scenario: Scenario): Promise<UpdatesRoutes> {
  const state: UpdatesRoutes = { sent: [], authorizes: [], previewReads: {} };
  const record = (r: Request) => state.sent.push({ method: r.method(), path: path(r), body: body(r) });
  let immichStarted = false;
  let immichStopping = false;

  await routeFreshAuth(page, state.authorizes);

  await page.route(on('/api/catalog/nextcloud/logo.svg'), (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: readFileSync(LOGO), headers: NO_STORE })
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

  // The list: as the static fixture, plus immich updating once it started;
  // while a batch runs or after it ended, the unit tests' batch lists.
  const batch = scenario === 'running-batch' || scenario === 'ended-batch';
  await page.route(on('/api/updates'), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (batch) {
      const list = scenario === 'running-batch' ? batchRunningList() : batchEndedList();
      return route.fulfill({ json: list, headers: NO_STORE });
    }
    const res = await route.fetch();
    const list = (await res.json()) as UpdatesList;
    if (immichStarted) {
      const row = list.instances.find((u) => u.instance === 'immich');
      if (row) {
        row.updating = {
          op_id: IMMICH_OP_ID,
          step: 'Downloading the new images',
          index: 2,
          total: 8,
          started_at: at('14:30:00'),
          step_at: at('14:30:02'),
          steps: [],
          stoppable: !immichStopping,
          stopping: immichStopping,
        };
      }
    }
    await route.fulfill({ response: res, json: list });
  });

  for (const [id, p] of [
    ['immich', immichPreview],
    ['wikijs', wikijsPreview],
  ] as const) {
    await page.route(on(`/api/instances/${id}/update`), async (route: Route) => {
      const r = route.request();
      if (r.method() === 'GET') {
        state.previewReads[id] = (state.previewReads[id] ?? 0) + 1;
        return route.fulfill({ json: p, headers: NO_STORE });
      }
      if (r.method() !== 'POST' || id !== 'immich') return route.fallback();
      record(r);
      immichStarted = true;
      const op: AsyncOp = {
        op_id: IMMICH_OP_ID,
        op: 'update',
        instance: 'immich',
        poll: `/api/instances/immich/op?op_id=${IMMICH_OP_ID}`,
      };
      return route.fulfill({ status: 202, json: op, headers: NO_STORE });
    });
  }

  const immichImages = scenario === 'op-pulling' ? IMMICH_IMAGES : undefined;
  await page.route(on('/api/instances/immich/op'), (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({ json: immichRecord(immichStopping, immichImages), headers: NO_STORE });
  });
  await page.route(on('/api/instances/immich/op/stop'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    record(route.request());
    immichStopping = true;
    return route.fulfill({ status: 202, json: immichRecord(true, immichImages), headers: NO_STORE });
  });
  if (scenario === 'op-pulling') {
    await page.route(on('/api/instances/firefly-iii/op'), (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return route.fulfill({ json: fireflyPulling(), headers: NO_STORE });
    });
  }
  if (batch) {
    // Each batch app's own record, by the op id the batch step names.
    const records = batchRecords(scenario === 'ended-batch');
    await page.route(
      (url) => isLoopback(url) && /^\/api\/instances\/[^/]+\/op$/.test(url.pathname),
      (route) => {
        const r = route.request();
        const rec = records.get(new URL(r.url()).searchParams.get('op_id') ?? '');
        if (r.method() !== 'GET' || !rec) return route.fallback();
        return route.fulfill({ json: rec, headers: NO_STORE });
      }
    );
  }

  await page.route(on('/api/updates/db-upgrades'), (route) => {
    const r = route.request();
    if (r.method() === 'GET') return route.fulfill({ json: dbPreview, headers: NO_STORE });
    if (r.method() !== 'POST') return route.fallback();
    record(r);
    const op: AsyncOp = {
      op_id: '5e6f7a8b9c0d1e2f',
      op: 'db_upgrade_batch',
      instance: '',
      poll: '/api/updates',
    };
    return route.fulfill({ status: 202, json: op, headers: NO_STORE });
  });

  return state;
}
