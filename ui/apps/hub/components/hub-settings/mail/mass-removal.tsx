'use client';

/**
 * <MassRemoval pr freshAuth> (data-mail-pending): the mass-removal guard
 * (the old settingsHtml's pending note and confirm-removal; the mockup's
 * provider_card pending alert). The provider refused to remove many
 * mailboxes at once; an administrator confirms it here.
 *
 *   - An amber alert: "Removing <n> mailboxes at once waits for your
 *     confirmation", who (pendingWho, as text: Review Focus 4) and what
 *     happens meanwhile;
 *   - pr.confirmed: "Confirmed: the removal goes with the next update."
 *     and no form;
 *   - else data-mail-removal: the typed phrase (pr.confirm_phrase), then
 *     the red Remove the mailboxes (lock icon, data-mail-phrase,
 *     data-mail-uuids), off until the trimmed phrase matches. Its click
 *     starts useFreshThen() synchronously (the window opens inside the
 *     click), then POSTs /api/mail/confirm-removal {accounts, confirm,
 *     proof}. A cancelled sign-in sends nothing and shows nothing; any
 *     other failure stays inline with the phrase kept; fresh_auth_required
 *     adds <FreshNote>, whose retry asks for a new proof from its click.
 *     freshAuth === null (the Hub offers no fresh sign-in) fails closed:
 *     no window, nothing sent. Success: the toast, then invalidateMail.
 *   - A different removal (phrase or accounts) clears the typed phrase.
 *   - The button is <Button write>: read-only while impersonating. The
 *     route itself refuses AI tools (MCP); nothing here offers it to one.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Lock } from 'lucide-react';
import { api, unwrap, type MailPendingView } from '@portcullis/api';
import { Button, Input, Mono, toast, type FreshAuthInfo } from '@portcullis/ui';
import { FreshNote } from '../../ssh/fresh-note';
import { useFreshThen, type FreshOptions } from '../../../lib/access/fresh';
import { pendingWho } from '../../../lib/hub-settings/mail/model';
import { invalidateMail } from '../../../lib/hub-settings/mail/queries';
import { isFreshNeeded, shownRefusal, type Refusal } from '../../../lib/hub-settings/refusal';

export const REMOVAL_CONFIRMED = 'Confirmed: the removal goes with the next update.';
export const REMOVAL_DONE = 'Confirmed: the mailboxes are removed with the next update.';
export const NO_FRESH = "A fresh sign-in isn't available right now. Try again later.";

export interface MassRemovalProps {
  /** The view's pending_removal. */
  pr: MailPendingView;
  /** GET /api/mail/settings' fresh_auth: null means the Hub offers no fresh sign-in (fail closed). */
  freshAuth: FreshAuthInfo | null | undefined;
}

export function MassRemoval({ pr, freshAuth }: MassRemovalProps) {
  const qc = useQueryClient();
  const then = useFreshThen();
  const base = React.useId().replace(/:/g, '');
  const accounts = pr.accounts || [];
  const uuids = accounts.map((a) => a.uuid);
  const want = pr.confirm_phrase;
  const target = want + '\n' + uuids.join(',');
  const [typed, setTyped] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<Refusal | null>(null);
  // A different removal: the typed phrase (and any answer) belongs to the old one.
  const [seen, setSeen] = React.useState(target);
  if (seen !== target) {
    setSeen(target);
    setTyped('');
    setError(null);
  }
  const live = React.useRef(true);
  React.useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const matches = typed.trim() === want && want !== '';

  /** The fresh sign-in, started synchronously (from a click), then the POST. */
  const run = (opts?: FreshOptions): Promise<unknown> => {
    if (freshAuth === null) {
      setError({ by: [], text: NO_FRESH, status: 0 });
      return Promise.resolve();
    }
    const confirm = typed.trim();
    const ids = uuids;
    let sent = false;
    setBusy(true);
    setError(null);
    return then((p) => {
      sent = true;
      return api.POST('/api/mail/confirm-removal', { body: { accounts: ids, confirm, ...p } }).then((r) => unwrap(r));
    }, opts)
      .then(
        () => {
          toast.success(REMOVAL_DONE);
        },
        (err: unknown) => {
          const r = shownRefusal(err);
          if (live.current && r) setError(r);
        }
      )
      .finally(() => {
        if (live.current) setBusy(false);
        if (sent) void invalidateMail(qc);
      });
  };

  const onClick = () => {
    if (busy || !matches) return;
    // No await before run(): the sign-in window opens inside the click.
    void run();
  };

  return (
    <div
      data-mail-pending=""
      role="group"
      aria-labelledby={`${base}-h`}
      className="space-y-3 rounded-md border border-warn/60 p-3 text-sm"
    >
      <div className="flex items-start gap-2 text-warn-text">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <strong id={`${base}-h`}>Removing {accounts.length} mailboxes at once waits for your confirmation</strong>
      </div>
      <p className="break-words">
        {pendingWho(pr) + ". Their mailboxes stay until you confirm. If they shouldn't have left "}
        <Mono>mail_users</Mono>
        {', add them back instead.'}
      </p>
      {pr.confirmed ? (
        <p role="status">
          <strong>{REMOVAL_CONFIRMED}</strong>
        </p>
      ) : (
        <div data-mail-removal="" className="space-y-2">
          <p id={`${base}-t`}>
            Type <Mono>{want}</Mono> to confirm
          </p>
          <Input
            data-mail-removal-phrase=""
            aria-label="Confirmation phrase"
            aria-describedby={`${base}-t`}
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setError(null);
            }}
            className="max-w-md"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              write
              type="button"
              variant="danger"
              size="sm"
              data-mail-act="confirm-removal"
              data-mail-phrase={want}
              data-mail-uuids={uuids.join(',')}
              disabled={!matches}
              {...(busy ? { 'aria-disabled': true as const } : {})}
              onClick={onClick}
              className="aria-disabled:cursor-wait aria-disabled:opacity-50"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              Remove the mailboxes
            </Button>
            <span className="text-text-muted">
              Full administrators only, then a fresh sign-in. Never through an AI assistant.
            </span>
          </div>
          {error ? (
            <div className="space-y-2">
              <p role="alert" className="text-danger-text">
                {error.text}
              </p>
              {isFreshNeeded(error) ? <FreshNote retry={(opts) => run(opts)} /> : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
