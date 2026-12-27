'use client';

/**
 * Authenticator apps on one's own page (the old kcAction /
 * removeAuthenticator): + Add, Replace… and Remove… never go through a
 * Hub route. Each opens one of Keycloak's actions in the fresh-sign-in
 * window, from the click itself (usePeopleFresh with kcAction):
 *   add → CONFIGURE_TOTP, replace → CONFIGURE_TOTP:<id>,
 *   remove → delete_credential:<id>.
 * When the window ends the view is read again with ?refresh=1 and the
 * words say how it went (authActionWords: a toast on success, else the
 * status line). While impersonating usePeopleFresh rejects before any
 * window (FreshAuthError 'impersonating').
 */
import * as React from 'react';
import { Lock } from 'lucide-react';
import type { MySignIn } from '@portcullis/api';
import { FreshAuthError, confirm, toast, usePeopleFresh } from '@portcullis/ui';
import { authActionWords, type AuthDone } from '../../../lib/signin/self';

export const AUTH_WAIT =
  'Sign in again in the sign-in window: your password (or key), then set up the app by scanning its QR code…';

export type AuthNote = { text: string; warn?: boolean };

export interface AuthActionDeps {
  view: Pick<MySignIn, 'fresh_auth' | 'methods'> | undefined;
  /** The next view read adds ?refresh=1. */
  markRefresh: () => void;
  /** Reads the view again; resolves with the new one. */
  reload: () => Promise<Pick<MySignIn, 'methods'> | undefined>;
  /** The totp row's line: the wait words, a window failure, a failed action ('' clears it). */
  onNote: (n: AuthNote) => void;
}

const appsOf = (v: Pick<MySignIn, 'methods'> | undefined) =>
  ((v?.methods || []).find((m) => m.id === 'totp')?.authenticators || []).length;

/** (what, kcAction) → the flow's promise; call it from the click itself. */
export function useAuthenticatorAction(deps: AuthActionDeps): (what: AuthDone, action: string) => Promise<void> {
  const fresh = usePeopleFresh(deps.view?.fresh_auth);
  const ref = React.useRef(deps);
  React.useLayoutEffect(() => {
    ref.current = deps;
  });
  return React.useCallback(
    (what: AuthDone, action: string) => {
      const d = ref.current;
      const before = appsOf(d.view);
      // The window opens here, before any await.
      const p = fresh({ kcAction: action });
      d.onNote({ text: AUTH_WAIT });
      return p.then(
        async (r) => {
          if (r.kind !== 'action') {
            d.onNote({ text: '' });
            return;
          }
          d.markRefresh();
          const now = await d.reload();
          const w = authActionWords(what, r.status, before, appsOf(now));
          if (r.status === 'success') {
            d.onNote({ text: '' });
            toast.success(w.text);
          } else d.onNote({ text: w.text, warn: !w.ok });
        },
        (e: unknown) => {
          const msg = e instanceof Error ? e.message : String(e);
          d.onNote({ text: msg, warn: !!msg && !(e instanceof FreshAuthError && e.reason === 'cancelled') });
          throw e;
        }
      );
    },
    [fresh]
  );
}

/**
 * Remove… on an authenticator app: the impact of removing the last one
 * first, then Keycloak's own removal, started inside the approve click.
 */
export function confirmRemoveAuthenticator(
  a: { id: string; label: string },
  impact: readonly string[],
  run: (what: AuthDone, action: string) => Promise<void>
): Promise<boolean> {
  const name = a.label || 'unnamed';
  const lines: React.ReactNode[] = [];
  if (impact.length) {
    lines.push(
      React.createElement('p', { key: 'i' }, `It is your last one: you could no longer open ${impact.join(', ')}.`)
    );
  }
  lines.push(React.createElement('p', { key: 'f' }, 'A fresh sign-in follows.'));
  return confirm({
    title: `Remove the authenticator app “${name}”?`,
    body: React.createElement(React.Fragment, null, ...lines),
    confirmLabel: React.createElement(
      React.Fragment,
      null,
      React.createElement(Lock, { className: 'size-4', 'aria-hidden': true }),
      'Remove'
    ),
    danger: true,
    onApprove: () => {
      // The window opens inside this click; the dialog closes at once.
      void run('remove', `delete_credential:${a.id}`).catch(() => {});
      return Promise.resolve();
    },
  });
}
