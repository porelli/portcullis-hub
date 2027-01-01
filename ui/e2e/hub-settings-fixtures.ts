/**
 * The Hub Settings page's shared e2e fixtures (Plan 7: 7.0's shell, then
 * 7a–7g's sections). Not settings-fixtures.ts: that file is the instance
 * page's Settings tab (Plan 3c).
 *
 * The fixture Hub answers the static GETs (internal/httpapi/testdata/
 * uismoke/next/hub/); TestUIFixtureHubShapes decodes the three nav-counts
 * files into the Go navCounts type with no unknown field, and
 * settings-shell.spec.ts checks each equals its data below
 * (RECORDED_SETTINGS):
 *
 * - _api_nav-counts.json (base, the GET itself): the mockup's two reasons,
 *   network {1, warn, "1 domain needs attention"} and mail {1, warn, "a
 *   void of the mail passwords is owed"}, 2 warn in all;
 * - _api_nav-counts_danger.json (danger, routed here): base plus one
 *   offline server, servers {1, danger, "1 server offline"}, 3 danger;
 * - _api_nav-counts_none.json (none, routed here): settings null (a read
 *   error, or a caller who can't read it).
 *
 * routeSettings(page, scenario) routes the shell's scenarios:
 * - base: the recorded answers as they are;
 * - danger / none: GET /api/nav-counts answers that file;
 * - impersonating: the real session answer, signed in as someone else
 *   (Plan 2's pattern), with base's counts.
 * Nothing leaves the machine (every non-loopback request is aborted), and
 * every write the page sends to /api/ is recorded in `sent` (a request
 * listener: whichever route or the fixture Hub answers it): the shell
 * itself makes none.
 *
 * ── Extension contract for 7a–7g ──────────────────────────────────────
 * This file is the shared base: a sub-plan never edits it (so 7a–7g's
 * PRs don't conflict), and nor is settings-shell.spec.ts. Each creates its
 * own ui/e2e/hub-settings-<section>-fixtures.ts (signin, network, storage,
 * mail, ai, servers; 7g may keep ssh and sources in one
 * hub-settings-ssh-sources-fixtures.ts) that imports the shared pieces
 * from here and exports its own route<Section>, and its own spec asserts
 * what its section draws (settings-shell.spec.ts checks only frames and
 * roots):
 *
 *   import { answer, on, routeSettings, type SettingsRoutes } from './hub-settings-fixtures';
 *   export type <Section>Scenario = 'idle' | …;          // its own names
 *   export const <SECTION>_… = …;                         // its data
 *   export async function route<Section>(page: Page, scenario: <Section>Scenario):
 *     Promise<SettingsRoutes & { … }>  {
 *     const routes = await routeSettings(page, 'base');  // or 'impersonating'
 *     // then its own page.route(on('/api/…'), …) handlers (later routes
 *     // match first, so they win over routeSettings'); its writes land
 *     // in routes.sent anyway.
 *     return { ...routes, … };
 *   }
 *
 * - Its recorded files go under testdata/uismoke/next/hub/ with an entry
 *   in TestUIFixtureHubShapes, and their data in its own exported
 *   RECORDED_<SECTION> map (its spec checks them as RECORDED_SETTINGS is).
 * - Shared pieces (use them rather than copies): routeSettings,
 *   SettingsRoutes, SettingsScenario, Sent, on, isLoopback, answer,
 *   requestBody, NO_STORE, openSettings, isPhone, markDirty, the counts
 *   (SETTINGS_BASE / SETTINGS_DANGER, NAV_COUNTS_BASE / _DANGER / _NONE,
 *   the *_REASON words) and RECORDED_SETTINGS. A piece a section needs
 *   beyond these lives in its own file.
 * - routeSettings' scenarios and the base counts don't change in a
 *   sub-plan: a section that needs other counts routes /api/nav-counts in
 *   its own helper (registered after routeSettings, so it wins).
 */
import type { Page, Request, Route } from '@playwright/test';
import type { AttentionItem, NavCounts, SettingsAttention, SettingsTabAttention } from '@portcullis/api';
import type { Sent } from './apps-fixtures';
import { HUB_URL, HUB_HEADER } from './fixtures-hub';
import { expect } from './helpers';

export type SettingsScenario = 'base' | 'danger' | 'none' | 'impersonating';

/** Every write routeSettings saw (sub-plans add their own fields). */
export interface SettingsRoutes {
  readonly sent: Sent[];
}

// ── The counts ─────────────────────────────────────────────────────

const quiet: SettingsTabAttention = { count: 0, tone: '', reasons: [], items: [] };

/** The attention items each count is made of (the pages list them). */
export const NETWORK_ITEM: AttentionItem = {"key": "domain:team-b.example.org", "tone": "warn", "title": "team-b.example.org isn't ready (dns pending).", "action": "Open it under Domains on the Network tab to see what it waits for.", "href": "/settings/?section=network", "link": "Open Settings → Network", "at": null};
export const MAIL_ITEM: AttentionItem = {"key": "mail_void", "tone": "warn", "title": "A void of every mail password is owed.", "action": "Press Retry on the Mail tab's Mail server card.", "href": "/settings/?section=mail", "link": "Open Settings → Mail", "at": null};
export const SERVERS_ITEM: AttentionItem = {"key": "server_offline:nas-2", "tone": "danger", "title": "nas-2 is offline.", "action": "Check that the server is up and its agent runs (./portcullis worker status on it).", "href": "/settings/?section=servers", "link": "Open Settings → Servers", "at": null};
export const BACKUPS_CORE_ITEM: AttentionItem = {"key": "core_backup", "tone": "warn", "title": "The last offsite core backup is more than 26 hours old.", "action": "Run ./portcullis backup on the server, and check its timer: ./portcullis backup schedule --systemd.", "href": "/backups/?section=core", "link": "Open the core backup", "at": "2026-12-20T01:41:00Z"};
export const BACKUPS_SKIPPED_ITEM: AttentionItem = {"key": "schedule_skipped:nas-2", "tone": "warn", "title": "nas-2's scheduled instance backups are skipped: the server is unreachable.", "action": "Bring the server back, or change its schedule.", "href": "/settings/?section=servers", "link": "Open Settings → Servers", "at": "2026-12-27T03:00:00Z"};

export const NETWORK_REASON = '1 domain needs attention';
export const MAIL_REASON = 'a void of the mail passwords is owed';
export const SERVERS_REASON = '1 server offline';

/** base: the mockup's two reasons (every tab key present, as the Hub sends). */
export const SETTINGS_BASE: SettingsAttention = {
  tabs: {
    signin: quiet,
    network: { count: 1, tone: 'warn', reasons: [NETWORK_REASON], items: [NETWORK_ITEM] },
    storage: quiet,
    mail: { count: 1, tone: 'warn', reasons: [MAIL_REASON], items: [MAIL_ITEM] },
    ai: quiet,
    servers: quiet,
    ssh: quiet,
    sources: quiet,
  },
  count: 2,
  tone: 'warn',
};

/** danger: base and one offline server. */
export const SETTINGS_DANGER: SettingsAttention = {
  tabs: { ...SETTINGS_BASE.tabs, servers: { count: 1, tone: 'danger', reasons: [SERVERS_REASON], items: [SERVERS_ITEM] } },
  count: 3,
  tone: 'danger',
};

/** The other sources of the recorded nav-counts (Plan 5's doctor and backups counts). */
export const BACKUPS_NAV: NavCounts['backups'] = {
  core_stale: true,
  core_overdue: false,
  skipped_schedules: 1,
  items: [BACKUPS_CORE_ITEM, BACKUPS_SKIPPED_ITEM],
};
const OTHERS: Omit<NavCounts, 'settings'> = {
  backups: BACKUPS_NAV,
  doctor: { problems: 1, warnings: 3 },
};

export const NAV_COUNTS_BASE: NavCounts = { ...OTHERS, settings: SETTINGS_BASE };
export const NAV_COUNTS_DANGER: NavCounts = { ...OTHERS, settings: SETTINGS_DANGER };
export const NAV_COUNTS_NONE: NavCounts = { ...OTHERS, settings: null };

/** Each recorded file and the data it must equal. */
export const RECORDED_SETTINGS: Record<string, NavCounts> = {
  '_api_nav-counts.json': NAV_COUNTS_BASE,
  '_api_nav-counts_danger.json': NAV_COUNTS_DANGER,
  '_api_nav-counts_none.json': NAV_COUNTS_NONE,
};

// ── Shared pieces (7a–7g use these) ─────────────────────────────────

export type { Sent };

export const NO_STORE = { 'Cache-Control': 'no-store' };
/** The fixture Hub's host: anything else is aborted. */
export const isLoopback = (url: URL) => url.hostname === '127.0.0.1';

/** A route matcher: the loopback path p (exact, or a RegExp on the pathname). */
export const on =
  (p: string | RegExp) =>
  (url: URL): boolean =>
    isLoopback(url) && (typeof p === 'string' ? url.pathname === p : p.test(url.pathname));

export const answer = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json, headers: NO_STORE });

/** A request's JSON body (its raw text if it isn't JSON; null: none). */
export function requestBody(r: Request): unknown {
  const raw = r.postData();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** /settings/<query>: the shell is up, the h1 and the tablist are drawn. */
export async function openSettings(page: Page, query = '') {
  await page.goto(new URL(`settings/${query}`, HUB_URL).href);
  await expect(page.locator('header').getByText(HUB_HEADER)).toBeVisible();
  await expect(page.locator('#tab-settings h1')).toHaveText('Settings');
  await expect(page.getByRole('tablist', { name: 'Settings sections' })).toBeVisible();
}

/**
 * An e2e-only unsaved-work source, for the shell's guard checks while the
 * 7.0 placeholders have no card to edit: it finds the mounted
 * LeaveGuardProvider through React's fiber of the tablist (its context
 * value: the guard) and registers {dirty, name} under key (name null:
 * removes it), then snaps the URL as a real source's useLeaveGuard does on
 * each render (what Stay restores after a Back: call it after the tab
 * switch). No production hook: the page's code is untouched. A
 * sub-plan with real cards edits a field instead.
 */
export async function markDirty(page: Page, name: string | null, key = 'e2e') {
  const ok = await page.evaluate(
    ([name, key]) => {
      const el = document.querySelector('[role="tablist"]');
      if (!el) return false;
      const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      type Fiber = { return: Fiber | null; memoizedProps?: { value?: Record<string, unknown> } };
      let f = fk ? ((el as unknown as Record<string, Fiber>)[fk] ?? null) : null;
      for (; f; f = f.return) {
        const v = f.memoizedProps?.value;
        if (v && ['set', 'remove', 'ask', 'snap', 'clearOf'].every((m) => typeof v[m] === 'function')) {
          if (name === null) (v.remove as (k: string) => void)(key);
          else (v.set as (k: string, s: { dirty: boolean; name: string }) => void)(key, { dirty: true, name });
          // As useLeaveGuard does on each render of a real source: the URL
          // now is what Stay restores after a Back.
          (v.snap as () => void)();
          return true;
        }
      }
      return false;
    },
    [name, key] as const
  );
  expect(ok, 'the leave guard was found').toBe(true);
}

// ── routeSettings (7.0) ─────────────────────────────────────────────

export async function routeSettings(page: Page, scenario: SettingsScenario): Promise<SettingsRoutes> {
  const sent: Sent[] = [];

  // Nothing leaves the machine.
  await page.context().route(
    (url) => !isLoopback(url),
    (route) => route.abort()
  );

  // Every write to /api/ the page sends, whoever answers it (a request
  // listener, so a sub-plan's routes added later are recorded too).
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (r.method() !== 'GET' && r.method() !== 'HEAD' && isLoopback(url) && url.pathname.startsWith('/api/')) {
      sent.push({ method: r.method(), path: url.pathname, body: requestBody(r) });
    }
  });

  if (scenario === 'danger' || scenario === 'none') {
    const counts = scenario === 'danger' ? NAV_COUNTS_DANGER : NAV_COUNTS_NONE;
    await page.route(on('/api/nav-counts'), (route) =>
      route.request().method() === 'GET' ? answer(route, counts) : route.fallback()
    );
  }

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

  return { sent };
}
