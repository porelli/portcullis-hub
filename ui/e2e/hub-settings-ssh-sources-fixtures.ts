/**
 * Settings → SSH and Settings → Template sources' e2e scenarios (Plan 7g;
 * hub-settings-ssh-sources.spec.ts), after the approved
 * settings-ssh-sources.html mockup and the unit fixtures
 * (components/hub-settings/sources/test-helpers.tsx). Built on
 * routeSettings (the shared base, hub-settings-fixtures.ts' extension
 * contract).
 *
 * The fixture Hub answers the reads from its recorded files
 * (internal/httpapi/testdata/uismoke/next/hub/, each decoded into its
 * handler's Go type by TestUIFixtureHubShapes; RECORDED_SOURCES below, the
 * spec checks they equal this data):
 *
 * - _api_ssh_settings.json (GET /api/ssh/settings): Plan 6's, SSH on, 8 h,
 *   one user CA and one host CA key, the CLI sign-in client's problem;
 * - _api_sources.json (GET /api/sources): the mockup's portcullis (the
 *   default, jellyfin from it) and my-templates (credentials stay on the
 *   Hub: the cleaned URL only; recipes and wiki-team from it);
 * - _api_sources_sync.json (GET /api/sources/sync): the mockup's start-up
 *   sync, incomplete (my-templates kept the previous version), recipes
 *   missing its template.
 *
 * Every write is answered here in the real handler's shape, from a small
 * in-test Hub (the sources and the last sync as written so far): once a
 * write changed them, the reads answer that state instead of the files.
 *
 * Scenarios:
 * - base: the recorded answers; Add, Sync all and Remove succeed;
 * - ssh-fresh: SSH off; PUT /api/ssh/settings is refused with the
 *   fresh_auth_required kind until the proof (FRESH_CODE) comes (Review
 *   Focus 5); the session carries the fresh-auth client, the popup is
 *   Plan 2's routeFreshAuth;
 * - no-sources: GET /api/sources answers [];
 * - no-sync: GET /api/sources/sync answers {last: null} (Review Focus 4);
 * - sync-slow: POST /api/sources/sync waits until the spec calls
 *   releaseSync() (a sync that takes minutes: Review Focus 3), then the
 *   sync is ok;
 * - remove-in-use: the list also holds the mail provider's source (mail,
 *   stalwart from it); removing it is the Hub's 409 in_use by
 *   instance:stalwart (Review Focus 2);
 * - long: a LONG_CA_KEY (700 characters) and a source with a LONG_URL (120
 *   characters), for the 390 px check;
 * - impersonating: routeSettings' impersonating session (Review Focus 6):
 *   a write that got through would be the Hub's 403.
 */
import type { Page, Route } from '@playwright/test';
import type { SSHSettingsView, SourceSyncStatus, SourceView } from '@portcullis/api';
import { readRecorded } from './apps-fixtures';
import { answer, on, requestBody, routeSettings, NO_STORE, type SettingsRoutes } from './hub-settings-fixtures';
import { HUB_URL } from './fixtures-hub';
import { AUTHORIZE_URL, FRESH_CLIENT, FRESH_CODE, routeFreshAuth } from './updates-fixtures';

export type SSHSourcesScenario = 'base' | 'ssh-fresh' | 'no-sources' | 'no-sync' | 'sync-slow' | 'remove-in-use' | 'long' | 'impersonating';

export { FRESH_CODE };

// ── The recorded data ───────────────────────────────────────────────

export const DEFAULT_URL = 'https://github.com/porelli/portcullis-templates.git';
/** my-templates' cleaned URL (its stored one carries a credential: never sent). */
export const MINE_URL = 'https://git.example.org/me/templates.git';
/** The Hub's fixed words for a failed pull (internal/hub/sources.go SyncSources), never git's output. */
export const MINE_ERROR =
  'git pull --ff-only failed (unreachable remote, or local edits from Expert mode block the fast-forward; see the Hub log) — the previous version is kept';

export const RECORDED_SOURCE_LIST: SourceView[] = [
  { name: 'portcullis', url: DEFAULT_URL, credentials: false, default: true, apps: ['jellyfin'] },
  { name: 'my-templates', url: MINE_URL, credentials: true, default: false, apps: ['recipes', 'wiki-team'] },
];

/** The mockup's last sync: start-up, incomplete, 22 Dec 06:00 UTC (07:00 in the Hub's Europe/Rome), recipes missing. */
export const RECORDED_LAST: SourceSyncStatus = {
  trigger: 'startup',
  running: false,
  started_at: '2026-12-22T05:59:30Z',
  finished_at: '2026-12-22T06:00:00Z',
  started_unix: 1797919170,
  finished_unix: 1797919200,
  ok: false,
  sources: [
    { name: 'portcullis', ok: true, updated: true, before: 'aaaaaaaaaaaaaaaa', after: '3f4edb3e1a2c9d8e' },
    { name: 'my-templates', ok: false, updated: false, error: MINE_ERROR },
  ],
  missing_templates: ['recipes'],
};

/** Plan 6's SSH settings (_api_ssh_settings.json, reused). */
export const RECORDED_SSH = readRecorded('_api_ssh_settings.json') as SSHSettingsView;

/** Each recorded file of this suite and the data it must equal. */
export const RECORDED_SOURCES: Record<string, unknown> = {
  '_api_sources.json': RECORDED_SOURCE_LIST,
  '_api_sources_sync.json': { last: RECORDED_LAST },
};

/** "Now" for the suite: two days after the recorded sync. */
export const NOW = '2026-12-24T12:00:00Z';

/** The Sync all that ends while the spec waits (sync-slow): ok, at NOW's minute. */
export const SYNCED_LAST: SourceSyncStatus = {
  trigger: 'api',
  running: false,
  started_at: '2026-12-24T11:58:00Z',
  finished_at: '2026-12-24T12:00:00Z',
  started_unix: 1798113480,
  finished_unix: 1798113600,
  ok: true,
  sources: [
    { name: 'portcullis', ok: true, updated: false, before: '3f4edb3e1a2c9d8e', after: '3f4edb3e1a2c9d8e' },
    { name: 'my-templates', ok: true, updated: true, before: '0b1c2d3e4f5a6b7c', after: '9e8d7c6b5a4f3e2d' },
  ],
};

/** The mail provider's source (remove-in-use) and the Hub's refusal (internal/hub/sources.go RemoveSource). */
export const MAIL_SOURCE: SourceView = {
  name: 'mail',
  url: 'https://git.example.org/mail.git',
  credentials: false,
  default: false,
  apps: ['stalwart'],
};
export const MAIL_IN_USE = "stalwart is this server's mail provider: unwire it first (Settings → Mail)";

/** The long values (long): a 700-character CA key, a 120-character Git URL. */
export const LONG_CA_KEY = ('ssh-ed25519 ' + 'AAAAC3NzaC1lZDI1NTE5AAAAI'.repeat(30)).slice(0, 676) + ' portcullis-user-ca-long';
export const LONG_URL = 'https://git.example.org/' + 'a-very-long-group-name/'.repeat(3) + 'templates-of-the-family.git';
export const LONG_SOURCE: SourceView = { name: 'long-url', url: LONG_URL, credentials: false, default: false, apps: [] };

/** The fresh-sign-in refusal (the Hub's words; its kind in the header). */
export const FRESH_REFUSAL = 'a fresh sign-in is required';

// ── routeSSHSources ─────────────────────────────────────────────────

export interface SSHSourcesRoutes extends SettingsRoutes {
  /** The in-test Hub's SSH settings, sources and last sync as written so far. */
  readonly state: { ssh: SSHSettingsView; sources: SourceView[]; last: SourceSyncStatus | null };
  /** The fresh-auth authorize URLs the popup opened. */
  readonly authorizes: URL[];
  /** sync-slow: lets the held POST /api/sources/sync answer. */
  releaseSync(): void;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const bodyOf = (route: Route): Record<string, unknown> => (requestBody(route.request()) ?? {}) as Record<string, unknown>;
const method = (route: Route) => route.request().method();

/** internal/hub's scpRe: user@host:path. */
const SCP_RE = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:\S+$/;

/** A URL with a scheme, or null (a parse error, as the Hub's url.Parse). */
function parsed(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** The Hub's CleanSourceURL: scheme://host[:port]/path; an scp-style one as stored (but "(invalid URL)" with ? or #). */
function cleanSourceURL(raw: string): string {
  if (!raw.includes('://')) return SCP_RE.test(raw) && !/[?#]/.test(raw) ? raw : '(invalid URL)';
  const u = parsed(raw);
  return u?.host ? `${u.protocol}//${u.host}${u.pathname}` : '(invalid URL)';
}

/** The Hub's urlCarriesCredentials: a password, any http(s) user info, or a query (an ssh:// user alone is none). */
function urlCarriesCredentials(raw: string): boolean {
  if (!raw.includes('://')) return SCP_RE.test(raw) && /[?#]/.test(raw);
  const u = parsed(raw);
  if (!u) return false;
  const web = u.protocol === 'http:' || u.protocol === 'https:';
  // A bare "?" is still a query (Go's ForceQuery); URL.search drops it.
  return !!u.password || (web && !!u.username) || u.search !== '' || raw.split('#')[0]!.includes('?');
}

export async function routeSSHSources(page: Page, scenario: SSHSourcesScenario): Promise<SSHSourcesRoutes> {
  const routes = await routeSettings(page, scenario === 'impersonating' ? 'impersonating' : 'base');
  const authorizes: URL[] = [];
  const state = {
    ssh: clone(RECORDED_SSH),
    sources: clone(RECORDED_SOURCE_LIST),
    last: clone(RECORDED_LAST) as SourceSyncStatus | null,
  };
  // Until a write changes them (or the scenario does), the fixture Hub's files answer the reads.
  const own = { ssh: false, sources: false, last: false };
  if (scenario === 'ssh-fresh') {
    state.ssh = { ...state.ssh, enabled: false, problems: [] };
    own.ssh = true;
  }
  if (scenario === 'long') {
    state.ssh = { ...state.ssh, user_cas: [LONG_CA_KEY] };
    state.sources = [...state.sources, LONG_SOURCE];
    own.ssh = own.sources = true;
  }
  if (scenario === 'no-sources') {
    state.sources = [];
    own.sources = true;
  }
  if (scenario === 'remove-in-use') {
    state.sources = [...state.sources, MAIL_SOURCE];
    own.sources = true;
  }
  if (scenario === 'no-sync') {
    state.last = null;
    own.last = true;
  }

  // The fresh-auth popup (ssh-fresh): the session's client, Plan 2's authorize page.
  if (scenario === 'ssh-fresh') {
    await routeFreshAuth(page, authorizes);
    await page.route(on('/api/session'), async (route) => {
      if (method(route) !== 'GET') return route.fallback();
      const res = await route.fetch();
      const json = await res.json();
      json.fresh_auth = { authorize_url: AUTHORIZE_URL, client_id: FRESH_CLIENT, redirect_uri: HUB_URL };
      return route.fulfill({ response: res, json });
    });
  }

  // The reads.
  await page.route(on('/api/ssh/settings'), (route) => {
    const m = method(route);
    if (m === 'GET') return own.ssh ? answer(route, state.ssh) : route.fallback();
    if (m !== 'PUT') return route.fallback();
    const b = bodyOf(route);
    if (scenario === 'ssh-fresh' && b.code !== FRESH_CODE) {
      return route.fulfill({
        status: 403,
        contentType: 'text/plain; charset=utf-8',
        body: FRESH_REFUSAL + '\n',
        headers: { ...NO_STORE, 'X-Portcullis-Error-Kind': 'fresh_auth_required' },
      });
    }
    state.ssh = { ...state.ssh, enabled: !!b.enabled, default_ttl_hours: Number(b.default_ttl_hours) };
    own.ssh = true;
    return answer(route, state.ssh);
  });
  await page.route(on('/api/sources'), (route) => {
    if (method(route) !== 'GET') return route.fallback();
    return own.sources ? answer(route, state.sources) : route.fallback();
  });

  // Sync all (and its read): sync-slow holds the POST until releaseSync().
  let release: () => void = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  await page.route(on('/api/sources/sync'), async (route) => {
    if (method(route) === 'GET') return own.last ? answer(route, { last: state.last }) : route.fallback();
    if (method(route) !== 'POST') return route.fallback();
    if (scenario === 'sync-slow') await held;
    state.last = clone(SYNCED_LAST);
    own.last = true;
    return answer(route, { last: state.last, status: 'synced' });
  });

  // Add: what GET /api/sources then reads, as the Hub (CleanSourceURL, urlCarriesCredentials).
  await page.route(on('/api/sources/add'), (route) => {
    if (method(route) !== 'POST') return route.fallback();
    const b = bodyOf(route);
    const name = String(b.name ?? '');
    const raw = String(b.url ?? '');
    state.sources = [
      ...state.sources,
      { name, url: cleanSourceURL(raw), credentials: urlCarriesCredentials(raw), default: false, apps: [] },
    ];
    own.sources = true;
    return answer(route, { name, status: 'added' });
  });

  // Remove: the mail provider's source is refused (remove-in-use), else removed.
  await page.route(on('/api/sources/remove'), (route) => {
    if (method(route) !== 'POST') return route.fallback();
    const name = String(bodyOf(route).name ?? '');
    if (scenario === 'remove-in-use' && name === MAIL_SOURCE.name) {
      return route.fulfill({
        status: 409,
        json: { error: MAIL_IN_USE },
        headers: { ...NO_STORE, 'X-Portcullis-Error-Kind': 'in_use', 'X-Portcullis-Error-By': 'instance:stalwart' },
      });
    }
    state.sources = state.sources.filter((s) => s.name !== name);
    own.sources = true;
    return answer(route, { name, status: 'removed' });
  });

  return { ...routes, state, authorizes, releaseSync: () => release() };
}
