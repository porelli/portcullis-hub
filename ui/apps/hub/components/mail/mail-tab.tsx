'use client';

/**
 * <MailTab id>: an instance's Mail tab (mail.html; the old
 * PortcullisMailProvider.renderTab), for an instance whose template is a
 * mail provider. It reads GET /api/instances/{id}/mail-provider (no poll)
 * and shows, in the mockup's order:
 *
 *   - an owed void of the mail passwords, with Retry (POST retry-void, then
 *     the progress sheet), first under the tab bar;
 *   - the provider's warning;
 *   - Status (Mail server, Provider), and a held template update's reason;
 *   - the read-only admin view card, when wired and routed: on the phone
 *     it comes first (DOM order); on the desktop the left column stacks
 *     Status, then the admin view card (md:order-first on Status);
 *   - in the right column, the refusals, or the wire form (typed id, then
 *     the fresh sign-in in the click itself, then PUT {wired: true,
 *     confirm, block_hash, …proof}), then "Stop using it as the mail
 *     server": Drain first and the red Unwire…, a confirm, then PUT
 *     {wired: false, drain}.
 *
 * Each failure is said next to its control: the wire form's in its
 * data-mailp-status (a wrong id, a cancelled sign-in, a refused PUT; the
 * typed id is kept), Retry's in the void box, Unwire's in its dialog.
 * Provider text is rendered as text only.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import type { MailProviderGetView } from '@portcullis/api';
import { Button, Mono, Skeleton, cancelFreshAuth, confirm, freshAuth, toast } from '@portcullis/ui';
import { useOpProgress } from '../op/op-progress-context';
import { invalidateNavCounts } from '../../lib/nav/queries';
import { AdminViewCard } from './admin-view-card';
import {
  NO_FRESH_AUTH,
  PASSWORDS_VOIDED,
  canWire,
  failureText,
  heldText,
  mailProviderKey,
  modeText,
  providerFacts,
  retryMailVoid,
  typeIdFirst,
  unwireHow,
  unwireMail,
  useMailProvider,
  voidText,
  wireMail,
} from '../../lib/mail/provider';

const CARD = 'rounded-lg border border-border bg-surface p-4 text-sm';
const WARN = 'flex items-start gap-2 rounded-md border border-warn/60 p-3 text-sm text-warn-text';
const H2 = 'mb-2 text-base font-semibold';
const TOUCH = { minHeight: 'var(--pc-touch)' } as const;

type Status = { text: string; warn: boolean };

function ProviderInfo({ p }: { p: unknown }) {
  const f = providerFacts(p);
  if (!f) return <>—</>;
  return (
    <>
      {f.name} <Mono>{f.version}</Mono> · checks: {f.checks}
    </>
  );
}

function StatusCard({ v }: { v: MailProviderGetView }) {
  return (
    <section className={CARD} data-mail-status-card="">
      <h2 className={H2}>Status</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="text-text-muted">Mail server</dt>
        <dd data-mail-mode="">{modeText(v)}</dd>
        <dt className="text-text-muted">Provider</dt>
        <dd data-mail-provider-info="" className="break-words">
          <ProviderInfo p={v.provider} />
        </dd>
      </dl>
      {v.held && (
        <div className={`${WARN} mt-3 block`} data-mail-held="">
          <span data-mail-held-reason="">{heldText(v.held)}</span>{' '}
          <span data-mail-hold-warning="">{v.hold_warning || ''}</span>
        </div>
      )}
    </section>
  );
}

export function MailTab({ id }: { id: string }) {
  const qc = useQueryClient();
  const progress = useOpProgress();
  const { data: v, error, isPending } = useMailProvider(id);
  const [typed, setTyped] = React.useState('');
  const [drain, setDrain] = React.useState(true);
  const [status, setStatus] = React.useState<Status>({ text: '', warn: false });
  const [retryError, setRetryError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [retrying, setRetrying] = React.useState(false);
  const signing = React.useRef(false);

  // Leaving the tab ends a fresh sign-in in progress (its popup closes).
  React.useEffect(
    () => () => {
      if (signing.current) cancelFreshAuth();
    },
    []
  );

  const refetch = () => {
    void qc.invalidateQueries({ queryKey: mailProviderKey(id) });
    void qc.invalidateQueries({ queryKey: ['instances'] });
    // A re-confirm (or a wire, an unwire, a void's retry) changes the
    // Settings and Doctor badges.
    void invalidateNavCounts(qc);
  };

  if (error) {
    return (
      <div role="alert" className="text-sm text-danger-text" data-mail-tab-error="">
        {error.message || 'The mail provider could not be read.'}
      </div>
    );
  }
  if (isPending || !v) return <Skeleton className="h-32" />;

  const wireForm = canWire(v);
  const refused = v.refused_because || [];
  const actTitle = v.held ? 'Confirm the updated template' : 'Make this the mail server';

  const wire = () => {
    const t = typed.trim();
    if (t !== id) {
      setStatus({ text: typeIdFirst(id), warn: true });
      return;
    }
    if (!v.fresh_auth) {
      setStatus({ text: NO_FRESH_AUTH, warn: true });
      return;
    }
    setStatus({ text: '', warn: false });
    setBusy(true);
    signing.current = true;
    // The fresh sign-in starts from the click itself: no await before it.
    freshAuth(v.fresh_auth, { onStatus: (s) => setStatus({ text: s, warn: false }) })
      .then(async (r) => {
        signing.current = false;
        if (r.kind !== 'proof') throw new Error(NO_FRESH_AUTH);
        setStatus({ text: '', warn: false });
        await wireMail(id, t, v.block_hash || '', r.proof);
        toast.success('Wiring ' + id + ' as the mail server…');
        refetch();
      })
      .catch((err: unknown) => {
        signing.current = false;
        setStatus({ text: failureText(err), warn: true });
      })
      .finally(() => setBusy(false));
  };

  const unwire = async () => {
    const d = drain;
    const ok = await confirm({
      title: 'Unwire ' + id + ' as the mail server?',
      body: (
        <>
          <p>{unwireHow(d)}</p>
          <p className="mt-2 rounded-md border border-danger/60 p-2 text-danger-text">{PASSWORDS_VOIDED}</p>
        </>
      ),
      confirmLabel: 'Unwire',
      danger: true,
      onApprove: async () => {
        await unwireMail(id, d);
      },
    });
    if (!ok) return;
    toast.success('Unwiring ' + id + '…');
    refetch();
  };

  const retry = async () => {
    if (retrying) return;
    setRetryError('');
    setRetrying(true);
    try {
      const op = await retryMailVoid();
      toast.success('Retrying the void…');
      progress.open(op.instance || id, op.op_id);
    } catch (err) {
      setRetryError(failureText(err));
    } finally {
      setRetrying(false);
      refetch();
    }
  };

  const adminCard = v.wired && v.admin_view;

  return (
    <div className="space-y-3" data-mail-tab="">
      {v.void && (
        <div className={`${WARN} flex-wrap`} data-mail-void="">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words" data-mail-void-text="">
            {voidText(v.void)}
          </span>
          <Button write variant="outline" size="sm" data-mailp-act="retry-void" disabled={retrying} onClick={() => void retry()}>
            Retry
          </Button>
          {retryError && (
            <p role="alert" className="basis-full text-danger-text" data-mail-void-error="">
              {retryError}
            </p>
          )}
        </div>
      )}
      {v.warning && (
        <div className={WARN} data-mail-warning="">
          <span>{v.warning}</span>
        </div>
      )}
      {/*
        Two columns that stack on their own (the desktop frame): left
        Status then the admin view card, right the actions. On the phone
        both columns are display:contents, so the DOM order is the phone's
        (the admin view card first); md:order-first puts Status back on top
        of the left column.
      */}
      <div className="grid gap-3 md:grid-cols-2 md:items-start" data-mail-grid="">
        <div className="contents md:flex md:flex-col md:gap-3" data-mail-col="left">
          {adminCard && (
            <div data-mail-admin-slot="">
              <AdminViewCard label={v.label || undefined} />
            </div>
          )}
          <div className="md:order-first" data-mail-status-slot="">
            <StatusCard v={v} />
          </div>
        </div>
        <div className="contents md:flex md:flex-col md:gap-3" data-mail-col="right">
          {(refused.length > 0 || wireForm) && (
            <section className={CARD}>
              <h2 className={H2}>{actTitle}</h2>
              {refused.length > 0 && (
                <div role="alert">
                  <ul className="list-disc space-y-0.5 pl-5 text-danger-text" data-mail-refused="">
                    {refused.map((r, n) => (
                      <li key={n}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
              {wireForm && (
                <div className="space-y-2" data-mail-wire-form="">
                  <label className="block" htmlFor="mailp-confirm">
                    Type the instance id <Mono>{id}</Mono> to confirm
                  </label>
                  <input
                    id="mailp-confirm"
                    data-mail-confirm=""
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    className="block w-full rounded border border-border bg-surface px-2 font-mono text-sm"
                    style={TOUCH}
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button write size="sm" data-mailp-act="wire" disabled={busy} onClick={wire}>
                      {actTitle}
                    </Button>
                    <span className="text-text-muted">A fresh sign-in with your security key follows.</span>
                  </div>
                  <div data-mailp-status="">
                    {status.text &&
                      (status.warn ? (
                        <p role="alert" className="text-danger-text">
                          {status.text}
                        </p>
                      ) : (
                        <p role="status" className="text-text-muted">
                          {status.text}
                        </p>
                      ))}
                  </div>
                </div>
              )}
            </section>
          )}
          {v.wired && (
            <section className={CARD} data-mail-stop="">
              <h2 className={H2}>Stop using it as the mail server</h2>
              <label className="flex items-start gap-2" style={TOUCH}>
                <input
                  type="checkbox"
                  className="mt-1"
                  data-mail-drain=""
                  checked={drain}
                  onChange={(e) => setDrain(e.target.checked)}
                />
                <span>
                  Drain first
                  <span className="block text-text-muted">Senders keep delivering until every domain is off.</span>
                </span>
              </label>
              <Button
                write
                variant="outline"
                size="sm"
                className="mt-2 text-danger-text"
                data-mailp-act="unwire"
                onClick={() => void unwire()}
              >
                Unwire…
              </Button>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
