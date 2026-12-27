/**
 * The fresh-auth popup callback (contract §5.1 "Fresh auth", F20, G11): the
 * one source for both listeners' landing pages. Carried over from the old
 * UI's web/freshauth-callback.js.
 *
 * This file is the source of `/freshauth-callback.js`: scripts/theme-init.mjs
 * transpiles it at build time into each app's public/ folder (with that app's
 * landing pages), and both root layouts load it with a synchronous
 * `<script src="/freshauth-callback.js">`, which the build moves to the very
 * top of <head> (scripts/hoist-theme-init.mjs). It therefore runs before any
 * other script of the page — Next's router, React, the session request — so
 * the code and state are gone from the URL before anything else can read,
 * log or send them. It is a file, not an inline script, so `script-src
 * 'self'` covers it and the CSP needs no hash. Keep it self-contained: no
 * imports, browser APIs only.
 *
 * The opener (opener.ts) sends Keycloak's authorize request with this
 * listener's redirect URI (https://people.<d>/signin, https://hub.<d>/);
 * Keycloak sends the popup back here with ?code=…&state=… (or ?error=…). The
 * code and state are dropped from the URL and history at once. Only a
 * same-origin opener (a guarded read of opener.location.origin: a
 * cross-origin opener throws) gets them, posted to exactly this origin; the
 * popup then closes. Without one, the parameters are ignored and the page
 * loads as usual. When it handled a callback the page stops loading (no
 * other script of it runs) and shows only "Signed in. You can close this
 * window." (close() may be refused). Both listeners answer with
 * Referrer-Policy: no-referrer. An application-initiated action
 * (authenticator apps: kc_action) comes back with Keycloak's
 * kc_action_status, forwarded as msg.kc_action_status ("" when absent); a
 * callback carrying only kc_action_status is handled too (contract §5.1).
 */

/** The message type the opener accepts. */
export const FRESH_AUTH_MESSAGE_TYPE = 'portcullis-fresh-auth';

/** What a handled callback's page shows. */
export const SIGNED_IN_TEXT = 'Signed in. You can close this window.';

/**
 * Each listener's landing pages: where its redirect URI (and the old UI's
 * pages that loaded the callback) lands. people's redirect URI is /signin
 * (the export serves it as /signin/, the query kept).
 */
export const FRESH_AUTH_LANDING = {
  hub: ['/'],
  people: ['/', '/signin', '/signin/'],
  // The VPN page's own export (Plan 9g): its redirect URI is https://people.<d>/vpn/.
  vpn: ['/vpn/', '/vpn'],
} as const;

/** The message posted to the opener. */
export type FreshAuthMessage = {
  type: typeof FRESH_AUTH_MESSAGE_TYPE;
  code: string;
  state: string;
  error: string;
  kc_action_status: string;
};

/**
 * Handle a fresh-auth callback on this page. True only when it posted the
 * answer to a same-origin opener (the page then stops loading and shows only
 * SIGNED_IN_TEXT); false when there is no callback here, or no same-origin
 * opener (the URL is scrubbed all the same, and the page loads as usual).
 */
export function handleFreshAuthCallback(win: Window = window): boolean {
  const loc = win.location;
  const q = new URLSearchParams(loc.search);
  if (!q.has('code') && !q.has('state') && !q.has('error') && !q.has('kc_action_status')) return false;
  const msg: FreshAuthMessage = {
    type: FRESH_AUTH_MESSAGE_TYPE,
    code: q.get('code') || '',
    state: q.get('state') || '',
    error: q.get('error') || '',
    kc_action_status: q.get('kc_action_status') || '',
  };
  // Gone from the URL and this history entry before anything else happens.
  win.history.replaceState(null, '', loc.pathname + loc.hash);
  let op: Window | null = null;
  try {
    const o = win.opener as Window | null;
    if (o && o !== win && o.location.origin === loc.origin) op = o;
  } catch {
    op = null; // a cross-origin opener: reading its location throws
  }
  if (!op) return false;
  op.postMessage(msg, loc.origin);
  win.close();
  // Nothing else of this page runs: the parser stops here (this script is
  // the first thing in <head>), so no app script ever loads in the popup.
  if (typeof win.stop === 'function') win.stop();
  const doc = win.document;
  const body = doc.body || doc.documentElement.appendChild(doc.createElement('body'));
  body.textContent = SIGNED_IN_TEXT;
  return true;
}

/**
 * The /freshauth-callback.js entry: handles a callback only on one of the
 * listener's landing pages (any other page keeps its query untouched).
 */
export function runFreshAuthCallback(win: Window, landing: readonly string[]): boolean {
  if (landing.indexOf(win.location.pathname) < 0) return false;
  return handleFreshAuthCallback(win);
}
