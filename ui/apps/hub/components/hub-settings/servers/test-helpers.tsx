/**
 * Shared harness of the Settings → Servers component tests (Plan 7f): the
 * mockup's servers and cluster nodes (gen/servers.py SRV and NODES), a
 * logged fake API (GET /api/session, /api/runtime, /api/servers, /api/ha)
 * and a render with the confirm providers and the toaster. The session's
 * zone is Europe/Rome, the mockup's.
 */
import * as React from 'react';
import type { HAView, ServerView, ServersPage } from '@portcullis/api';
import { ConfirmProvider, Toaster, TypedConfirmProvider } from '@portcullis/ui';
import { IMPERSONATING, json, makeSession, mockApi, renderWithSession, type Route } from '../../../../../packages/ui/test/session-fixture';

/** "22 Dec, 12:03" and "21 Dec, 18:40" in Rome. */
export const CONTACT_NAS = '2026-12-22T11:03:00Z';
export const CONTACT_PI = '2026-12-21T17:40:00Z';

export function server(id: string, name: string, o: Partial<ServerView> = {}): ServerView {
  return {
    id,
    name,
    state: 'ready',
    runtime: 'docker',
    rootless: false,
    arch: 'amd64',
    cpus: 0,
    mem_bytes: 0,
    disk_total: 0,
    disk_free: 0,
    data_total: 0,
    data_free: 0,
    instances: [],
    problem: null,
    backup_schedule: { mode: 'off', hour: 0, weekday: 0 },
    ...o,
  };
}

const many = (n: number, p: string) => Array.from({ length: n }, (_, i) => `${p}-${i + 1}`);

/** The mockup's four servers: the primary, Garage NAS, Attic Pi (offline) and Lab box (enrolling). */
export function mockServers(): ServerView[] {
  return [
    server('primary', 'This server', {
      runtime: 'docker',
      arch: 'amd64',
      cpus: 8,
      mem_bytes: 32e9,
      disk_total: 480e9,
      disk_free: 212e9,
      data_total: 3.6e12,
      data_free: 1.4e12,
      instances: many(31, 'app'),
      backup_schedule: { mode: 'daily', hour: 3, weekday: 0 },
    }),
    server('nas-garage', 'Garage NAS', {
      runtime: 'podman',
      rootless: true,
      cpus: 4,
      mem_bytes: 16e9,
      disk_total: 500e9,
      disk_free: 410e9,
      data_total: 8e12,
      data_free: 6.2e12,
      instances: ['jellyfin', 'qbittorrent', 'immich-ml', 'paperless', 'syncthing'],
      last_contact: CONTACT_NAS,
      agent_version: '0.9.4',
      cert_not_after: '2027-01-30T10:00:00Z',
      backup_schedule: { mode: 'weekly', hour: 4, weekday: 0 },
    }),
    server('attic-pi', 'Attic Pi', {
      state: 'offline',
      arch: 'arm64',
      cpus: 4,
      mem_bytes: 8e9,
      disk_total: 64e9,
      disk_free: 12e9,
      instances: ['pihole', 'homebridge'],
      last_contact: CONTACT_PI,
      agent_version: '0.9.3',
      cert_not_after: '2027-01-09T10:00:00Z',
      problem: { code: 'offline', since: CONTACT_PI },
      error: 'no contact since 2026-12-21T17:40:00Z',
    }),
    server('lab', 'Lab box', { state: 'enrolling', runtime: '', arch: '' }),
  ];
}

/** The mockup's four cluster nodes (n4 enrolling). */
export function mockNodes(): ServerView[] {
  const node = (id: string, name: string, o: Partial<ServerView>) =>
    server(id, name, { kind: 'cluster-node', runtime: 'kubernetes', backup_schedule: null, ...o });
  return [
    node('n1', 'NUC 1', {
      role: 'server',
      class: 'home',
      site: 'main',
      ingress: true,
      storage: true,
      cpus: 8,
      mem_bytes: 32e9,
      instances: many(14, 'a'),
    }),
    node('n2', 'NUC 2', {
      role: 'server',
      class: 'home',
      site: 'main',
      ingress: true,
      storage: true,
      cpus: 8,
      mem_bytes: 32e9,
      instances: many(11, 'b'),
    }),
    node('n3', 'Hetzner', {
      role: 'server',
      class: 'cloud',
      site: 'fsn',
      ingress: true,
      cpus: 4,
      mem_bytes: 16e9,
      instances: many(6, 'c'),
    }),
    node('n4', 'Attic NUC', { state: 'enrolling', role: 'agent', class: 'home', site: 'main' }),
  ];
}

export function page(servers: ServerView[], o: Partial<ServersPage> = {}): ServersPage {
  return { servers, fresh_auth: null, add_kind: 'worker', ...o } as ServersPage;
}

/** A minimal HA view (Task 8 draws it; here only enabled and the checklist count). */
export function haView(o: Partial<HAView> = {}): HAView {
  return { enabled: true, experimental: true, checklist: [], nodes: [], ...o } as unknown as HAView;
}

/** "22 Dec, 14:40" and "22 Dec, 09:12" in Rome. */
export const MAINT_UNTIL = '2026-12-22T13:40:00Z';
export const DEGRADED_SINCE = '2026-12-22T08:12:00Z';

/**
 * The mockup's HA view (gen/servers.py CHECK and HANODES, ha_content): HA
 * on, n2 in maintenance until 14:40, two sites, one front-door name.
 */
export function mockHA(o: Partial<HAView> = {}): HAView {
  const node = (
    name: string,
    role: string,
    cls: string,
    site: string,
    ready: boolean,
    fencing: boolean,
    n1: HAView['nodes'][number]['n_minus_1'],
    until?: string
  ): HAView['nodes'][number] => ({
    name,
    role,
    class: cls,
    site,
    ready,
    fencing,
    n_minus_1: n1,
    ...(until ? { maintenance: { since: '2026-12-22T11:40:00Z', until } } : {}),
  });
  return {
    experimental: true,
    enabled: true,
    checklist: [
      { id: 'nodes', ok: true, text: '' },
      { id: 'servers', ok: true, text: '' },
      { id: 'storage', ok: true, text: '' },
      { id: 'ingress', ok: true, text: '' },
      { id: 'backup_destination', ok: true, text: '' },
      { id: 'n_minus_1', ok: false, text: 'n3 failing leaves Postgres without a synchronous replica.' },
      { id: 'watchdog', ok: false, text: 'n2 has no hardware watchdog: load softdog or add one.' },
      { id: 'site_gateway', ok: true, text: '' },
      { id: 'site_rtt', ok: true, text: '' },
    ],
    guarantee: 'One failure may lose the last seconds of writes',
    guarantee_code: 'degraded',
    nodes: [
      node('n1', 'server', 'home', 'main', true, true, 'green'),
      node('n2', 'server', 'home', 'main', true, false, 'yellow', MAINT_UNTIL),
      node('n3', 'server', 'cloud', 'fsn', true, true, 'red'),
      node('n4', 'agent', 'home', 'main', false, false, 'unknown'),
    ],
    quorum: { etcd: { voters: 3, healthy: 3 }, vault: { voters: 3, healthy: 2 }, sentinel: { voters: 3, healthy: 3 } },
    sites: [
      { name: 'main', primary: true, nodes: ['n1', 'n2', 'n4'], servers: ['n1', 'n2'], gateway: 'n1', ingress: ['n1', 'n2'], rtt_ms: 2 },
      { name: 'fsn', primary: false, nodes: ['n3'], servers: ['n3'], gateway: 'n3', ingress: ['n3'], rtt_ms: 38 },
    ],
    dns: [
      {
        name: 'example.org',
        addresses: ['203.0.113.7', '198.51.100.4'],
        worst_case_text: 'if an ingress node fails, about 2 min of errors for some visitors (TTL 60 s).',
        per_site: [
          { site: 'main', healthy: true, worst_case_text: '', ingress: ['n1', 'n2'], addresses: ['203.0.113.7'], blind_probers: 0 },
          { site: 'fsn', healthy: true, worst_case_text: '', ingress: ['n3'], addresses: ['198.51.100.4'], blind_probers: 1 },
        ],
      },
    ],
    credentials_note: 'Vault 2/3: n2 holds a stale unseal share; run ./portcullis ha repair-vault on n1',
    command: './portcullis ha enable',
    frontdoor: { state: 'leading', error: '', snapshot_stale: false, snapshot_at: '' },
    volumes: [
      { name: 'core-postgres', robustness: 'healthy', degraded_since: null },
      { name: 'core-keycloak', robustness: 'degraded', degraded_since: DEGRADED_SINCE },
    ],
    warnings: [],
    known_gaps: [
      'Mail isn’t highly available yet: it runs on one node.',
      'App databases on a single replica restart elsewhere from their last backup.',
    ],
    fresh_auth: null,
    ...o,
  };
}

export interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown> | undefined;
}

export interface ServeOpts {
  impersonating?: boolean;
  /** /api/runtime's runtime (docker by default). */
  runtime?: string;
  page?: ServersPage;
  ha?: HAView;
  /** The session's fresh sign-in parameters (Plan 6's FA), for the † actions. */
  fresh?: boolean;
}

/** The fresh sign-in parameters of the session (as Plan 6's ssh test-helpers FA). */
export const FRESH_AUTH = {
  authorize_url: 'https://sso.example.test/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'hub-fresh-auth',
  redirect_uri: 'https://hub.example.test/',
};

/** The Servers reads plus routes; every request is logged. */
export function serveServers(routes: Record<string, Route> = {}, opts: ServeOpts = {}) {
  const sent: Sent[] = [];
  const session = makeSession({
    time_zone: 'Europe/Rome',
    ...(opts.impersonating ? { impersonation: IMPERSONATING } : {}),
    ...(opts.fresh ? { fresh_auth: FRESH_AUTH } : {}),
  });
  const kube = opts.runtime === 'kubernetes';
  const all: Record<string, Route> = {
    'GET /api/session': () => json(session),
    'GET /api/runtime': () =>
      json({ runtime: opts.runtime ?? 'docker', verified: true, engine: '', engine_version: '', mismatch: '', rootless: false }),
    'GET /api/servers': () => json(opts.page ?? (kube ? page(mockNodes(), { add_kind: 'cluster-node' }) : page(mockServers()))),
    'GET /api/ha': () => json(opts.ha ?? haView()),
    'GET /api/settings/attention': () => json({ tabs: {} }),
    ...routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const u = new URL(req.url);
      const text = req.method === 'GET' ? '' : await req.clone().text();
      sent.push({ method: req.method, path: u.pathname + u.search, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  mockApi(wrapped);
  return sent;
}

export const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

export function renderServers(ui: React.ReactElement) {
  return renderWithSession(
    <ConfirmProvider>
      <TypedConfirmProvider>
        {ui}
        <Toaster />
      </TypedConfirmProvider>
    </ConfirmProvider>
  );
}
