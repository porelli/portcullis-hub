/**
 * Shared harness of the Settings → Storage component tests (Plan 7c):
 * the mockup's three folders (gen/storage.py FOLDERS), the servers they
 * sit on, a logged fake API and a render with the confirm providers and
 * the toaster.
 */
import * as React from 'react';
import type { AssignPlan, FolderView, OpRecord, ServerView, UsePlan } from '@portcullis/api';
import { ConfirmProvider, Toaster, TypedConfirmProvider } from '@portcullis/ui';
import {
  IMPERSONATING,
  json,
  makeSession,
  mockApi,
  renderWithSession,
  type Route,
} from '../../../../../packages/ui/test/session-fixture';

/** The mockup's "22 Dec, 04:10" and "21 Dec, 23:02" (the session's zone is UTC). */
export const CHECK_PHOTOS = '2026-12-22T04:10:00Z';
export const CHECK_MEDIA = '2026-12-21T23:02:00Z';

const aUse = (instance: string, label: string, subpath: string, readOnly: boolean, key = label.toLowerCase().replace(/ /g, '_')) => ({
  instance,
  key,
  label,
  subpath,
  access: readOnly ? 'read' : 'write',
  declared: true,
  read_only: readOnly,
});

export function folder(o: Partial<FolderView> = {}): FolderView {
  return {
    id: 'family-photos',
    name: 'Family photos',
    path: '/srv/photos',
    server: '',
    description: '',
    gid: 60001,
    adopted: false,
    uses: [],
    ...o,
  };
}

/** The mockup's three folders: family-photos (apply ok, a snapshot), media (on a worker, adopted, partial), scans (never checked). */
export function mockFolders(): FolderView[] {
  return [
    folder({
      description: 'Everything from the phones, sorted by Immich.',
      uses: [aUse('immich', 'Library', '', true), aUse('nextcloud-family', 'External storage', 'phones', false)],
      last_check: { target: '/srv/photos', at: CHECK_PHOTOS, partial: false, entries: 1284 },
      last_op: { op: 'folder_assign', at: CHECK_PHOTOS, ok: true },
      last_apply: { at: CHECK_PHOTOS, files: 'shared', snapshot: 'fd-family-photos-20261222T0410' },
    }),
    folder({
      id: 'media',
      name: 'Media',
      path: '/tank/media',
      server: 'srv-garage',
      gid: 1500,
      adopted: true,
      uses: [aUse('jellyfin', 'Media folders', '', false), aUse('qbittorrent', 'Downloads', 'incoming', true)],
      last_check: { target: '/tank/media', at: CHECK_MEDIA, partial: true, entries: 40211 },
      last_apply: { at: CHECK_MEDIA, files: 'shared' },
    }),
    folder({ id: 'scans', name: 'Scans', path: '/srv/scans', description: 'Paperless inbox.', gid: 60002 }),
  ];
}

function server(id: string, name: string, o: Partial<ServerView> = {}): ServerView {
  return {
    id,
    name,
    state: 'ready',
    runtime: 'docker',
    rootless: false,
    arch: 'amd64',
    cpus: 4,
    mem_bytes: 8 << 30,
    disk_total: 0,
    disk_free: 0,
    data_total: 0,
    data_free: 0,
    instances: [],
    ...o,
  };
}

export const SERVERS: ServerView[] = [server('primary', 'primary'), server('srv-garage', 'nas-garage', { bind_roots: ['/tank'] })];

export interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown> | undefined;
}

/** The Storage reads with the mockup's data plus routes; every request is logged. */
export function serveStorage(routes: Record<string, Route> = {}, opts: { impersonating?: boolean; folders?: FolderView[] } = {}) {
  const sent: Sent[] = [];
  const session = makeSession(opts.impersonating ? { impersonation: IMPERSONATING } : {});
  const all: Record<string, Route> = {
    'GET /api/session': () => json(session),
    'GET /api/folders': () => json({ folders: opts.folders ?? mockFolders() }),
    'GET /api/servers': () => json({ servers: SERVERS, fresh_auth: null, add_kind: 'worker' }),
    ...routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const u = new URL(req.url);
      const text = req.method === 'GET' ? '' : await req.clone().text();
      sent.push({ method: req.method, path: u.pathname, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  mockApi(wrapped);
  return sent;
}

export function renderStorage(ui: React.ReactElement) {
  return renderWithSession(
    <ConfirmProvider>
      <TypedConfirmProvider>
        {ui}
        <Toaster />
      </TypedConfirmProvider>
    </ConfirmProvider>
  );
}

// ── the assignment preview (Task 5): the mockup's plan_body ──────────

/** family-photos as the assignment opens it: immich (read/write) and nextcloud-family (phones, read-only). */
export function assignFolder(): FolderView {
  return folder({
    uses: [
      { ...aUse('immich', 'Library', '', false), access: 'write' },
      aUse('nextcloud-family', 'External storage', 'phones', true),
    ],
  });
}

/** Mealie's Images on recipes, as 3c opens it. */
export const MEALIE_SPEC = {
  folder: 'family-photos',
  add: [{ instance: 'mealie', key: 'images', subpath: 'recipes' }],
  from: 'Mealie',
  setting: 'Images',
};

const planUse = (o: Partial<UsePlan> & Pick<UsePlan, 'instance' | 'key' | 'label'>): UsePlan => ({
  access: 'read',
  read_only: true,
  declared: true,
  joins_group: '',
  env: null,
  change: 'keep',
  ...o,
});

/** The mockup's plan: 1,284 entries, Mealie added read-only (undeclared) on recipes, about 40 s downtime. */
export function assignPlan(o: Partial<AssignPlan> = {}): AssignPlan {
  return {
    folder: 'family-photos',
    gid: 60001,
    path: '/srv/photos',
    uses: [
      planUse({ instance: 'immich', key: 'library', label: 'Library', access: 'write', read_only: false }),
      planUse({ instance: 'nextcloud-family', key: 'external_storage', label: 'External storage', subpath: 'phones' }),
      planUse({ instance: 'mealie', key: 'images', label: 'Images', subpath: 'recipes', declared: false, env: {}, change: 'add' }),
    ],
    disk: { files: 'shared', entries: 1284, partial: false, dev: 64, ino: 2 },
    restarts: ['immich', 'mealie'],
    downtime: 'about 40 s',
    lines: [
      '1,284 entries under `/srv/photos` get group 60001, setgid on folders and a default ACL.',
      'Mealie is added read-only on subfolder `recipes`.',
    ],
    plan_hash: 'hash-1',
    ...o,
  };
}

export const ACCEPTED = {
  op_id: 'op-1',
  op: 'folder_assign',
  instance: '_folder.family-photos',
  poll: '/api/folders/family-photos/op',
  folder: 'family-photos',
};

export const SNAPSHOT = 'fd-family-photos-20261222T1204';

/** The assignment's op record: running, or ended (ok or failed). */
export function assignRecord(o: Partial<OpRecord> = {}): OpRecord {
  return { op: 'folder_assign', op_id: 'op-1', at: '2026-12-22T12:04:00Z', ok: false, running: true, ...o };
}
