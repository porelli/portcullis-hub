/**
 * The old UI's hash links (web/index.html's ROUTES and peopleRedirect,
 * people.html / directory.js's hash routes) mapped onto the new apps'
 * query-parameter routes. The table is legacy.json; the Go test
 * TestEveryEmittedHashHasANewRoute checks every hash the Hub hands out
 * (mail, notifications, CLI and MCP text) against it.
 *
 * An entry:
 * - `hash`: a regex over the hash without its '#', in the subset Go's
 *   regexp shares with JavaScript (anchored, no lookarounds).
 * - `to`: the target in the `app`'s export: a fixed path (never a runtime
 *   id) and query params whose value is a literal or `$N` (a capture,
 *   percent-decoded once, then encoded into the value; empty or absent
 *   captures drop the param).
 * - `from`: the root pages that follow it (the old Hub page only routed
 *   its own hashes and the Users & Groups ones; the people page its own).
 * - `query`: a captured old query string passed through, the `keep` keys
 *   only, re-encoded; the fixed params win.
 * - `examples`: [old hash, new path] pairs, checked by legacy.test.ts.
 */
import table from './legacy.json';

export type App = 'hub' | 'people';

export interface LegacyEntry {
  hash: string;
  to: string;
  app: App;
  from: App[];
  query?: { capture: number; keep: string[] };
  examples: [string, string][];
}

export const LEGACY: readonly LegacyEntry[] = table as LegacyEntry[];

/**
 * Every path legacy.json may target, per app: 'built' when the page exists
 * now (legacy.test.ts checks it), else the plan that builds it.
 */
export const ROUTES: Record<App, Record<string, 'built' | `plan ${number}`>> = {
  hub: {
    '/apps/': 'built',
    '/apps/instance/': 'built',
    '/apps/marketplace/': 'plan 3',
    '/updates/': 'built',
    '/backups/': 'built',
    '/doctor/': 'built',
    '/usage/': 'built',
    '/live/': 'built',
    '/access/': 'built',
    '/settings/': 'built',
    '/audit/': 'built',
  },
  people: {
    '/': 'built',
    '/people/': 'plan 9',
    '/groups/': 'built',
    '/org/': 'plan 9',
    '/setup/': 'plan 9',
    '/my-apps/': 'built',
    '/ssh/': 'plan 9',
  },
};

export const ROUTE_PATHS: Record<App, readonly string[]> = {
  hub: Object.keys(ROUTES.hub),
  people: Object.keys(ROUTES.people),
};

const compiled = LEGACY.map((e) => ({ e, re: new RegExp(e.hash) }));

function decode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/**
 * The new route of an old hash (without its '#') on `from`'s root page:
 * the target app and its path (with query), or null when it isn't an old
 * link there. A capture that isn't valid percent-encoding goes to the
 * target app's home, as the old pages did.
 */
export function resolveLegacyHash(hash: string, from: App): { app: App; path: string } | null {
  if (!hash) return null;
  for (const { e, re } of compiled) {
    if (!e.from.includes(from)) continue;
    const m = re.exec(hash);
    if (!m) continue;
    const q = e.to.indexOf('?');
    const path = q < 0 ? e.to : e.to.slice(0, q);
    const params: [string, string][] = [];
    for (const pair of q < 0 ? [] : e.to.slice(q + 1).split('&')) {
      const eq = pair.indexOf('=');
      const key = pair.slice(0, eq);
      const tmpl = pair.slice(eq + 1);
      const cap = /^\$(\d)$/.exec(tmpl);
      let value: string | null = tmpl;
      if (cap) {
        const raw = m[Number(cap[1])];
        value = raw ? decode(raw) : '';
        if (value === null) return { app: e.app, path: '/' };
      }
      if (value) params.push([key, value]);
    }
    if (e.query) {
      const old = new URLSearchParams(m[e.query.capture] ?? '');
      for (const key of e.query.keep) {
        const value = old.get(key);
        if (value && !params.some(([k]) => k === key)) params.push([key, value]);
      }
    }
    const qs = params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    return { app: e.app, path: qs ? `${path}?${qs}` : path };
  }
  return null;
}

export interface LegacyContext {
  /** The app whose root page this is. */
  app: App;
  /** The session's people_url: cross-app targets resolve against it. */
  peopleURL?: string;
  /** The Hub's URL, if a people page ever sends an old Hub link there. */
  hubURL?: string;
}

/**
 * The session's people_url as a base for cross-app targets, or '' when it
 * isn't safe: it must parse as an absolute URL, https (http only on an
 * http page), with no ASCII control character or whitespace anywhere
 * (browsers strip a tab or newline, so `https://\tevil` would land on
 * evil), no userinfo, query or fragment, and it must spell its own origin
 * exactly (no backslash, case or default-port tricks). Trailing slashes of
 * its path are trimmed.
 */
function baseURL(u: string | undefined, protocol: string): string {
  const s = typeof u === 'string' ? u : '';
  if (!s || /[\u0000-\u0020\u007f]/.test(s)) return '';
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && protocol === 'http:')) return '';
  if (url.username || url.password || url.search || url.hash || s.includes('?') || s.includes('#')) return '';
  if (!s.startsWith(url.origin + '/') && s !== url.origin) return '';
  return (url.origin + url.pathname).replace(/\/+$/, '');
}

/**
 * Where a root page sends an old hash link, for location.replace (so Back
 * doesn't return to it): a relative path in the same app, an absolute URL
 * in the other one, or null to render the page. Never while a fresh-auth
 * ?code or state is in the URL (the callback scrubs it first; this is the
 * belt to that). Every root page calls it before rendering.
 */
export function redirectLegacyHash(
  loc: { hash: string; search: string; protocol?: string },
  ctx: LegacyContext,
): string | null {
  const search = new URLSearchParams(loc.search);
  if (search.has('code') || search.has('state')) return null;
  const r = resolveLegacyHash(loc.hash.replace(/^#/, ''), ctx.app);
  if (!r) return null;
  if (r.app === ctx.app) return r.path;
  const base = baseURL(r.app === 'people' ? ctx.peopleURL : ctx.hubURL, loc.protocol ?? 'https:');
  return base ? base + r.path : null;
}
