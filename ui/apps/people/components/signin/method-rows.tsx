'use client';

/**
 * <MethodRows>: the seven sign-in methods (web/mysignin.js methodRow /
 * methodsHtml), one row per method in the view's order: the name, the sub
 * line and tag (lib/signin/methods methodLine), the actions, the passkey
 * or authenticator list, then the method's panel (data-msi-panel). Every
 * label, model and date is text.
 *
 * Shared: the person page passes Reset password… and Issue for a
 * YubiKey…; 9e (one's own page) passes its own actions, key and app
 * actions. readOnlyBy (an administrator signed in as you) disables every
 * action, with READ_ONLY_REASON.
 */
import * as React from 'react';
import { Badge, READ_ONLY_REASON, useDay } from '@portcullis/ui';
import type { SignInAuthenticatorRow, SignInMethodRow, SignInPasskeyRow } from '@portcullis/api';
import { PASSKEY_KINDS, methodLine, type Mode, type SignInView } from '../../lib/signin/methods';

export interface MethodRowsProps {
  view: SignInView;
  mode: Mode;
  /** A method's actions (buttons with data-msi-act / data-act). */
  actions?: (m: SignInMethodRow) => React.ReactNode;
  /** What sits under a method's row: its certificates, its inline panel. */
  below?: (m: SignInMethodRow) => React.ReactNode;
  /** A passkey's actions (9e: Rename, data-cred + data-method). */
  keyActions?: (m: SignInMethodRow, k: SignInPasskeyRow) => React.ReactNode;
  /** An authenticator app's actions (9e: Rename, Replace, Remove, data-cred). */
  authActions?: (a: SignInAuthenticatorRow) => React.ReactNode;
  /** Set while an administrator is signed in as you: every action disabled. */
  readOnlyBy?: string;
}

function Acts({ readOnly, children }: { readOnly: boolean; children: React.ReactNode }) {
  if (!children) return null;
  if (!readOnly) return <div className="flex flex-wrap items-center gap-2">{children}</div>;
  return (
    <fieldset disabled title={READ_ONLY_REASON} data-write-blocked="" className="flex flex-wrap items-center gap-2">
      <legend className="sr-only">{READ_ONLY_REASON}</legend>
      {children}
    </fieldset>
  );
}

export function MethodRows({ view, mode, actions, below, keyActions, authActions, readOnlyBy }: MethodRowsProps) {
  const day = useDay();
  const ro = !!readOnlyBy;
  return (
    <div className="msi-methods divide-y divide-border">
      {(view.methods || []).map((m) => {
        const { sub, tag } = methodLine(m, view, mode, day);
        const keys = PASSKEY_KINDS.includes(m.id) && m.state !== 'unknown' && m.state !== 'off' ? m.passkeys || [] : [];
        const auths = m.id === 'totp' && m.state !== 'unknown' && m.state !== 'off' ? m.authenticators || [] : [];
        return (
          <div key={m.id} className="min-w-0 py-3">
            <div data-msi-method={m.id} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{m.label}</p>
                {sub && <p className="text-sm text-text-muted">{sub}</p>}
              </div>
              <Badge variant={tag.tone}>{tag.word}</Badge>
              <Acts readOnly={ro}>{actions?.(m)}</Acts>
            </div>
            {keys.length > 0 && (
              <ul className="msi-keys mt-2 space-y-1 text-sm">
                {keys.map((k) => {
                  const added = day(k.created_at);
                  return (
                    <li key={k.id} data-msi-key={k.id} className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="msi-key min-w-0 break-words">
                        {(k.label || 'unnamed') +
                          ' · ' +
                          (k.model || 'unknown model') +
                          (added ? ` · added ${added}` : '')}
                      </span>
                      <Acts readOnly={ro}>{keyActions?.(m, k)}</Acts>
                    </li>
                  );
                })}
              </ul>
            )}
            {auths.length > 0 && (
              <ul className="msi-keys msi-auths mt-2 space-y-1 text-sm">
                {auths.map((a) => {
                  const added = day(a.created_at);
                  return (
                    <li key={a.id} data-msi-auth={a.id} className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="msi-key min-w-0 break-words">
                        {(a.label || 'unnamed') + (added ? ` · added ${added}` : '')}
                      </span>
                      <Acts readOnly={ro}>{authActions?.(a)}</Acts>
                    </li>
                  );
                })}
              </ul>
            )}
            <div data-msi-panel={m.id}>{below?.(m)}</div>
          </div>
        );
      })}
    </div>
  );
}
