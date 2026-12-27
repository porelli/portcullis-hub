'use client';

/**
 * <SignInCard>: a person's Sign-in card (the mockup's signin_card; the
 * old person-mode mysignin.js), from GET /api/directory/users/{u}/signin.
 * What it offers is exactly the view's `can` (the Hub re-checks): Reset
 * password… on the Password row, Issue for a YubiKey… on the YubiKey
 * certificate row, Revoke… on each live certificate, the account actions,
 * the password hint; then sign in as (Task 7's slot), the apps and what
 * they need, and the sign-in history.
 *
 * A read error shows Try again in the old fallback's place. A fresh
 * sign-in in progress is cancelled on unmount and on every read again.
 */
import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { KeyRound, Lock } from 'lucide-react';
import { api, requestJSON, unwrap, type PersonSignIn, type SignInMethodRow } from '@portcullis/api';
import { Button, cancelFreshAuth, personHref, type ShownOnceBox } from '@portcullis/ui';
import { MethodRows } from '../signin/method-rows';
import { CertList } from '../signin/cert-list';
import { CSRSheet } from '../signin/csr-sheet';
import { AppsNeed } from '../signin/apps-need';
import { SignInHistory, signinHistoryKey } from '../signin/signin-history';
import { SignInStatus } from '../signin/signin-status';
import type { IssuedCert } from '../signin/pem-panel';
import { PersonActions } from './person-actions';
import { PasswordHint, PasswordSheet } from './password-sheet';
import { SetupLinkDialog } from './setup-link-dialog';

export const personSignInKey = (u: string) => ['person-signin', u] as const;

/** GET /api/directory/users/{u}/signin (the Sign-in card's view; its `can` gates the Mail and Access cards too). */
export function usePersonSignIn(user: string, enabled = true) {
  return useQuery({
    queryKey: personSignInKey(user),
    retry: false,
    enabled,
    queryFn: async () =>
      unwrap<PersonSignIn>(
        await api.GET('/api/directory/users/{username}/signin', { params: { path: { username: user } } })
      ),
  });
}

export interface SignInCardProps {
  user: string;
  /** The person is an administrator. */
  admin: boolean;
  self?: boolean;
  serverInvite?: string;
  /** The directory's password_on / authenticator_on (admins' view; false otherwise). */
  passwordOn: boolean;
  authenticatorOn: boolean;
  /** ?action=password | invite: opened once when the view allows it. */
  action?: string | null;
  onSecret: (box: ShownOnceBox) => void;
  /** Task 7: the sign-in-as row, given the view. */
  impersonation?: (view: PersonSignIn, reload: () => void) => React.ReactNode;
}

const enc = encodeURIComponent;

export function SignInCard({
  user,
  admin,
  serverInvite,
  passwordOn,
  authenticatorOn,
  action,
  onSecret,
  impersonation,
}: SignInCardProps) {
  const qc = useQueryClient();
  const router = useRouter();
  const q = usePersonSignIn(user);
  const [status, setStatus] = React.useState<{ text: string; warn?: boolean }>({ text: '' });
  const [dialog, setDialog] = React.useState<'invite' | 'password' | 'issue' | null>(null);

  // A fresh sign-in in progress ends with the card.
  React.useEffect(() => () => cancelFreshAuth(), []);
  const reload = React.useCallback(() => {
    cancelFreshAuth();
    void qc.invalidateQueries({ queryKey: personSignInKey(user) });
    void qc.invalidateQueries({ queryKey: signinHistoryKey(`/api/directory/users/${enc(user)}/signin/history`) });
  }, [qc, user]);

  const view = q.data;
  const can = view?.can || ({} as PersonSignIn['can']);

  // ?action=password|invite opens once, then leaves the URL.
  // (The dialog is chosen while rendering; the URL changes in an effect.)
  const [acted, setActed] = React.useState(false);
  if (!acted && view && action) {
    setActed(true);
    if (action === 'password' && can.password === true) setDialog('password');
    else if (action === 'invite' && can.setup_link === true) setDialog('invite');
  }
  React.useEffect(() => {
    if (acted && action) router.replace(personHref(user));
  }, [acted, action, router, user]);

  const revoke = async (serial: string) => {
    await requestJSON(`/api/directory/users/${enc(user)}/certificates/${enc(serial)}`, { method: 'DELETE' });
    reload();
    setStatus({ text: `Revoked ${serial}.` });
  };
  const issue = (body: Record<string, unknown>) =>
    requestJSON<IssuedCert>(`/api/directory/users/${enc(user)}/certificates`, { method: 'POST', body }).then((r) => {
      reload();
      return r;
    });

  const actions = (m: SignInMethodRow) => (
    <>
      {m.id === 'password' && can.password === true && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          write
          data-act="password"
          data-user={user}
          onClick={() => setDialog('password')}
        >
          Reset password…
        </Button>
      )}
      {m.id === 'yubikey_cert' && can.issue === true && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          write
          data-msi-act="yk-issue"
          onClick={() => setDialog('issue')}
        >
          <Lock className="size-4" aria-hidden="true" />
          Issue for a YubiKey…
        </Button>
      )}
    </>
  );
  const below = (m: SignInMethodRow) => {
    if (!view) return null;
    const kind = m.id === 'browser_cert' ? 'browser' : m.id === 'yubikey_cert' ? 'yubikey' : '';
    if (!kind) return null;
    return (
      <CertList view={view} kind={kind} mode="person" user={user} onRevoke={can.revoke === true ? revoke : undefined} />
    );
  };

  return (
    <section
      id="pp-signin"
      aria-labelledby="pd-pp-sign-h"
      data-msi-person={user}
      className="pd-pp-sign min-w-0 space-y-4 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="pd-pp-sign-h" className="flex items-center gap-2 text-lg font-semibold">
        <KeyRound className="size-4" aria-hidden="true" />
        Sign-in
      </h2>
      {!admin && view && !can.password && (
        <p className="text-sm text-text-muted">You can help {user} sign in (Help with sign-in).</p>
      )}
      <SignInStatus text={status.text} warn={status.warn} />
      {q.isError ? (
        <div data-pp-sign-fallback="" className="space-y-2">
          <p role="alert" className="text-sm text-danger-text">
            Sign-in can’t be loaded: {q.error instanceof Error ? q.error.message : String(q.error)}.
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void q.refetch()}>
            Try again
          </Button>
        </div>
      ) : !view ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : (
        <>
          {view.limits?.warning && <p className="text-sm text-warn-text">{view.limits.warning}</p>}
          <MethodRows view={view} mode="person" actions={actions} below={below} />
          <PersonActions
            user={user}
            admin={admin}
            serverInvite={serverInvite}
            can={can}
            methods={view.methods || []}
            onSetupLink={() => setDialog('invite')}
            onSecret={onSecret}
            onChanged={reload}
          />
          {can.password === true && <PasswordHint user={user} passwordOn={passwordOn} />}
          {impersonation?.(view, reload)}
          <AppsNeed apps={view.apps || []} user={user} />
          <SignInHistory url={`/api/directory/users/${enc(user)}/signin/history`} headingId="pd-pp-signhist-h" />
          {can.setup_link === true && (
            <SetupLinkDialog
              user={user}
              authenticatorOn={authenticatorOn}
              open={dialog === 'invite'}
              onOpenChange={(o) => setDialog(o ? 'invite' : null)}
              onSecret={onSecret}
              onDone={reload}
            />
          )}
          {can.password === true && (
            <PasswordSheet
              user={user}
              otherAdmin={admin}
              passwordOn={passwordOn}
              open={dialog === 'password'}
              onOpenChange={(o) => setDialog(o ? 'password' : null)}
              onSecret={onSecret}
            />
          )}
          {can.issue === true && (
            <CSRSheet
              mode="person"
              user={user}
              open={dialog === 'issue'}
              onOpenChange={(o) => setDialog(o ? 'issue' : null)}
              freshAuth={view.fresh_auth}
              freshProblem={
                (view.cert_fresh || []).length
                  ? ''
                  : view.cert_fresh_refusal || 'creating a certificate needs a passkey or YubiKey sign-in'
              }
              onIssue={issue}
            />
          )}
        </>
      )}
    </section>
  );
}
