/**
 * Settings → Storage's e2e scenarios (Plan 7c; settings-storage.spec.ts),
 * after the approved settings-storage.html mockup. Built on routeSettings
 * (the shared base, hub-settings-fixtures.ts' extension contract).
 *
 * The recorded files (internal/httpapi/testdata/uismoke/next/hub/, each
 * decoded into its handler's Go type by TestUIFixtureHubShapes; the spec
 * checks they equal the data here):
 *
 * - _api_folders.json (GET /api/folders, served by the fixture Hub): Plan
 *   3c's list (settings-fixtures.ts e2eFolders, which takes FAMILY_PHOTOS,
 *   MEDIA and SCANS from here) with the mockup's three folders: Family
 *   photos (two uses, its last apply's snapshot), Media (on the worker
 *   nas-garage, an adopted gid, a partial last check) and Scans (no use,
 *   never checked);
 * - _api_folders_family-photos_op.json (GET /api/folders/family-photos/op,
 *   served by the fixture Hub): the assignment's ok record;
 * - post_api_folders_check.json: Check path's answer for /srv/recipes, a
 *   missing directory (the Hub's own word "missing");
 * - post_api_folders_family-photos_assign_preview.json: the mockup's plan
 *   (immich and nextcloud-family kept, mealie added read-only on
 *   subfolder recipes, undeclared);
 * - post_api_folders_family-photos_assign_apply.json: the 202 OpAccepted;
 * - post_api_folders_family-photos_undo_preview.json: Undo last fix's plan;
 * - post_api_folders_media_recheck_preview.json: Media's identity check, a
 *   different directory.
 * The post_* files have no leading "_", so the fixture Hub never serves
 * them for a GET: they are answered here, by their route.
 *
 * Every folder write is answered here (the fixture Hub's folders are
 * empty); routes.sent records every one (routeSettings' listener).
 * GET /api/folders/family-photos/op answers a running record until the
 * op is released (opRelease(); automatic after the first read unless
 * holdOp()), then the end: the recorded ok record, apply-failed's failure,
 * or the undo's ok record.
 *
 * Scenarios:
 * - base: every write accepted; Check path finds the directory;
 * - empty: no shared folder;
 * - missing-path: Check path answers missing, Create it creates it;
 * - apply-failed: the assignment's op fails (rolled back, its snapshot, Output);
 * - apply-409: the assignment's apply answers 409 (the setup changed since the preview);
 * - in-use: removing Scans is refused (409 in_use: paperless started using it);
 * - long: Family photos with a 4096-character path;
 * - impersonating: routeSettings' impersonating session; every non-GET
 *   folder call (Check path, the previews, the applies, Save, Remove)
 *   answers 403 kind impersonating, as the Hub's RefuseWhileImpersonated
 *   does (R36).
 */
import type { Page, Request, Route } from '@playwright/test';
import type {
  AssignPlan,
  CatalogEntry,
  FolderUse,
  FolderView,
  IdentityCheck,
  InstanceSignIn,
  InstanceView,
  OpAccepted,
  OpRecord,
  PathCheck,
  SettingsPanel,
} from '@portcullis/api';
import { pageCatalogList, pageInstances } from '../apps/hub/test/fixtures/instance';
import { sambaPanel } from '../apps/hub/test/fixtures/settings';
import { readRecorded } from './apps-fixtures';
import { answer, on, routeSettings, type SettingsRoutes } from './hub-settings-fixtures';
import { routeInstance } from './instance-fixtures';

export type StorageScenario =
  | 'base'
  | 'empty'
  | 'missing-path'
  | 'apply-failed'
  | 'apply-409'
  | 'in-use'
  | 'long'
  | 'impersonating';

/** A "now" on the day of the folders' times (short times omit the year). */
export const NOW = '2026-12-22T12:00:00Z';
export const SNAPSHOT = 'family-photos/20261222T110400Z.ndjson.gz';
export const NEW_SNAPSHOT = 'family-photos/20261222T115942Z.ndjson.gz';
export const UNDO_SNAPSHOT = 'family-photos/20261222T111000Z.ndjson.gz';
export const ASSIGN_OP_ID = 'op-fd-family-photos-e2e';
export const UNDO_OP_ID = 'op-fd-family-photos-undo-e2e';
export const OP_POLL = '/api/folders/family-photos/op';
/** The Hub's own 409 (internal/hub/folderassign.go errSetupChanged). */
export const SETUP_CHANGED = 'the setup changed since the preview: preview it again';
export const APPLY_ERROR = 'setfacl: /srv/family-photos/2019: Operation not supported';
export const APPLY_OUTPUT = 'setfacl -R -m d:g:60001:rwx /srv/family-photos\nsetfacl: /srv/family-photos/2019: Operation not supported';
/** The Hub's refusal of a write while impersonating (internal/httpapi/middleware.go errWhileImpersonated). */
export const IMP_REFUSAL = 'not while you are signed in as someone else: Stop first';
/** The Hub's in_use words (internal/hub/folders.go deleteFolderHeld). */
export const SCANS_IN_USE = 'shared folder scans is used by paperless (consume): change those settings first';
/** Review Focus 5: a 4096-character path. */
export const LONG_PATH = '/srv/' + 'family-photos-'.repeat(292) + 'x'.repeat(4096 - 5 - 14 * 292);

// ── The folders (the mockup's three) ───────────────────────────────

export const FAMILY_PHOTOS: FolderView = {
  id: 'family-photos',
  name: 'Family photos',
  path: '/srv/family-photos',
  server: '',
  description: 'Everything from the phones, sorted by Immich.',
  gid: 60001,
  adopted: false,
  uses: [
    { instance: 'immich', key: 'library', label: 'Library', subpath: '', access: 'write', declared: true, read_only: false },
    { instance: 'nextcloud-family', key: 'external', label: 'External storage', subpath: 'phones', access: 'read', declared: true, read_only: true },
  ],
  last_op: {
    op: 'folder_assign',
    at: '2026-12-22T11:04:00Z',
    ok: true,
    op_id: 'op-fd-family-photos-1204',
    result: { add: '1', remove: '0', entries: '1284', snapshot: SNAPSHOT },
    actor: 'root',
  },
  last_check: { target: '/srv/family-photos', at: '2026-12-22T03:10:00Z', partial: false, entries: 1284 },
  last_apply: { at: '2026-12-22T11:04:00Z', files: 'rw', snapshot: SNAPSHOT },
};

export const MEDIA: FolderView = {
  id: 'media',
  name: 'Media',
  path: '/tank/media',
  server: 'nas-garage',
  description: '',
  gid: 1500,
  adopted: true,
  uses: [
    { instance: 'jellyfin', key: 'media', label: 'Media folders', subpath: '', access: 'read', declared: true, read_only: true },
    { instance: 'qbittorrent', key: 'downloads', label: 'Downloads', subpath: 'incoming', access: 'write', declared: false, read_only: false },
  ],
  last_check: { target: '/tank/media', at: '2026-12-21T22:02:00Z', partial: true, entries: 48210 },
};

export const SCANS: FolderView = {
  id: 'scans',
  name: 'Scans',
  path: '/srv/scans',
  server: '',
  description: 'Paperless inbox.',
  gid: 60002,
  adopted: false,
  uses: [],
};

/** The status line of the recorded list (3c's three, the mockup's three; immich, nextcloud-family, jellyfin, qbittorrent). */
export const STATUS = '6 shared folders on 2 servers · 4 apps use them';
/** The rows in the recorded order. */
export const ROW_IDS = ['photos', 'docs', 'family-photos', 'family-media', 'media', 'scans'];

// ── The answers ─────────────────────────────────────────────────────

export const CHECK_MISSING: PathCheck = {
  path: '/srv/recipes',
  exists: false,
  created: false,
  fs_type: '',
  acl: false,
  xattr: false,
  files: 0,
  dirs: 0,
  partial: false,
  owners: [],
  summary: 'missing',
};

/** Check path on a directory that is there (the mockup's phone frame). */
export const CHECK_OK: PathCheck = {
  ...CHECK_MISSING,
  exists: true,
  fs_type: 'ext4',
  acl: true,
  xattr: true,
  files: 12,
  dirs: 1,
  owners: [{ uid: 1000, gid: 1000, n: 13 }],
  summary: 'exists · ext4 · ACLs and xattrs supported · 12 files · owners 1000:1000 (all)',
};

/** Create it: the directory made, empty. */
export const CHECK_CREATED: PathCheck = {
  ...CHECK_MISSING,
  exists: true,
  created: true,
  fs_type: 'ext4',
  acl: true,
  xattr: true,
  summary: 'created · ext4 · ACLs and xattrs supported · 0 files',
};

type UsePlan = AssignPlan['uses'][number];
/** A plan's use (named so the hooks lint, which goes by name, doesn't take it for a hook). */
const planUse = (u: Partial<UsePlan> & Pick<UsePlan, 'instance' | 'key' | 'label'>): UsePlan => ({
  access: 'read',
  read_only: true,
  declared: true,
  joins_group: 'group_add',
  env: {},
  change: 'keep',
  ...u,
});

export const MEALIE = 'mealie';
export const MEALIE_NAME = 'Mealie';
export const ASSIGN_HASH = 'sha256:5f0c2a9e81d4b7c3e6a1f0d29b8c7e4a';
export const MEALIE_LINE = 'Mealie mounts it read-only ("Images", subfolder "recipes").';

export const ASSIGN_PLAN: AssignPlan = {
  folder: 'family-photos',
  gid: 60001,
  path: '/srv/family-photos',
  uses: [
    planUse({ instance: 'immich', key: 'library', label: 'Library', access: 'write', read_only: false }),
    planUse({ instance: 'nextcloud-family', key: 'external', subpath: 'phones', label: 'External storage' }),
    planUse({ instance: MEALIE, key: 'images', subpath: 'recipes', label: 'Images', declared: false, change: 'add' }),
  ],
  disk: { files: 'rw', entries: 1284, partial: false, dev: 2049, ino: 131074 },
  restarts: ['immich', MEALIE],
  downtime: 'about 40 s',
  lines: [
    'gid 60001 is allocated for this folder (shown as "Family photos").',
    '1,180 files and 104 folders change group 1000 → 60001.',
    '104 folders get setgid and a default ACL, so files the apps create later stay in group 60001 with group write.',
    'Files get group read/write (an app writes to it).',
    'Immich mounts it read/write ("Library").',
    'Nextcloud · Family mounts it read-only ("External storage", subfolder "phones").',
    MEALIE_LINE,
  ],
  plan_hash: ASSIGN_HASH,
};

export const ASSIGN_ACCEPTED: OpAccepted = {
  op_id: ASSIGN_OP_ID,
  op: 'folder_assign',
  instance: '_folder.family-photos',
  poll: OP_POLL,
  folder: 'family-photos',
};

export const ASSIGN_OK: OpRecord = {
  op: 'folder_assign',
  at: '2026-12-22T11:59:42Z',
  ok: true,
  op_id: ASSIGN_OP_ID,
  result: { add: '1', remove: '0', entries: '1284', snapshot: NEW_SNAPSHOT },
  actor: 'root',
};

export const ASSIGN_FAILED: OpRecord = {
  op: 'folder_assign',
  at: '2026-12-22T11:59:42Z',
  ok: false,
  op_id: ASSIGN_OP_ID,
  error: APPLY_ERROR,
  output: APPLY_OUTPUT,
  rolled_back: true,
  status: 500,
  result: { add: '1', remove: '0', snapshot: NEW_SNAPSHOT },
  actor: 'root',
};

/** An undo's uses carry no env: the Hub's nil map is JSON null (the schema types it as an object). */
const NO_ENV = null as unknown as UsePlan['env'];

export const UNDO_HASH ='sha256:0d7e3b1c94a2f58e6c0b1a9d4e7f2c38';
export const UNDO_PLAN: AssignPlan = {
  folder: 'family-photos',
  gid: 60001,
  path: '/srv/family-photos',
  uses: [
    planUse({ instance: 'immich', key: 'library', label: 'Library', access: 'write', read_only: false, env: NO_ENV }),
    planUse({ instance: 'nextcloud-family', key: 'external', subpath: 'phones', label: 'External storage', env: NO_ENV }),
  ],
  disk: { files: 'rw', entries: 1284, partial: false, dev: 2049, ino: 131074 },
  restarts: [],
  downtime: 'none',
  lines: [
    'Undo the permissions fix of 2026-12-22 11:04 UTC: snapshot 20261222T110400Z recorded 1,284 entries.',
    '1,284 entries go back to the owner, group, mode and ACLs they had before the fix; 3 changed since the fix and are left alone.',
    "An undo snapshot of the entries it rewrites is saved first, as a safety copy: an undo can't be undone.",
    "The setting values don't change.",
    'Immich ("Library") may lose access to the restored entries: they go back to their previous group.',
    'Nextcloud · Family ("External storage") may lose access to the restored entries: they go back to their previous group.',
  ],
  plan_hash: UNDO_HASH,
  snapshot: SNAPSHOT,
};

export const UNDO_OK: OpRecord = {
  op: 'folder_undo',
  at: '2026-12-22T11:59:50Z',
  ok: true,
  op_id: UNDO_OP_ID,
  result: { entries: '1284', changed_since: '3', undo_snapshot: UNDO_SNAPSHOT },
  actor: 'root',
};

export const RECHECK_HASH = 'sha256:9a41c7e2d05b38f6a1e4c9b2d7f03e58';
export const MEDIA_CHECK: IdentityCheck = {
  folder: 'media',
  path: '/tank/media',
  old: { dev: 48, ino: 3, mount_root: '/media' },
  new: { dev: 52, ino: 3, mount_root: '/' },
  changed: true,
  different_directory: true,
  fs_type: 'btrfs',
  files: 48210,
  dirs: 1312,
  partial: false,
  lines: [
    'Stored: device 48, inode 3, mounted from "/media".',
    'Now: device 52, inode 3, mounted from "/".',
    '"/tank/media" holds 48,210 files and 1,312 folders on btrfs.',
    "The device number and the mount root changed (a filesystem or subvolume root keeps its inode, so the same inode proves nothing): the folder's root is a different directory now; if you didn't move it, someone may have swapped it. Store it only if you know why (a restored backup, a re-created volume): it needs a second confirmation; nothing on disk changes, but the apps that use the folder will mount what is there now.",
    'Used by jellyfin, qbittorrent: none of them is restarted.',
  ],
  plan_hash: RECHECK_HASH,
};

/** Each recorded file and the data it must equal (_api_folders.json: RECORDED_SETTINGS' e2eFolders, with the three above). */
export const RECORDED_STORAGE: Record<string, unknown> = {
  '_api_folders_family-photos_op.json': ASSIGN_OK,
  'post_api_folders_check.json': CHECK_MISSING,
  'post_api_folders_family-photos_assign_preview.json': ASSIGN_PLAN,
  'post_api_folders_family-photos_assign_apply.json': ASSIGN_ACCEPTED,
  'post_api_folders_family-photos_undo_preview.json': UNDO_PLAN,
  'post_api_folders_media_recheck_preview.json': MEDIA_CHECK,
};

// ── Mealie: an app with a folder setting (assign from an app's settings) ──

const immich = pageInstances.find((i) => i.id === 'immich')!;
export const mealieInstance: InstanceView = {
  ...immich,
  id: MEALIE,
  template: MEALIE,
  default: true,
  hosts: { mealie: 'recipes.example.org' },
  access_group: 'users_mealie',
  admin_group: 'admin_mealie',
  project: 'pc-mealie',
  label: MEALIE_NAME,
  name: MEALIE_NAME,
  bypass: [],
};

const immichEntry = pageCatalogList.find((t) => t.id === 'immich')!;
export const mealieEntry: CatalogEntry = {
  ...immichEntry,
  id: MEALIE,
  template: MEALIE,
  instances: [MEALIE],
  manifest: { ...immichEntry.manifest, name: MEALIE_NAME, description: 'Mealie on your server.' },
};

/** GET /api/instances/mealie/settings: one path option, Images (the mockup's "Images → Shared folder"). */
export const mealiePanel: SettingsPanel = {
  ...sambaPanel,
  name: MEALIE_NAME,
  template: MEALIE,
  sections: ['General'],
  options: [
    {
      key: 'images',
      label: 'Images',
      type: 'path',
      section: 'General',
      applies: 'restart',
      effect: 'restart',
      default: '/data/mealie/images',
      default_display: '/data/mealie/images',
      description: 'Where Mealie keeps the recipe images.',
    },
  ],
  instance: {},
  instance_group_ids: {},
  person: {},
  groups: {},
  secrets: {},
  port_definitions: [],
  ports: {},
  records: {},
};

export const mealieSignIn: InstanceSignIn = {
  instance: MEALIE,
  name: MEALIE_NAME,
  takes_template: false,
  template: '',
  inherits: false,
  default: 'standard',
  choices: [],
  blocked: [],
};

// ── routeStorage ────────────────────────────────────────────────────

export interface StorageRoutes extends SettingsRoutes {
  /** How many times GET /api/folders was read. */
  folderReads(): number;
  /** How many times GET /api/instances/mealie/settings was read. */
  mealieReads(): number;
  /** The op stays running until opRelease(). */
  holdOp(): void;
  opRelease(): void;
}

const bodyOf = (r: Request): Record<string, unknown> => (r.postDataJSON() ?? {}) as Record<string, unknown>;
const idOf = (route: Route) => decodeURIComponent(new URL(route.request().url()).pathname.split('/')[3] ?? '');
const post = (route: Route) => route.request().method() === 'POST';

/** The mockup's plan for the uses asked: mealie's subfolder as sent (each subfolder its own plan_hash). */
function planFor(uses: FolderUse[]): AssignPlan {
  const m = uses.find((u) => u.instance === MEALIE);
  const sub = m?.subpath ?? '';
  if (sub === 'recipes') return ASSIGN_PLAN;
  return {
    ...ASSIGN_PLAN,
    uses: ASSIGN_PLAN.uses.map((u) => {
      if (u.instance !== MEALIE) return u;
      const { subpath: _drop, ...rest } = u;
      return sub ? { ...rest, subpath: sub } : rest;
    }),
    lines: ASSIGN_PLAN.lines.map((l) =>
      l === MEALIE_LINE ? `Mealie mounts it read-only ("Images"${sub ? `, subfolder ${JSON.stringify(sub)}` : ''}).` : l
    ),
    plan_hash: ASSIGN_HASH + ':' + (sub || '-'),
  };
}

const viewOf = (b: Record<string, unknown>): FolderView => ({
  id: String(b.id ?? ''),
  name: String(b.name ?? ''),
  path: String(b.path ?? ''),
  server: String(b.server ?? ''),
  description: String(b.description ?? ''),
  gid: typeof b.gid === 'number' ? b.gid : 60003,
  adopted: typeof b.gid === 'number',
  uses: [],
});

export async function routeStorage(page: Page, scenario: StorageScenario): Promise<StorageRoutes> {
  const routes = await routeSettings(page, scenario === 'impersonating' ? 'impersonating' : 'base');
  let folderReads = 0;
  let mealieReads = 0;
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (r.method() !== 'GET') return;
    if (u.pathname === '/api/folders') folderReads++;
    if (u.pathname === `/api/instances/${MEALIE}/settings`) mealieReads++;
  });

  // The list: as recorded (the fixture Hub serves it) until a write here changes it.
  const added: FolderView[] = [];
  const removed = new Set<string>();
  await page.route(on('/api/folders'), (route) => {
    const r = route.request();
    if (r.method() === 'GET') {
      if (scenario === 'empty') return answer(route, { folders: [] });
      if (scenario !== 'long' && !added.length && !removed.size) return route.fallback();
      const rec = (readRecorded('_api_folders.json') as { folders: FolderView[] }).folders;
      const list = rec
        .map((f) => (scenario === 'long' && f.id === 'family-photos' ? { ...f, path: LONG_PATH } : f))
        .filter((f) => !removed.has(f.id));
      return answer(route, { folders: [...list, ...added] });
    }
    if (r.method() !== 'POST') return route.fallback();
    // Create: 201 {folder, warnings: []} (R9).
    const view = viewOf(bodyOf(r));
    added.push(view);
    return answer(route, { folder: view, warnings: [] }, 201);
  });

  // Check path (a POST: refused while impersonating); missing-path's directory is missing until Create it.
  await page.route(on('/api/folders/check'), (route) => {
    if (!post(route)) return route.fallback();
    const b = bodyOf(route.request());
    const path = String(b.path ?? '');
    if (b.create === true) return answer(route, { ...CHECK_CREATED, path });
    if (scenario === 'missing-path') return answer(route, { ...(readRecorded('post_api_folders_check.json') as PathCheck), path });
    return answer(route, { ...CHECK_OK, path });
  });

  // Edit (PUT {folder}, R9) and Remove (204, or in-use's refusal).
  await page.route(on(/^\/api\/folders\/[^/]+$/), (route) => {
    const r = route.request();
    const id = idOf(route);
    if (r.method() === 'PUT') {
      const rec = (readRecorded('_api_folders.json') as { folders: FolderView[] }).folders.find((f) => f.id === id);
      return answer(route, { folder: { ...(rec ?? viewOf({ id })), ...bodyOf(r) } });
    }
    if (r.method() !== 'DELETE') return route.fallback();
    if (scenario === 'in-use' && id === 'scans') {
      return route.fulfill({
        status: 409,
        json: { error: SCANS_IN_USE },
        headers: { 'Cache-Control': 'no-store', 'X-Portcullis-Error-Kind': 'in_use', 'X-Portcullis-Error-By': 'instance:paperless' },
      });
    }
    removed.add(id);
    return route.fulfill({ status: 204, headers: { 'Cache-Control': 'no-store' } });
  });

  // The assignment: the preview per the uses sent, the apply 202 (or apply-409's refusal).
  await page.route(on('/api/folders/family-photos/assign/preview'), (route) => {
    if (!post(route)) return route.fallback();
    const uses = (bodyOf(route.request()).uses ?? []) as FolderUse[];
    const rec = readRecorded('post_api_folders_family-photos_assign_preview.json') as AssignPlan;
    const p = planFor(uses);
    return answer(route, p === ASSIGN_PLAN ? rec : p);
  });
  // The op: running, then its end.
  let current: 'assign' | 'undo' | null = null;
  let held = false;
  let reads = 0;
  await page.route(on('/api/folders/family-photos/assign/apply'), (route) => {
    if (!post(route)) return route.fallback();
    if (scenario === 'apply-409') return answer(route, { error: SETUP_CHANGED }, 409);
    current = 'assign';
    reads = 0;
    return answer(route, readRecorded('post_api_folders_family-photos_assign_apply.json'), 202);
  });

  // Undo last fix: its preview, the apply 202.
  await page.route(on('/api/folders/family-photos/undo/preview'), (route) =>
    post(route) ? answer(route, readRecorded('post_api_folders_family-photos_undo_preview.json')) : route.fallback()
  );
  await page.route(on('/api/folders/family-photos/undo/apply'), (route) => {
    if (!post(route)) return route.fallback();
    current = 'undo';
    reads = 0;
    const acc: OpAccepted = { ...ASSIGN_ACCEPTED, op_id: UNDO_OP_ID, op: 'folder_undo' };
    return answer(route, acc, 202);
  });

  await page.route(on(OP_POLL), (route) => {
    if (route.request().method() !== 'GET' || !current) return route.fallback();
    const opId = current === 'undo' ? UNDO_OP_ID : ASSIGN_OP_ID;
    if (held || reads++ === 0) {
      const running: OpRecord = { op: current === 'undo' ? 'folder_undo' : 'folder_assign', op_id: opId, at: NOW, ok: false, running: true };
      return answer(route, running);
    }
    if (current === 'undo') return answer(route, UNDO_OK);
    if (scenario === 'apply-failed') return answer(route, ASSIGN_FAILED);
    // The recorded ok record, from the fixture Hub.
    return route.fallback();
  });

  // Re-check identity: Media's check (any other folder: the same, as that folder), the apply {folder} (R9).
  await page.route(on(/^\/api\/folders\/[^/]+\/recheck\/(preview|apply)$/), (route) => {
    if (!post(route)) return route.fallback();
    const id = idOf(route);
    const rec = (readRecorded('_api_folders.json') as { folders: FolderView[] }).folders.find((f) => f.id === id) ?? viewOf({ id });
    if (route.request().url().endsWith('/apply')) return answer(route, { folder: rec });
    const c = readRecorded('post_api_folders_media_recheck_preview.json') as IdentityCheck;
    return answer(route, id === 'media' ? c : { ...c, folder: id, path: rec.path });
  });

  // Impersonating: the Hub refuses every request but GET and HEAD (R36;
  // internal/httpapi/middleware.go RefuseWhileImpersonated: http.Error's
  // text, 403, the kind header). Added last, so it wins over the routes above.
  if (scenario === 'impersonating') {
    await page.route(on(/^\/api\/folders(\/|$)/), (route) => {
      const m = route.request().method();
      if (m === 'GET' || m === 'HEAD') return route.fallback();
      return route.fulfill({
        status: 403,
        contentType: 'text/plain; charset=utf-8',
        body: IMP_REFUSAL + '\n',
        headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Portcullis-Error-Kind': 'impersonating' },
      });
    });
  }

  return {
    ...routes,
    folderReads: () => folderReads,
    mealieReads: () => mealieReads,
    holdOp: () => {
      held = true;
    },
    opRelease: () => {
      held = false;
    },
  };
}

/**
 * The instance page of mealie (assign from an app's settings), on top of
 * Plan 3's instance routes: mealie in the list and the catalog, its panel
 * (Images, a path option) and sign-in choices, no last op, one container.
 * routeInstance goes first: routeStorage's routes (added later) win.
 */
export async function routeMealie(page: Page, scenario: StorageScenario): Promise<StorageRoutes> {
  await routeInstance(page, scenario === 'impersonating' ? 'impersonating' : 'running');
  const routes = await routeStorage(page, scenario);
  const get = (p: string, json: () => unknown) =>
    page.route(on(p), (route) => (route.request().method() === 'GET' ? answer(route, json()) : route.fallback()));
  await get('/api/instances', () => [...pageInstances, mealieInstance]);
  await get('/api/templates', () => [...pageCatalogList, mealieEntry]);
  await get(`/api/instances/${MEALIE}/settings`, () => mealiePanel);
  await get(`/api/instances/${MEALIE}/signin`, () => mealieSignIn);
  await get(`/api/templates/lastop/${MEALIE}`, () => null);
  await get(`/api/templates/status/${MEALIE}`, () => [
    { name: 'pc-mealie-mealie-1', service: 'mealie', state: 'running', status: 'running (healthy)' },
  ]);
  return routes;
}
