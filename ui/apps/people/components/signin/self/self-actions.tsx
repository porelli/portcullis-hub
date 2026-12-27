'use client';

/**
 * One's own Sign-in page: the self actions of a method row (the mockup's
 * methods('self'); the old methodRow / keyList / authList in self mode).
 * What they offer comes from selfOffers (a hint: the Hub refuses each
 * route on its own); a switched-off method has none, and while read-only
 * (an administrator signed in as you) no offer is set, so nothing is
 * drawn. Every action is a <Button write>, and onOpen runs inside the
 * click (the lock actions start their fresh sign-in there).
 */
import * as React from 'react';
import { ExternalLink, Lock, Pencil } from 'lucide-react';
import type { MySignIn, SignInAuthenticatorRow, SignInMethodRow, SignInPasskeyRow } from '@portcullis/api';
import { Button } from '@portcullis/ui';
import { PASSKEY_KINDS } from '../../../lib/signin/methods';
import { accountURL, browserCertLimit, mayAddCode, type SelfOffers } from '../../../lib/signin/self';
import { activeCert, certsOf } from '../../../lib/signin/methods';

export type SelfOpen =
  | { kind: 'pw-change' }
  | { kind: 'pw-remove' }
  | { kind: 'pk-rename'; cred: string; label: string }
  | { kind: 'totp-add' }
  | { kind: 'totp-rename'; cred: string; label: string }
  | { kind: 'totp-replace'; cred: string }
  | { kind: 'totp-remove'; cred: string; label: string }
  | { kind: 'bc-create' }
  | { kind: 'yk-renew' };

export interface SelfActionsProps {
  m: SignInMethodRow;
  view: MySignIn;
  offers: SelfOffers;
  /** Called inside the click. */
  onOpen: (o: SelfOpen) => void;
}

const LockIcon = () => <Lock className="size-4" aria-hidden="true" />;

/** A method row's own actions. */
export function SelfActions({ m, view, offers, onOpen }: SelfActionsProps) {
  if (m.state === 'off' || m.on !== true) return null;
  if (m.id === 'password') {
    if (!offers.password) return null;
    if (m.state === 'set') {
      return (
        <>
          <Button
            type="button"
            variant="outline"
            size="sm"
            write
            data-msi-act="pw-change"
            onClick={() => onOpen({ kind: 'pw-change' })}
          >
            <LockIcon />
            Change…
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            write
            data-msi-act="pw-remove"
            className="text-danger-text"
            onClick={() => onOpen({ kind: 'pw-remove' })}
          >
            Remove…
          </Button>
        </>
      );
    }
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        write
        data-msi-act="pw-change"
        onClick={() => onOpen({ kind: 'pw-change' })}
      >
        <LockIcon />
        Set…
      </Button>
    );
  }
  if (PASSKEY_KINDS.includes(m.id)) {
    const href = offers.addPasskey ? accountURL(view) : '';
    if (!href) return null;
    return (
      <Button asChild variant="outline" size="sm">
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title="opens your account page in a new tab"
          data-msi-add={m.id}
        >
          + Add
          <ExternalLink className="size-3.5" aria-hidden="true" />
          <span className="sr-only">(opens your account page in a new tab)</span>
        </a>
      </Button>
    );
  }
  if (m.id === 'totp') {
    if (!offers.authenticators || m.state === 'unknown') return null;
    const n = (m.authenticators || []).length;
    const max = view.max_authenticators || 3;
    if (n >= max) return <span className="text-sm text-text-muted">{`${max} set up: the most allowed`}</span>;
    if (!mayAddCode(view)) {
      return (
        <span data-msi-askadmin="" className="text-sm text-text-muted">
          Ask your admin for a setup link: adding a code first needs a passkey or YubiKey.
        </span>
      );
    }
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        write
        data-msi-act="totp-add"
        onClick={() => onOpen({ kind: 'totp-add' })}
      >
        <LockIcon />+ Add authenticator app
      </Button>
    );
  }
  if (m.id === 'browser_cert') {
    if (!offers.createBrowser) return null;
    const lim = browserCertLimit(view);
    if (lim.full) {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" write disabled data-msi-act="bc-create" aria-describedby="msi-bc-full">
            Create…
          </Button>
          <span id="msi-bc-full" className="locked9 inline-flex items-center gap-1 text-sm text-text-muted">
            <LockIcon />
            {`You have the most allowed (${lim.max}): revoke one first.`}
          </span>
        </div>
      );
    }
    return (
      <Button type="button" size="sm" write data-msi-act="bc-create" onClick={() => onOpen({ kind: 'bc-create' })}>
        <LockIcon />
        Create…
      </Button>
    );
  }
  if (m.id === 'yubikey_cert') {
    if (!offers.renew || m.state === 'unknown') return null;
    if (!certsOf(view, 'yubikey').some(activeCert)) return null;
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        write
        data-msi-act="yk-renew"
        onClick={() => onOpen({ kind: 'yk-renew' })}
      >
        Renew…
      </Button>
    );
  }
  return null;
}

/** A passkey's Rename (offers.rename). */
export function KeyActions({
  m,
  k,
  offers,
  onOpen,
}: {
  m: SignInMethodRow;
  k: SignInPasskeyRow;
  offers: SelfOffers;
  onOpen: (o: SelfOpen) => void;
}) {
  if (!offers.rename || !k.id) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      write
      data-msi-act="pk-rename"
      data-cred={k.id}
      data-method={m.id}
      onClick={() => onOpen({ kind: 'pk-rename', cred: k.id, label: k.label || '' })}
    >
      <Pencil className="size-4" aria-hidden="true" />
      Rename
      <span className="sr-only"> {k.label || 'unnamed'}</span>
    </Button>
  );
}

/** An authenticator app's Rename, Replace… and Remove… (offers.authenticators). */
export function AuthActions({
  a,
  offers,
  onOpen,
}: {
  a: SignInAuthenticatorRow;
  offers: SelfOffers;
  onOpen: (o: SelfOpen) => void;
}) {
  if (!offers.authenticators || !a.id) return null;
  const name = a.label || 'unnamed';
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        write
        data-msi-act="totp-rename"
        data-cred={a.id}
        onClick={() => onOpen({ kind: 'totp-rename', cred: a.id, label: a.label || '' })}
      >
        <Pencil className="size-4" aria-hidden="true" />
        Rename
        <span className="sr-only"> {name}</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        write
        data-msi-act="totp-replace"
        data-cred={a.id}
        onClick={() => onOpen({ kind: 'totp-replace', cred: a.id })}
      >
        <LockIcon />
        Replace…
        <span className="sr-only"> {name}</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        write
        data-msi-act="totp-remove"
        data-cred={a.id}
        className="text-danger-text"
        onClick={() => onOpen({ kind: 'totp-remove', cred: a.id, label: a.label || '' })}
      >
        <LockIcon />
        Remove…
        <span className="sr-only"> {name}</span>
      </Button>
    </>
  );
}
