/**
 * The opener side of the fresh-auth popup (contract §5.1 "Fresh auth", §8;
 * F20, G11). Carried over from the old UI's web/freshauth.js.
 *
 * freshAuth(fa, opts) opens Keycloak's authorize URL (fa = {authorize_url,
 * client_id, redirect_uri}: the listener's fresh-auth client, the session's
 * fresh_auth) in a popup with response_type code, scope openid, prompt
 * login, max_age 0 (no ACR request: which methods count as fresh is the
 * Hub's proof rule, pc_fresh), a random state and nonce and the S256
 * challenge of a random PKCE verifier. Call it from the click itself: the
 * popup is opened before any await, so pop-up blockers allow it. {state,
 * nonce, verifier} live only in this flow's memory (never in storage) and
 * are forgotten at the end of every flow, on pagehide and after
 * FLOW_DEADLINE_MS. The popup lands on the listener's redirect URI
 * (https://people.<d>/signin on the people listener, https://hub.<d>/ on
 * the Hub's), whose callback (callback.ts, /freshauth-callback.js) posts
 * {type, code, state, error, kc_action_status} to this same-origin opener.
 * A message is accepted only from this origin, from the popup this flow
 * opened, of type portcullis-fresh-auth, with this flow's state; the flow
 * ends (listeners removed), then the promise resolves {kind: 'proof',
 * proof: {code, code_verifier, nonce}} for the caller to send. Writes no
 * markup; opts.onStatus gets the waiting text, and every failure rejects
 * with a FreshAuthError whose message is the text to show.
 *
 * Authenticator codes (contract §5.1):
 *   - pc_method: opts.pcMethod (an app's fresh_pc_method), else
 *     fa.pc_method: "totp" adds pc_method=totp, only on a proof flow; any
 *     other value is never sent. Keycloak then asks for the person's
 *     password (or key) and then a code from their authenticator app.
 *   - opts.refusal (else fa.refusal): the person can't pass the view's rule
 *     (final review M1): a proof flow opens nothing and rejects with it.
 *   - opts.kcAction opens one of Keycloak's application-initiated actions
 *     instead (KC_ACTION: + Add, Replace, Remove an authenticator app);
 *     anything else opens nothing. Its answer is the callback's
 *     kc_action_status: the promise resolves {kind: 'action', status}, never
 *     a proof (no proof is made or sent). Its callback may carry only
 *     kc_action_status (no state): it is accepted only from the popup this
 *     flow opened, and never with a code.
 */
import * as React from 'react';
import { useCallback } from 'react';
import { SessionContext } from '../shell/session-context';
import { FRESH_AUTH_MESSAGE_TYPE } from './callback';

const FLOW_DEADLINE_MS = 10 * 60 * 1000;
// The only kc_action values ever sent (contract §5.1).
const KC_ACTION = /^(CONFIGURE_TOTP(:[0-9a-f-]{36})?|delete_credential:[0-9a-f-]{36})$/;
const POPUP_NAME = 'portcullis-fresh-auth';
const POPUP_FEATURES = 'popup,width=520,height=720';

/** The listener's fresh-auth client (the session's fresh_auth), plus a view's own rule. */
export type FreshAuthInfo = {
  authorize_url: string;
  client_id: string;
  redirect_uri: string;
  pc_method?: string;
  refusal?: string;
};

export type FreshAuthOptions = {
  /** An application-initiated action (KC_ACTION only). */
  kcAction?: string;
  /** An app's fresh_pc_method (beats fa.pc_method). */
  pcMethod?: string;
  /** An app's fresh_refusal (beats fa.refusal). */
  refusal?: string;
  /** The waiting text, once the popup is open. */
  onStatus?: (text: string) => void;
};

/** What the Hub verifies (sent as-is with the confirmed request). */
export type FreshAuthProof = { code: string; code_verifier: string; nonce: string };

export type FreshAuthResult = { kind: 'proof'; proof: FreshAuthProof } | { kind: 'action'; status: string };

export type FreshAuthFailure =
  | 'unavailable'
  | 'refused'
  | 'blocked'
  | 'crypto'
  | 'timeout'
  | 'closed'
  | 'incomplete'
  | 'cancelled'
  // A fresh sign-in asked for while impersonating (people/fresh.ts): nothing opened.
  | 'impersonating';

/** A flow that ended without an answer; message is the text to show ('' for cancelled). */
export class FreshAuthError extends Error {
  readonly reason: FreshAuthFailure;
  constructor(reason: FreshAuthFailure, message: string) {
    super(message);
    this.name = 'FreshAuthError';
    this.reason = reason;
  }
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function randomB64(n: number): string {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return b64url(a);
}
async function s256(v: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
  return b64url(new Uint8Array(d));
}

type Flow = { popup: Window; end: (err: FreshAuthError | null) => void };

let flow: Flow | null = null; // the flow in progress (one at a time)

/** Close the popup and forget the flow in progress (its promise rejects 'cancelled'). */
export function cancelFreshAuth(): void {
  const f = flow;
  if (!f) return;
  if (!f.popup.closed) f.popup.close();
  f.end(new FreshAuthError('cancelled', ''));
}

export function freshAuth(fa: FreshAuthInfo | null | undefined, opts: FreshAuthOptions = {}): Promise<FreshAuthResult> {
  return new Promise<FreshAuthResult>((resolve, reject) => {
    const authorize = (fa && fa.authorize_url) || '';
    // https only, except on a plain-http page (the local harness).
    const okURL = /^https:\/\//i.test(authorize) || (location.protocol === 'http:' && /^http:\/\//i.test(authorize));
    if (!fa || !okURL || !fa.client_id || !fa.redirect_uri) {
      reject(new FreshAuthError('unavailable', "A fresh sign-in isn't available right now. Try again later."));
      return;
    }
    const kcAction = opts.kcAction === undefined ? '' : String(opts.kcAction);
    if (opts.kcAction !== undefined && !KC_ACTION.test(kcAction)) {
      reject(new FreshAuthError('refused', "That action isn't available here."));
      return;
    }
    // A proof flow the person can't pass opens nothing: the page says why
    // (final review M1). Actions never take it: they ask Keycloak's own re-auth.
    const refusal = opts.refusal !== undefined ? opts.refusal : fa.refusal;
    if (!kcAction && refusal) {
      reject(new FreshAuthError('refused', String(refusal)));
      return;
    }
    // A code is asked for only on a proof flow, never with an action.
    const pc = opts.pcMethod !== undefined ? opts.pcMethod : fa.pc_method;
    const codeFlow = !kcAction && pc === 'totp';
    cancelFreshAuth();
    const popup = window.open('', POPUP_NAME, POPUP_FEATURES);
    if (!popup) {
      reject(new FreshAuthError('blocked', 'Allow pop-ups for this page: the fresh sign-in opens in a small window.'));
      return;
    }
    const verifier = randomB64(64); // 86 characters (RFC 7636: 43–128)
    const state = randomB64(32);
    const nonce = randomB64(32);
    let timer: ReturnType<typeof setInterval> | undefined;

    const onMessage = (ev: MessageEvent) => {
      if (ev.origin !== location.origin) return;
      const d: unknown = ev.data;
      if (!d || typeof d !== 'object') return;
      const m = d as Record<string, unknown>;
      if (m.type !== FRESH_AUTH_MESSAGE_TYPE || typeof m.state !== 'string') return;
      if (flow !== mine || ev.source !== popup) return;
      // An action's callback may carry only kc_action_status (no state):
      // accepted from this flow's own popup, and never with a code.
      const stateless = !!kcAction && m.state === '' && !m.code;
      if (m.state !== state && !stateless) return;
      mine.end(null);
      const error = m.error ? String(m.error) : '';
      if (kcAction) {
        // No proof for an action: the code (if any) is never used.
        const status = typeof m.kc_action_status === 'string' ? m.kc_action_status : '';
        resolve({ kind: 'action', status: error && !status ? 'error' : status });
        return;
      }
      if (error || typeof m.code !== 'string' || !m.code) {
        reject(
          new FreshAuthError(
            'incomplete',
            "The sign-in didn't complete" + (error ? ' (' + error.slice(0, 100) + ')' : '') + ': nothing changed.'
          )
        );
        return;
      }
      resolve({ kind: 'proof', proof: { code: m.code, code_verifier: verifier, nonce } });
    };

    const mine: Flow = {
      popup,
      end: (err) => {
        if (flow !== mine) return;
        flow = null;
        if (timer !== undefined) clearInterval(timer);
        window.removeEventListener('message', onMessage);
        window.removeEventListener('pagehide', cancelFreshAuth);
        if (err) reject(err);
      },
    };
    flow = mine;
    window.addEventListener('message', onMessage);
    window.addEventListener('pagehide', cancelFreshAuth);
    opts.onStatus?.(
      codeFlow
        ? 'Sign in again in the sign-in window: your password (or key), then a code from your authenticator app…'
        : 'Sign in again in the sign-in window to continue…'
    );

    void s256(verifier).then(
      (challenge) => {
        if (flow !== mine) return;
        const u = new URL(authorize);
        const params: [string, string][] = [
          ['response_type', 'code'],
          ['client_id', fa.client_id],
          ['redirect_uri', fa.redirect_uri],
          ['scope', 'openid'],
          ['prompt', 'login'],
          ['max_age', '0'],
          ['state', state],
          ['nonce', nonce],
          ['code_challenge', challenge],
          ['code_challenge_method', 'S256'],
        ];
        for (const [k, v] of params) u.searchParams.set(k, v);
        if (kcAction) u.searchParams.set('kc_action', kcAction);
        else if (codeFlow) u.searchParams.set('pc_method', 'totp');
        popup.location.href = u.toString();
        // A popup closed without an answer cancels the flow (after a grace:
        // the callback posts, then closes).
        let closedAt = 0;
        const deadline = Date.now() + FLOW_DEADLINE_MS;
        timer = setInterval(() => {
          if (flow !== mine) return;
          if (Date.now() > deadline) {
            if (!popup.closed) popup.close();
            mine.end(new FreshAuthError('timeout', 'The sign-in took too long: nothing changed. Try again.'));
            return;
          }
          if (!popup.closed) return;
          if (!closedAt) {
            closedAt = Date.now();
            return;
          }
          if (Date.now() - closedAt < 1000) return;
          mine.end(new FreshAuthError('closed', 'The sign-in window was closed: nothing changed.'));
        }, 400);
      },
      (err: unknown) => {
        popup.close();
        mine.end(
          new FreshAuthError(
            'crypto',
            "This browser can't start a secure sign-in: " + (err instanceof Error ? err.message : String(err))
          )
        );
      }
    );
  });
}

/**
 * freshAuth with this listener's fresh-auth client (useSession().fresh_auth).
 * The returned function must be called from the click itself.
 */
export function useFreshAuth(): (opts?: FreshAuthOptions) => Promise<FreshAuthResult> {
  // The context, not useSession(): this module is in the VPN page's bundle,
  // which must not carry session.tsx's /api/session read.
  const session = React.useContext(SessionContext);
  if (!session) throw new Error('useFreshAuth() needs a <SessionProvider> above it');
  const fa = session.fresh_auth;
  return useCallback((opts?: FreshAuthOptions) => freshAuth(fa, opts), [fa]);
}
