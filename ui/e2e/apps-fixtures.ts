/**
 * The Apps and Marketplace suites' scenarios (apps.spec.ts,
 * marketplace.spec.ts). The fixture Hub answers the static GETs the shell
 * polls on every Hub page (internal/httpapi/testdata/uismoke/next/hub/:
 * _api_drift.json, _api_instances_missing-groups.json,
 * _api_instances_ops.json, _api_keycloak_user-sweep.json) and the
 * catalog's reads (_api_templates.json, _api_status.json,
 * _api_runtime.json, _api_usage.json), all the shared unit fixtures' data
 * (apps/hub/test/fixtures/apps.ts and marketplace.ts: RECORDED below, a
 * test checks they agree). _api_instances.json is the Updates suite's
 * (its 8 instances), so GET /api/instances is routed here: the Apps
 * mockup's 10 rows plus ghost (ruling R6). Also routed here: the
 * directory, jellyfin's running enable, nextcloud's logo, samba's
 * settings (a LAN-only SMB port), the enable POST and its op record.
 *
 * - idle: as recorded;
 * - empty: no instance, no drift, no missing group, no op;
 * - sweep-paused: the stale-record cleanup paused (#user-sweep);
 * - drift-error: a drift resolve answers 409 (resolved elsewhere, Review Focus 3);
 * - impersonating: the real session answer, signed in as someone else,
 *   with the sweep paused too (so Resume cleanup shows);
 * - catalog-error: GET /api/templates answers 500.
 *
 * Nothing leaves the machine: every non-loopback request is aborted.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Page, Request } from '@playwright/test';
import type { CatalogEntry, InstanceView, OpRecord, UsageView } from '@portcullis/api';
import {
  appsCatalogList,
  appsDirectory,
  appsDrift,
  appsInstances,
  appsMissingGroups,
  appsOps,
  appsUserSweep,
  jellyfinEnableRecord,
} from '../apps/hub/test/fixtures/apps';
import { mktCatalogList, mktRuntime, mktStatus } from '../apps/hub/test/fixtures/marketplace';
import { REPO_ROOT } from './fixtures-hub';

export type Scenario = 'idle' | 'empty' | 'sweep-paused' | 'drift-error' | 'impersonating' | 'catalog-error';

export const FIXTURES = resolve(REPO_ROOT, 'internal/httpapi/testdata/uismoke/next/hub');
export const LOGO = resolve(FIXTURES, '_api_catalog_nextcloud_logo.svg');

export const SAMBA_OP_ID = 'op-samba';
export const DRIFT_REFUSAL = 'gitea has no drift any more';
/** 60 characters each (the long-names case at 390 px). */
export const LONG_LABEL = 'Nextcloud of the Very Long Named Family Archive for Overflow';
export const LONG_HOST = 'very-long-subdomain-name-for-the-overflow-checks.example.org';

const GiB = 1 << 30;

/** GET /api/templates: the Marketplace mockup's cards, nextcloud with its logo, then the Apps list's other templates. */
export const e2eCatalog: CatalogEntry[] = [
  ...mktCatalogList.map((t) => (t.id === 'nextcloud' ? { ...t, logo_url: '/api/catalog/nextcloud/logo.svg' } : t)),
  ...appsCatalogList.filter((t) => !mktCatalogList.some((m) => m.id === t.id)),
];

/** GET /api/usage: the drawer's host (3 GiB of RAM, 50 GiB free). */
export const e2eUsage: UsageView = {
  sampled_at: null,
  interval_s: 0,
  stale: false,
  engine: { runtime: 'podman', verified: true },
  hosts: {
    primary: {
      name: 'primary',
      cpus: 4,
      memory_bytes: 3 * GiB,
      disk_free_bytes: 50 * GiB,
      cpu_used_cores: null,
      mem_used_bytes: null,
      blk_read_bps: null,
      blk_write_bps: null,
    },
  },
  apps: [],
  core: {
    instance: 'core',
    template: 'core',
    name: 'core',
    status: 'running',
    server: 'primary',
    jobs_done: 0,
    jobs_failed: 0,
    totals: {
      cpu_cores: null,
      mem_bytes: null,
      mem_limit_bytes: null,
      cpu_limit_cores: null,
      pids: null,
      pids_limit: null,
      net_rx_bps: null,
      net_tx_bps: null,
      blk_read_bps: null,
      blk_write_bps: null,
    },
    partial: false,
    containers: [],
  },
  unknown_projects: [],
  not_shown: 0,
  over_limit: 0,
  metrics_scraped: false,
  window: '',
} as UsageView;

/** Each recorded answer (the file under FIXTURES) and the shared fixture it must equal. */
export const RECORDED: Record<string, unknown> = {
  '_api_templates.json': e2eCatalog,
  '_api_status.json': mktStatus,
  '_api_runtime.json': mktRuntime,
  '_api_drift.json': appsDrift,
  '_api_instances_missing-groups.json': appsMissingGroups,
  '_api_instances_ops.json': appsOps,
  '_api_keycloak_user-sweep.json': appsUserSweep,
  '_api_usage.json': e2eUsage,
};

export const readRecorded = (name: string): unknown => JSON.parse(readFileSync(resolve(FIXTURES, name), 'utf8'));

/** samba's settings panel: only what the LAN-only check reads (one SMB port on every interface). */
const sambaPanel = {
  port_definitions: [
    {
      key: 'SMB_PORT',
      label: 'SMB',
      description: '',
      container: 445,
      protocol: 'tcp',
      default: 445,
      bind: '',
      required: false,
      service: 'samba',
      network_mode_host: false,
      range: '',
      lan_only: true,
    },
  ],
  ports: {},
};

const sambaRecord: OpRecord = {
  ...jellyfinEnableRecord,
  op_id: SAMBA_OP_ID,
  steps: [{ key: 'check', label: 'Check the settings', state: 'running' }],
};

/** A write the suite answered: its method, path and JSON body. */
export type Sent = { method: string; path: string; body: unknown };

const NO_STORE = { 'Cache-Control': 'no-store' };
const isLoopback = (url: URL) => url.hostname === '127.0.0.1';
const on =
  (p: string) =>
  (url: URL): boolean =>
    url.pathname === p && isLoopback(url);

function body(r: Request): unknown {
  const raw = r.postData();
  return raw ? JSON.parse(raw) : null;
}

export interface AppsRoutes {
  /** Every POST routed here, in order. */
  sent: Sent[];
  /** Replaces GET /api/instances' answer (from the next read on). */
  setInstances(list: InstanceView[]): void;
}

/** Routes one scenario on the page. */
export async function routeApps(page: Page, scenario: Scenario): Promise<AppsRoutes> {
  const sent: Sent[] = [];
  const record = (r: Request) => sent.push({ method: r.method(), path: new URL(r.url()).pathname, body: body(r) });
  let instances: InstanceView[] = scenario === 'empty' ? [] : appsInstances;
  const get = (p: string, answer: () => unknown) =>
    page.route(on(p), (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: answer(), headers: NO_STORE }) : route.fallback()
    );

  // Nothing leaves the machine (routes added later are matched first).
  await page.route(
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

  await get('/api/instances', () => instances);
  await get('/api/directory', () => appsDirectory);
  await get('/api/instances/jellyfin/op', () => jellyfinEnableRecord);
  await get('/api/instances/samba/settings', () => sambaPanel);
  await get('/api/instances/samba/op', () => sambaRecord);
  await page.route(on('/api/catalog/nextcloud/logo.svg'), (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: readFileSync(LOGO), headers: NO_STORE })
  );

  if (scenario === 'empty') {
    await get('/api/drift', () => ({ checked_at: appsDrift.checked_at, items: [] }));
    await get('/api/instances/missing-groups', () => ({ instances: [] }));
    await get('/api/instances/ops', () => ({}));
  }
  if (scenario === 'sweep-paused' || scenario === 'impersonating') {
    await get('/api/keycloak/user-sweep', () => ({
      ...appsUserSweep,
      paused: true,
      paused_at: '2026-12-22T09:30:00Z',
      reason: 'LLDAP answered no users',
    }));
  }
  if (scenario === 'catalog-error') {
    await page.route(on('/api/templates'), (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ status: 500, json: { error: 'the catalog cache is unreadable' }, headers: NO_STORE })
        : route.fallback()
    );
  }

  await page.route(on('/api/templates/enable'), (route) => {
    const r = route.request();
    if (r.method() !== 'POST') return route.fallback();
    record(r);
    const id = (body(r) as { id?: string } | null)?.id ?? '';
    return route.fulfill({
      status: 202,
      json: { op_id: SAMBA_OP_ID, op: 'enable', instance: id, poll: `/api/instances/${id}/op?op_id=${SAMBA_OP_ID}` },
      headers: NO_STORE,
    });
  });
  await page.route(on('/api/drift/resolve'), (route) => {
    const r = route.request();
    if (r.method() !== 'POST') return route.fallback();
    record(r);
    if (scenario === 'drift-error') {
      return route.fulfill({ status: 409, json: { error: DRIFT_REFUSAL }, headers: NO_STORE });
    }
    return route.fulfill({ json: { id: (body(r) as { id: string }).id, action: 'stop', status: 'ok' }, headers: NO_STORE });
  });
  // Re-check: the report as recorded.
  await page.route(on('/api/drift'), (route) => {
    const r = route.request();
    if (r.method() !== 'POST') return route.fallback();
    record(r);
    return route.fulfill({ json: appsDrift, headers: NO_STORE });
  });

  return {
    sent,
    setInstances(list) {
      instances = list;
    },
  };
}

/**
 * The browser's own line for a failed load the scenario answers on purpose
 * (Chromium and WebKit log every 4xx/5xx answer as a console error):
 * dropped from the guard's errors, every other error still fails the test.
 */
export function allowFailedLoad(errors: string[], status: number) {
  const mine = (e: string) => e.startsWith('console error: Failed to load resource') && e.includes(`status of ${status}`);
  for (let i = errors.length - 1; i >= 0; i--) if (mine(errors[i]!)) errors.splice(i, 1);
}
