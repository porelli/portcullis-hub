'use client';

/**
 * <MySignInPage>: people.<domain>'s /signin/, the caller's own Sign-in
 * page (the mockup's signin.html page_; the old mysignin.js in self
 * mode): the header with its jump links, the seven method rows with the
 * self actions (#signin-root), the managed note, "Apps and what they
 * need", the mail card, the VPN and SSH pair, and the sign-in history.
 *
 * While an administrator is signed in as you (session.impersonation) the
 * methods card first says so (data-msi-readonly) and no self action is
 * drawn; reads, Refresh and Show older still work. A failed view read
 * says so with Try again; the other cards still load.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import {
  requestJSON,
  type BrowserCertAnswer,
  type MySignIn,
  type RenewedCertAnswer,
  type SignInAuthenticatorRow,
  type SignInMethodRow,
  type SignInPasskeyRow,
} from '@portcullis/api';
import { Button, useSession } from '@portcullis/ui';
import { JumpLinks, type JumpLink } from '../../jump-links';
import { MethodRows } from '../method-rows';
import { CertList } from '../cert-list';
import { PasswordSheet, removePassword } from './password-sheet';
import { RenameSheet } from './rename-sheet';
import { BrowserCertSheet } from './browser-cert-sheet';
import { OnceDialog, type OnceAnswer } from './once-dialog';
import { CSRSheet } from '../csr-sheet';
import { MyMailCard } from '../../mail/my-mail-card';
import { confirmRemoveAuthenticator, useAuthenticatorAction, type AuthNote } from './authenticators';
import { AppsNeed } from '../apps-need';
import { VPNCard } from '../vpn-card';
import { SignInHistory } from '../signin-history';
import { SignInStatus } from '../signin-status';
import { MySSHCard } from '../../ssh/ssh-card';
import { selfOffers } from '../../../lib/signin/self';
import { AuthActions, KeyActions, SelfActions, type SelfOpen } from './self-actions';
import { MY_SIGNIN_KEY, useSelfView } from './use-self-view';

export const JUMP: readonly JumpLink[] = [
  { id: 'msi-methods', label: 'Methods' },
  { id: 'msi-apps', label: 'Apps' },
  { id: 'msi-mail-h', label: 'Mail passwords' },
  { id: 'msi-vpn-h', label: 'VPN devices' },
  { id: 'myssh-root', label: 'SSH' },
  { id: 'msi-hist-h', label: 'History' },
];

const CARD = 'min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4';

export type Status = { text: string; warn?: boolean };

export function MySignInPage() {
  const session = useSession();
  // An ended impersonation names no administrator and is read-only all the same.
  const readOnlyBy = session.impersonation ? session.impersonation.admin || 'an administrator' : '';
  const { q, markRefresh, reload } = useSelfView();
  const [status, setStatus] = React.useState<Status>({ text: '' });
  const [open, setOpen] = React.useState<SelfOpen | null>(null);
  const view = q.data;
  const offers = React.useMemo(() => (view ? selfOffers(view, readOnlyBy) : null), [view, readOnlyBy]);

  const qc = useQueryClient();
  const [authNote, setAuthNote] = React.useState<AuthNote>({ text: '' });
  const reloadView = React.useCallback(
    () => reload().then(() => qc.getQueryData<MySignIn>(MY_SIGNIN_KEY)),
    [reload, qc]
  );
  const authAction = useAuthenticatorAction({ view, markRefresh, reload: reloadView, onNote: setAuthNote });
  const close = () => setOpen(null);

  // Runs inside the click: the lock actions without a sheet open their window here.
  const onOpen = (o: SelfOpen) => {
    setStatus({ text: '' });
    switch (o.kind) {
      case 'pw-remove':
        void removePassword().then((done) => {
          if (!done) return;
          setStatus({ text: 'Your password is removed.' });
          void reload();
        });
        return;
      case 'totp-add':
        void authAction('add', 'CONFIGURE_TOTP').catch(() => {});
        return;
      case 'totp-replace':
        void authAction('replace', `CONFIGURE_TOTP:${o.cred}`).catch(() => {});
        return;
      case 'totp-remove': {
        const impact = view?.methods.find((m) => m.id === 'totp')?.remove_impact || [];
        void confirmRemoveAuthenticator({ id: o.cred, label: o.label }, impact, authAction);
        return;
      }
      default:
        setOpen(o);
    }
  };
  const below = (m: SignInMethodRow) => {
    if (m.id === 'totp' && authNote.text) return <SignInStatus panel text={authNote.text} warn={authNote.warn} />;
    if (!view || (m.id !== 'browser_cert' && m.id !== 'yubikey_cert')) return null;
    const browser = m.id === 'browser_cert';
    return (
      <CertList
        view={view}
        kind={browser ? 'browser' : 'yubikey'}
        mode="self"
        onRevoke={browser && offers?.revokeOwnBrowser ? revokeOwn : undefined}
      />
    );
  };
  // Revoke… on one's own browser certificate (inside the confirm's approve).
  const revokeOwn = async (serial: string) => {
    await requestJSON(`/api/me/signin/certificates/${encodeURIComponent(serial)}`, { method: 'DELETE' });
    setStatus({ text: `Revoked ${serial}.` });
    void reload();
  };
  // The new browser certificate: straight from the POST into the dialog.
  const [once, setOnce] = React.useState<OnceAnswer | null>(null);
  const created = (answer: BrowserCertAnswer) => {
    setOpen(null);
    setOnce({ kind: 'browser_cert', answer });
    void reload();
  };

  const actions = (m: SignInMethodRow) =>
    view && offers ? <SelfActions m={m} view={view} offers={offers} onOpen={onOpen} /> : null;
  const keyActions = (m: SignInMethodRow, k: SignInPasskeyRow) =>
    offers ? <KeyActions m={m} k={k} offers={offers} onOpen={onOpen} /> : null;
  const authActions = (a: SignInAuthenticatorRow) =>
    offers ? <AuthActions a={a} offers={offers} onOpen={onOpen} /> : null;

  return (
    <div className="min-w-0 space-y-4 p-4 md:p-6">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">Sign-in</h1>
        <p className="text-sm text-text-muted">
          Your methods, what your apps need, your mail passwords and devices, and your sign-ins
        </p>
      </header>
      <JumpLinks items={JUMP} />

      <div id="signin-root">
        <section id="msi-methods" aria-labelledby="msi-methods-h" className={CARD}>
          <div>
            <h2 id="msi-methods-h" className="flex items-center gap-2 text-lg font-semibold">
              <KeyRound className="size-4" aria-hidden="true" />
              Your sign-in methods
            </h2>
            <p className="text-sm text-text-muted">
              What you can sign in with. Changes that matter ask you to sign in again first (the lock).
            </p>
          </div>
          {readOnlyBy && (
            <p
              data-msi-readonly=""
              role="note"
              className="msi-readonly rounded-md border border-border p-3 text-sm text-warn-text"
            >
              Changes are off while <b>{readOnlyBy}</b> is signed in as you.
            </p>
          )}
          {q.isError ? (
            <div role="alert" className="space-y-2">
              <p className="text-sm text-danger-text">
                {`Couldn’t load the sign-in methods: ${q.error instanceof Error ? q.error.message : String(q.error)}`}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => void q.refetch()}>
                Try again
              </Button>
            </div>
          ) : !view || !offers ? (
            <p className="text-sm text-text-muted">Loading…</p>
          ) : (
            <>
              {view.limits?.warning && <p className="text-sm text-warn-text">{view.limits.warning}</p>}
              <MethodRows
                view={view}
                mode="self"
                actions={actions}
                below={below}
                keyActions={keyActions}
                authActions={authActions}
              />
              {offers.managed && (
                <p className="text-sm text-text-muted">
                  This account’s certificates and password are managed from the server.
                </p>
              )}
              {offers.password && (
                <PasswordSheet
                  open={open?.kind === 'pw-change'}
                  onClose={close}
                  view={view}
                  onWindowEnded={markRefresh}
                  onSaved={() => void reload()}
                />
              )}
              {offers.rename && (
                <RenameSheet
                  open={open?.kind === 'pk-rename' || open?.kind === 'totp-rename'}
                  kind={open?.kind === 'totp-rename' ? 'authenticator' : 'passkey'}
                  cred={open?.kind === 'pk-rename' || open?.kind === 'totp-rename' ? open.cred : ''}
                  label={open?.kind === 'pk-rename' || open?.kind === 'totp-rename' ? open.label : ''}
                  onClose={close}
                  onRenamed={(label) => {
                    void reload();
                    setStatus({ text: `Renamed to “${label}”.` });
                  }}
                />
              )}
              {offers.createBrowser && (
                <BrowserCertSheet
                  open={open?.kind === 'bc-create'}
                  onClose={close}
                  view={view}
                  onWindowEnded={markRefresh}
                  onCreated={created}
                />
              )}
              {offers.renew && (
                <CSRSheet
                  mode="self"
                  user={view.user}
                  open={open?.kind === 'yk-renew'}
                  onOpenChange={(o) => !o && close()}
                  onIssue={async ({ csr }) => {
                    const r = await requestJSON<RenewedCertAnswer>('/api/me/signin/yubikey-certificate/renew', {
                      method: 'POST',
                      body: { csr },
                    });
                    void reload();
                    return r;
                  }}
                />
              )}
            </>
          )}
          <SignInStatus text={status.text} warn={status.warn} className="msi-status" />
        </section>
      </div>
      {once && <OnceDialog {...once} onClosed={() => setOnce(null)} />}

      {view && (
        <section id="msi-apps" aria-labelledby="msi-apps-h" className={CARD}>
          <AppsNeed apps={view.apps || []} />
        </section>
      )}

      <MyMailCard readOnly={!!readOnlyBy} freshAuth={view?.fresh_auth} />

      <div className="grid min-w-0 gap-4 md:grid-cols-2">
        <section aria-labelledby="msi-vpn-h" className={CARD}>
          <VPNCard source={{ list: '/vpn/api/devices' }} />
          <p>
            <a
              href="/vpn/"
              className="inline-flex items-center text-sm underline underline-offset-2"
              style={{ minHeight: 'var(--pc-touch)' }}
            >
              Add or manage your VPN devices →
            </a>
          </p>
        </section>
        <section id="myssh-root" className={CARD}>
          <MySSHCard />
        </section>
      </div>

      <section aria-labelledby="msi-hist-h" className={CARD}>
        <SignInHistory url="/api/me/signin/history" />
      </section>
    </div>
  );
}
