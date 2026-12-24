'use client';

/**
 * <MailSwitchDialog from candidates onClose>: Settings → Mail's Switch…
 * (the old PortcullisMailProvider.switchDialog), exported for Plan 7.
 *
 *   - no other candidate: "There is no other mail server to switch to. …"
 *     and Close;
 *   - else the new mail server (#mailsw-to), whose own mail-provider view
 *     gives the fresh sign-in client, the warning and the switch phrase
 *     (read again on every change); its typed id (#mailsw-confirm) and the
 *     phrase (#mailsw-empty); Cancel (focused) and the red Switch, which
 *     starts the fresh sign-in in the click itself (no await before
 *     freshAuth), then POSTs {to, confirm, confirm_empty, …proof}.
 *
 * Refusals and the sign-in's failures stay in the dialog
 * (data-mail-switch-status); the typed fields are kept.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Mono,
  cancelFreshAuth,
  freshAuth,
  toast,
} from '@portcullis/ui';
import {
  DEFAULT_PHRASE,
  NO_FRESH_AUTH,
  NO_OTHER,
  failureText,
  mailProviderKey,
  switchMail,
  useMailProvider,
} from '../../lib/mail/provider';

const FIELD = 'block w-full rounded border border-border bg-surface px-2 font-mono text-sm';
const TOUCH = { minHeight: 'var(--pc-touch)' } as const;

export interface MailSwitchDialogProps {
  /** The wired provider's instance id. */
  from: string;
  /** Every mail-provider instance (from is left out). */
  candidates: readonly string[];
  onClose: () => void;
}

export function MailSwitchDialog({ from, candidates, onClose }: MailSwitchDialogProps) {
  const others = candidates.filter((c) => c !== from);
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const qc = useQueryClient();
  const [to, setTo] = React.useState(others[0] ?? '');
  const [typedId, setTypedId] = React.useState('');
  const [empty, setEmpty] = React.useState('');
  const [status, setStatus] = React.useState<{ text: string; warn: boolean }>({ text: '', warn: false });
  const [busy, setBusy] = React.useState(false);
  const signing = React.useRef(false);
  const target = useMailProvider(to, others.length > 0);
  const v = target.data;
  const readError = target.error ? target.error.message : '';

  // Unmounting (the tab left, the dialog torn down) ends a fresh sign-in in progress, as MailTab does.
  React.useEffect(
    () => () => {
      if (signing.current) cancelFreshAuth();
    },
    []
  );

  // onClose runs once: a close while the POST is in flight, then its answer, close only once.
  const closed = React.useRef(false);
  const closeOnce = () => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  };
  const close = () => {
    if (signing.current) cancelFreshAuth();
    closeOnce();
  };

  const go = () => {
    const confirmID = typedId.trim();
    const phrase = empty.trim();
    if (!to || confirmID !== to) {
      setStatus({ text: "Type the new mail server's instance id.", warn: true });
      return;
    }
    const fa = v?.fresh_auth;
    if (!fa) {
      setStatus({ text: NO_FRESH_AUTH, warn: true });
      return;
    }
    setStatus({ text: '', warn: false });
    setBusy(true);
    signing.current = true;
    // The fresh sign-in starts from the click itself: no await before it.
    freshAuth(fa, { onStatus: (t) => setStatus({ text: t, warn: false }) })
      .then(async (r) => {
        signing.current = false;
        if (r.kind !== 'proof') throw new Error(NO_FRESH_AUTH);
        setStatus({ text: '', warn: false });
        await switchMail({ to, confirm: confirmID, confirm_empty: phrase, ...r.proof });
        void qc.invalidateQueries({ queryKey: ['mail-provider'] });
        void qc.invalidateQueries({ queryKey: ['instances'] });
        toast.success('Switching the mail server to ' + to + '…');
        closeOnce();
      })
      .catch((err: unknown) => {
        signing.current = false;
        setStatus({ text: failureText(err), warn: true });
      })
      .finally(() => setBusy(false));
  };

  const shownStatus = status.text ? status : readError ? { text: readError, warn: true } : status;

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        data-mail-switch=""
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          cancelRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>Switch the mail server</DialogTitle>
          {!others.length && <DialogDescription>{NO_OTHER}</DialogDescription>}
        </DialogHeader>
        {others.length > 0 && (
          <div className="space-y-3 text-sm">
            {v?.warning && (
              <p className="rounded-md border border-warn/60 p-3 text-warn-text" data-mail-warning="">
                {v.warning}
              </p>
            )}
            <div>
              <label className="mb-1 block" htmlFor="mailsw-to">
                New mail server
              </label>
              <select
                id="mailsw-to"
                data-mail-switch-to=""
                className={FIELD}
                style={TOUCH}
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  setStatus({ text: '', warn: false });
                  // The target's own view is read for it (its fresh sign-in, warning, phrase).
                  void qc.invalidateQueries({ queryKey: mailProviderKey(e.target.value) });
                }}
              >
                {others.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block" htmlFor="mailsw-confirm">
                Type its instance id
              </label>
              <input
                id="mailsw-confirm"
                data-mail-switch-confirm=""
                type="text"
                autoComplete="off"
                spellCheck={false}
                className={FIELD}
                style={TOUCH}
                value={typedId}
                onChange={(e) => setTypedId(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block" htmlFor="mailsw-empty">
                Type <Mono data-mail-switch-phrase="">{v ? v.switch_phrase || DEFAULT_PHRASE : '…'}</Mono>
              </label>
              <input
                id="mailsw-empty"
                data-mail-switch-empty=""
                type="text"
                autoComplete="off"
                spellCheck={false}
                className={FIELD}
                style={TOUCH}
                value={empty}
                onChange={(e) => setEmpty(e.target.value)}
              />
            </div>
          </div>
        )}
        {others.length > 0 && (
          <div data-mail-switch-status="" className="text-sm">
            {shownStatus.text &&
              (shownStatus.warn ? (
                <p role="alert" className="text-danger-text">
                  {shownStatus.text}
                </p>
              ) : (
                <p role="status" className="text-text-muted">
                  {shownStatus.text}
                </p>
              ))}
          </div>
        )}
        <DialogFooter>
          <Button ref={cancelRef} variant="outline" data-mail-switch-cancel="" onClick={close}>
            {others.length ? 'Cancel' : 'Close'}
          </Button>
          {others.length > 0 && (
            <Button write variant="danger" data-mail-switch-go="" disabled={busy} onClick={go}>
              Switch
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
