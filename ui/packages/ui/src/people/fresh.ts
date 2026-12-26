'use client';

/**
 * The people fresh sign-in (Plan 9.0 Review Focus 4): Plan 1's freshAuth
 * with this listener's client, except that no fresh sign-in starts while
 * impersonating. The returned function must be called from the click
 * itself (the popup opens before any await).
 *
 * - While useSession().impersonation is set it rejects with
 *   FreshAuthError('impersonating') and never calls window.open, whatever
 *   fa or opts say. (The Hub also refuses an impersonated proof with kind
 *   impersonating; and the session's fresh_auth is null then.)
 * - Otherwise it is freshAuth(fa ?? session.fresh_auth, opts): a refusal
 *   (fa.refusal / opts.refusal) opens nothing and says why, and only the
 *   KC_ACTION allowlist opens an action.
 * - Unmount cancels the flow this hook started (never another's).
 */
import * as React from 'react';
import { useChrome } from '../shell/chrome-context';
import { SessionContext } from '../shell/session-context';
import {
  freshAuth,
  cancelFreshAuth,
  FreshAuthError,
  type FreshAuthInfo,
  type FreshAuthOptions,
  type FreshAuthResult,
} from '../freshauth/opener';

export const IMPERSONATING_FRESH_TEXT = "A fresh sign-in can't be made while you're signed in as someone else.";

// The hook instance whose flow is the newest one started here (a newer
// flow cancels the older one at once, before its promise settles).
let newest: object | null = null;

export function usePeopleFresh(fa?: FreshAuthInfo | null): (opts?: FreshAuthOptions) => Promise<FreshAuthResult> {
  // The chrome's facts (the full session, or the VPN page's reduced one);
  // the full session's fresh_auth only when fa isn't given (the VPN page
  // always gives its devices view's).
  const impersonating = !!useChrome().impersonation;
  const session = React.useContext(SessionContext);
  const info = fa ?? session?.fresh_auth ?? null;
  // The flow this hook started, while it runs.
  const mine = React.useRef<Promise<FreshAuthResult> | null>(null);

  React.useEffect(
    () => () => {
      // Only while ours runs and no newer one replaced it.
      if (mine.current && newest === mine) {
        newest = null;
        cancelFreshAuth();
      }
    },
    []
  );

  return React.useCallback(
    (opts?: FreshAuthOptions) => {
      if (impersonating) return Promise.reject(new FreshAuthError('impersonating', IMPERSONATING_FRESH_TEXT));
      const p = freshAuth(info, opts);
      mine.current = p;
      newest = mine;
      const clear = () => {
        if (mine.current === p) mine.current = null;
      };
      p.then(clear, clear);
      return p;
    },
    [impersonating, info]
  );
}
