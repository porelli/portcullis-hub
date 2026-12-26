'use client';

/**
 * <MailSwitchDialog from fromLabel? candidates onClose>: Settings → Mail's
 * Switch… (the old PortcullisMailProvider.switchDialog), as drawn in Plan
 * 7d (mail.py switch_body / dialog_frames). Also used by 3f's Mail tab.
 *
 *   - no other candidate: "There is no other mail server to switch to. …",
 *     Open the Marketplace and Close;
 *   - else "from <fromLabel> (<from>)" under the title, the target's
 *     warning (an amber note), the new mail server (#mailsw-to), whose own
 *     mail-provider view gives the fresh sign-in client, the warning and
 *     the switch phrase; its typed id (#mailsw-confirm) and the phrase
 *     (#mailsw-empty); the fresh sign-in line (the waiting text while the
 *     sign-in window is open); Cancel (focused) and the red Switch.
 *
 * Switch stays off until the CURRENT target's view has loaded and both
 * typed fields match it exactly (trimmed); a view without a phrase never
 * enables it. Changing the target clears both fields and drops the
 * target's cached view, so only a new read of it can enable Switch
 * (Review Focus 5). Switch starts the fresh sign-in in the click itself
 * (no await before freshAuth), then POSTs {to, confirm, confirm_empty,
 * …proof}; on success the toast, invalidateMail and close.
 *
 * A cancelled sign-in sends nothing and shows nothing; any other failure
 * (a blocked pop-up: Plan 1's text) and the Hub's refusals show in
 * data-mail-switch-status (role="alert"). The typed fields are kept.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Lock } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FreshAuthError,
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
import { invalidateMail } from '../../lib/hub-settings/mail/queries';

const FIELD = 'block w-full rounded border border-border bg-surface px-2 font-mono text-sm';
const TOUCH = { minHeight: 'var(--pc-touch)' } as const;
const MARKETPLACE = '/apps/?view=marketplace&filter=mail';

export interface MailSwitchDialogProps {
  /** The wired provider's instance id. */
  from: string;
  /** The wired provider's label (Settings: p.label || p.template); the id when absent. */
  fromLabel?: string;
  /** Every mail-provider instance (from is left out). */
  candidates: readonly string[];
  onClose: () => void;
}

/** The fresh sign-in line under the fields. */
export const freshLine = (fromLabel: string, to: string) =>
  'A fresh sign-in follows the Switch click. ' +
  fromLabel +
  ' stays wired, read-only, until ' +
  to +
  ' answers; then ' +
  fromLabel +
  ' is unwired.';

/** A failure's text: '' for a cancelled sign-in (nothing shown), Plan 1's own text for the sign-in's others. */
function switchFailure(err: unknown): string {
  if (err instanceof FreshAuthError) return err.reason === 'cancelled' ? '' : err.message || failureText(err);
  return failureText(err);
}

export function MailSwitchDialog({ from, fromLabel, candidates, onClose }: MailSwitchDialogProps) {
  const others = candidates.filter((c) => c !== from);
  const label = fromLabel || from;
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const qc = useQueryClient();
  const [to, setTo] = React.useState(others[0] ?? '');
  const [typedId, setTypedId] = React.useState('');
  const [empty, setEmpty] = React.useState('');
  const [error, setError] = React.useState('');
  const [waiting, setWaiting] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const signing = React.useRef(false);
  const target = useMailProvider(to, others.length > 0);
  // The view is the current target's own (its key is to's); no placeholder data is used.
  const v = target.isSuccess ? target.data : undefined;
  const readError = target.error ? target.error.message : '';
  const phrase = v?.switch_phrase ?? '';
  const ready = !!to && !!v && !!phrase && typedId.trim() === to && empty.trim() === phrase;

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

  const changeTarget = (next: string) => {
    if (next === to) return;
    // A new target: nothing typed or read for the old one may confirm it.
    if (signing.current) cancelFreshAuth();
    qc.removeQueries({ queryKey: mailProviderKey(next), exact: true });
    setTypedId('');
    setEmpty('');
    setError('');
    setTo(next);
  };

  const go = () => {
    // Fail closed: the same checks as the disabled state, against this render's target and view.
    if (!ready || !v || busy) return;
    const fa = v.fresh_auth;
    if (!fa) {
      setError(NO_FRESH_AUTH);
      return;
    }
    const sendTo = to;
    const confirmID = typedId.trim();
    const confirmEmpty = empty.trim();
    setError('');
    setBusy(true);
    signing.current = true;
    // Set once the POST goes out: a refused switch still ends with a refetch.
    let sent = false;
    // The fresh sign-in starts from the click itself: no await before it.
    freshAuth(fa, { onStatus: setWaiting })
      .then(async (r) => {
        signing.current = false;
        setWaiting('');
        if (r.kind !== 'proof') throw new Error(NO_FRESH_AUTH);
        sent = true;
        await switchMail({ to: sendTo, confirm: confirmID, confirm_empty: confirmEmpty, ...r.proof });
        toast.success('Switching the mail server to ' + sendTo + '…');
        closeOnce();
      })
      .catch((err: unknown) => {
        signing.current = false;
        setError(switchFailure(err));
      })
      .finally(() => {
        setWaiting('');
        setBusy(false);
        if (sent) {
          void invalidateMail(qc);
          void qc.invalidateQueries({ queryKey: ['instances'] });
        }
      });
  };

  const shownError = error || readError;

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
          {others.length ? (
            <DialogDescription data-mail-switch-from="">
              {fromLabel ? (
                <>
                  from {fromLabel} (<Mono>{from}</Mono>)
                </>
              ) : (
                <>
                  from <Mono>{from}</Mono>
                </>
              )}
            </DialogDescription>
          ) : (
            <DialogDescription>{NO_OTHER}</DialogDescription>
          )}
        </DialogHeader>
        {others.length > 0 && (
          <div className="space-y-3 text-sm">
            {v?.warning && (
              <div
                className="flex items-start gap-2 rounded-md border border-warn/60 p-3 text-warn-text"
                data-mail-switch-warning=""
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 break-words" data-mail-warning="">
                  {v.warning}
                </span>
              </div>
            )}
            <div>
              <label className="mb-1 block" htmlFor="mailsw-to">
                New mail server
              </label>
              <select
                id="mailsw-to"
                data-mail-switch-to=""
                aria-describedby="mailsw-to-help"
                className={FIELD}
                style={TOUCH}
                value={to}
                disabled={busy}
                onChange={(e) => changeTarget(e.target.value)}
              >
                {others.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <p id="mailsw-to-help" className="mt-1 text-xs text-text-muted">
                Installed mail servers that aren&apos;t wired.
              </p>
            </div>
            <div>
              <label className="mb-1 block" htmlFor="mailsw-confirm">
                Type its instance id, <Mono>{to}</Mono>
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
                Type <Mono data-mail-switch-phrase="">{v ? phrase || DEFAULT_PHRASE : '…'}</Mono>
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
            <p role="status" className="text-text-muted" data-mail-switch-fresh="">
              {waiting || freshLine(label, to)}
            </p>
          </div>
        )}
        {others.length > 0 && (
          <div data-mail-switch-status="" className="text-sm">
            {shownError && (
              <p role="alert" className="text-danger-text">
                {shownError}
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          {!others.length && (
            <Button asChild variant="outline">
              <a href={MARKETPLACE} data-mail-switch-marketplace="">
                Open the Marketplace
              </a>
            </Button>
          )}
          <Button
            ref={cancelRef}
            variant={others.length ? 'outline' : 'default'}
            data-mail-switch-cancel=""
            onClick={close}
          >
            {others.length ? 'Cancel' : 'Close'}
          </Button>
          {others.length > 0 && (
            <Button
              write
              variant="danger"
              data-mail-switch-go=""
              disabled={busy || !ready}
              aria-busy={busy || undefined}
              onClick={go}
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              Switch
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
