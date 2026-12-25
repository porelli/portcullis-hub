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
