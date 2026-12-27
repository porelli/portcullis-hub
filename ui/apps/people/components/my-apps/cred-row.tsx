'use client';

/**
 * A file-share password row (web/myapps.js credHtml, startFreshAuth,
 * submitProof, credConfirm and revokeCred; contract §5.1, §13.16; the
 * mockup's tm / samba / unavail cards):
 *
 *   - Create password… starts the fresh sign-in first thing inside the
 *     click (usePeopleFresh; an app's fresh_pc_method "totp" asks for a
 *     code, its fresh_refusal opens nothing and says why). The proof alone
 *     is POSTed (a useMutation with gcTime 0, reset at once), the cards are
 *     read again, then the password is shown once (<PasswordDialog>).
 *   - Regenerate… asks first (Plan 2's confirm, Cancel focused); its
 *     approve starts the same flow inside its click.
 *   - Revoke… asks first (the red Revoke), then "Revoking… this can take up
 *     to 30 seconds." while it DELETEs, then the cards are read again.
 *   - Refusals show under the row as role="alert" (the Hub's text, or the
 *     sign-in's words); fresh_auth_required says "This needs a fresh
 *     sign-in." with Try again, which restarts inside its own click.
 *   - A read of the cards (['me-apps']) cancels a sign-in window still
 *     open (so does unmounting), and one landing drops the password.
 *   - A status the UI doesn't know offers nothing (credLine).
 */
import * as React from 'react';
import { hashKey, useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Lock } from 'lucide-react';
import { ApiError, api, unwrap, type CredentialCreated, type MyApp, type MyAppCredential } from '@portcullis/api';
import {
  Button,
  FreshAuthError,
  Mono,
  cancelFreshAuth,
  confirm,
  useDay,
  useSession,
  usePeopleFresh,
  type FreshAuthInfo,
  type FreshAuthProof,
} from '@portcullis/ui';
import { credLine } from '../../lib/my-apps/cred';
import { ME_APPS_KEY } from '../../lib/my-apps/queries';
import { FieldError } from './parts';
import { PasswordDialog } from './password-dialog';

const TOUCH = { minHeight: 'var(--pc-touch)' } as const;

export interface CredRowProps {
  app: MyApp;
  c: MyAppCredential;
  /** The view's fresh sign-in client (GET /api/me/apps' fresh_auth). */
  fa?: FreshAuthInfo | null;
}

type Refusal = { text: string; retry?: boolean };

export function CredRow({ app, c, fa }: CredRowProps) {
  const qc = useQueryClient();
  const day = useDay();
  const user = useSession().user || '';
  const fresh = usePeopleFresh(fa);
  const name = app.name || app.id;
  const line = credLine(c, user, day);
  const pc = app.fresh_pc_method === 'totp' ? 'totp' : '';
  const refusalOf = app.fresh_refusal || '';

  const [busy, setBusy] = React.useState(false);
  const [status, setStatus] = React.useState<{ text: string; spin: boolean }>({ text: '', spin: false });
  const [refusal, setRefusal] = React.useState<Refusal | null>(null);
  const [password, setPassword] = React.useState<string | null>(null);
  // A sign-in window of this row is open (until its promise settles).
  const windowOpen = React.useRef(false);

  const create = useMutation({
    gcTime: 0,
    mutationFn: async (proof: FreshAuthProof) =>
      unwrap<CredentialCreated>(
        await api.POST('/api/me/apps/{instance}/credentials/{key}', {
          params: { path: { instance: app.id, key: c.key } },
          body: { code: proof.code, code_verifier: proof.code_verifier, nonce: proof.nonce },
        })
      ),
  });
  const { mutateAsync, reset } = create;

  // A read of the cards starting cancels this row's open sign-in; a read
  // landing drops a shown password. The cache's listeners run inside the
  // dispatch, so this row's own read after a create lands before the
  // password is set (it is never dropped by it).
  React.useEffect(
    () =>
      qc.getQueryCache().subscribe((ev) => {
        if (ev.type !== 'updated' || ev.query.queryHash !== hashKey(ME_APPS_KEY)) return;
        if (ev.action.type === 'fetch' && windowOpen.current) cancelFreshAuth();
        if (ev.action.type === 'success') setPassword(null);
      }),
    [qc]
  );

  const fail = (err: unknown) => {
    if (err instanceof FreshAuthError) {
      if (err.reason !== 'cancelled' && err.message) setRefusal({ text: err.message });
      return;
    }
    if (err instanceof ApiError && err.kind === 'fresh_auth_required') {
      setRefusal({ text: 'This needs a fresh sign-in.', retry: true });
      return;
    }
    setRefusal({ text: err instanceof Error ? err.message : String(err) });
  };

  /** The fresh sign-in, then the POST: call it from the click itself (no await before fresh()). */
  const start = () => {
    setRefusal(null);
    let flow: Promise<Awaited<ReturnType<typeof fresh>>>;
    try {
      flow = fresh({
        pcMethod: pc || undefined,
        refusal: refusalOf || undefined,
        onStatus: (text) => setStatus({ text, spin: false }),
      });
    } catch (err) {
      flow = Promise.reject(err);
    }
    windowOpen.current = true;
    setBusy(true);
    flow
      .finally(() => {
        windowOpen.current = false;
      })
      .then(async (res) => {
        if (res.kind !== 'proof') throw new FreshAuthError('incomplete', "The fresh sign-in didn't finish. Try again.");
        setStatus({ text: 'Creating your password…', spin: true });
        let pw = '';
        try {
          pw = (await mutateAsync(res.proof)).password;
        } finally {
          reset();
        }
        await qc.refetchQueries({ queryKey: ME_APPS_KEY });
        if (pw) setPassword(pw);
        pw = '';
      })
      .catch(fail)
      .finally(() => {
        setBusy(false);
        setStatus({ text: '', spin: false });
      });
  };

  const regenerate = () => {
    setRefusal(null);
    void confirm({
      title: `Regenerate your file-share password for ${name}?`,
      body: (
        <>
          <p>Your Mac will ask for the new password; running backups stop. The old password stops working at once.</p>
          <p className="mt-2 flex items-center gap-1.5">
            <Lock className="h-4 w-4" aria-hidden="true" />A fresh sign-in follows.
          </p>
        </>
      ),
      cancelLabel: 'Cancel',
      confirmLabel: (
        <>
          <Lock className="h-4 w-4" aria-hidden="true" />
          Regenerate
        </>
      ),
      hooks: { approve: 'ma-act=cred-regen-go', cancel: 'ma-act=cred-cancel' },
      // Inside the approve click: the window opens before any await.
      onApprove: async () => {
        start();
      },
    });
  };

  const revoke = async () => {
    setRefusal(null);
    const ok = await confirm({
      title: `Revoke your file-share password for ${name}?`,
      body: <p>Everything using it loses access at once; you can create a new one later.</p>,
      cancelLabel: 'Cancel',
      confirmLabel: 'Revoke',
      danger: true,
      hooks: { approve: 'ma-act=cred-revoke-go', cancel: 'ma-act=cred-cancel' },
    });
    if (!ok) return;
    setBusy(true);
    setStatus({ text: 'Revoking… this can take up to 30 seconds.', spin: true });
    try {
      await unwrap<void>(
        await api.DELETE('/api/me/apps/{instance}/credentials/{key}', {
          params: { path: { instance: app.id, key: c.key } },
        })
      );
      await qc.refetchQueries({ queryKey: ME_APPS_KEY });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
      setStatus({ text: '', spin: false });
    }
  };

  const labelId = `ma-cred-${app.id}-${c.key}`;
  const errId = `${labelId}-err`;
  return (
    <div
      className="ma-value ma-cred py-2"
      data-ma-cred=""
      data-ma-app={app.id}
      data-ma-key={c.key}
      data-ma-name={name}
      data-ma-status-kind={c.status}
      data-ma-pc={pc}
      data-ma-refusal={refusalOf}
    >
      <dt id={labelId} className="text-sm font-medium">
        File-share password
      </dt>
      <dd className="min-w-0">
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
          <span
            className={'ma-cred-line min-w-0 flex-1 break-words' + (line.warn ? ' ma-cred-warn text-warn-text' : '')}
          >
            {line.parts.map((p, i) =>
              typeof p === 'string' ? <React.Fragment key={i}>{p}</React.Fragment> : <Mono key={i}>{p.mono}</Mono>
            )}
          </span>
          {line.actions.includes('create') ? (
            <Button
              type="button"
              size="sm"
              write
              data-ma-act="cred-create"
              disabled={busy}
              onClick={start}
              style={TOUCH}
              aria-describedby={refusal ? errId : undefined}
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              Create password…
            </Button>
          ) : null}
          {line.actions.includes('regen') ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              write
              data-ma-act="cred-regen"
              disabled={busy}
              onClick={regenerate}
              style={TOUCH}
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              Regenerate…
            </Button>
          ) : null}
          {line.actions.includes('revoke') ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              write
              data-ma-act="cred-revoke"
              disabled={busy}
              onClick={() => void revoke()}
              className="border-danger/60 text-danger-text"
              style={TOUCH}
            >
              Revoke…
            </Button>
          ) : null}
        </div>
        <div data-ma-cred-panel="" />
        <div className="mt-1 flex items-center gap-1.5 text-sm text-text-muted" data-ma-cred-status="" role="status">
          {status.spin ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {status.text}
        </div>
        {refusal ? (
          <FieldError id={errId}>
            {refusal.text}
            {refusal.retry ? (
              <>
                {' '}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  write
                  data-ma-act="cred-retry"
                  onClick={start}
                  style={TOUCH}
                >
                  Try again
                </Button>
              </>
            ) : null}
          </FieldError>
        ) : null}
        {(c.info || []).length ? (
          <dl className="ma-info mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            {(c.info || []).map((l, i) => (
              <React.Fragment key={i}>
                <dt className="text-text-muted">{l.label}</dt>
                <dd className="min-w-0 break-all">
                  <Mono>{l.value}</Mono>
                </dd>
              </React.Fragment>
            ))}
          </dl>
        ) : null}
        {password !== null ? (
          <PasswordDialog name={name} password={password} onClose={() => setPassword(null)} />
        ) : null}
      </dd>
    </div>
  );
}
