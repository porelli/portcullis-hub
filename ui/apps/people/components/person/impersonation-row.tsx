'use client';

/**
 * <ImpersonationRow>: the Sign-in card's "sign in as" row for an
 * administrator (the mockup's imp_row; the old impersonationHtml), one of:
 *   - running: the line (times in UTC) and Stop… (asks);
 *   - burned (this tab's stored start is the running one: its link didn't
 *     open the session): the notice and Start again, above the running row;
 *   - offer (can.impersonate): Sign in as <u>… and what it does;
 *   - refusal: the lock and the refusal words by code.
 * A sign_in_help holder's view (no impersonate, no refusal, nothing
 * running) shows nothing.
 */
import * as React from 'react';
import { AlertTriangle, Eye, Lock } from 'lucide-react';
import { ApiError, requestJSON, type PersonSignIn } from '@portcullis/api';
import { Button, confirm } from '@portcullis/ui';
import { Locked } from './locked';
import { ImpersonationDialog } from './impersonation-dialog';
import { maxMinutesOf, refusalWords, runningLine, startRecord } from '../../lib/person/impersonation';

export interface ImpersonationRowProps {
  view: PersonSignIn;
  user: string;
  /** Read the card again. */
  reload: () => void;
}

export function ImpersonationRow({ view, user, reload }: ImpersonationRowProps) {
  const [open, setOpen] = React.useState(false);
  const [status, setStatus] = React.useState<{ text: string; warn?: boolean }>({ text: '' });
  // Start again: open the dialog once the view read again shows nothing running.
  const [again, setAgain] = React.useState(false);
  const [now, setNow] = React.useState(() => Date.now());
  const run = view.impersonation || null;
  const can = view.can || ({} as PersonSignIn['can']);
  const max = maxMinutesOf(view.max_minutes);

  // The minutes left move on while it runs.
  React.useEffect(() => {
    if (!run) return;
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const t = window.setInterval(tick, 30_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(t);
    };
  }, [run]);

  // This tab's stored start: burned while it is the running one; otherwise forgotten.
  const stored = startRecord.get();
  const mine = stored && stored.user === user ? stored : null;
  const burned = !!(mine && run && run.id === mine.id);
  React.useEffect(() => {
    if (mine && !burned) startRecord.forget();
  }, [mine, burned]);

  // (State adjusted while rendering, not in an effect.)
  if (again && !run) {
    setAgain(false);
    if (can.impersonate === true) setOpen(true);
    else
      setStatus({
        text: refusalWords(view.impersonate_refusal_code, user, view.impersonate_refusal),
        warn: true,
      });
  }

  const stop = async (startAgain: boolean) => {
    try {
      await requestJSON(`/api/directory/users/${encodeURIComponent(user)}/impersonation/stop`, {
        method: 'POST',
        body: {},
      });
    } catch (e) {
      // A 404: nothing runs any more, which is what Stop wanted.
      if (!(e instanceof ApiError && e.status === 404)) {
        setStatus({ text: e instanceof Error ? e.message : String(e), warn: true });
        if (!startAgain) throw e;
        return;
      }
    }
    startRecord.forget();
    if (startAgain) setAgain(true);
    else setStatus({ text: 'Stopped.' });
    reload();
  };
  const askStop = () => {
    if (!run) return;
    void confirm({
      title: `Stop ${run.admin} signing in as ${run.person}?`,
      body: <p>The session as {run.person} ends at once.</p>,
      confirmLabel: 'Stop',
      danger: true,
      hooks: { approve: 'act=imp-stop' },
      onApprove: () => stop(false),
    });
  };

  const statusLine = status.text ? (
    <p role="status" className={status.warn ? 'text-sm text-warn-text' : 'text-sm text-text-muted'}>
      {status.text}
    </p>
  ) : null;
  const dialog = (
    <ImpersonationDialog user={user} maxMinutes={max} freshAuth={view.fresh_auth} open={open} onOpenChange={setOpen} />
  );

  if (run) {
    return (
      <div className="space-y-2">
        {burned && (
          <div
            data-msi-imp-notice=""
            role="alert"
            className="msi-imp-notice flex items-start gap-2 rounded-md border border-warn bg-surface-2 p-3 text-sm text-warn-text"
          >
            <AlertTriangle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
            <div className="space-y-2">
              <p>That start link was already used or didn’t work, so you weren’t signed in as {user}.</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                write
                data-msi-act="imp-again"
                onClick={() => void stop(true)}
              >
                Start again
              </Button>
            </div>
          </div>
        )}
        <div
          data-msi-imp-running=""
          className="msi-imp running flex flex-wrap items-center gap-2 rounded-md border border-danger p-3 text-sm"
        >
          <Eye className="size-4 flex-none" aria-hidden="true" />
          <span data-msi-imp-line="" className="min-w-0 flex-1">
            {runningLine(run, now)}
          </span>
          <Button type="button" variant="danger" size="sm" write data-msi-act="imp-stop" onClick={askStop}>
            Stop…
          </Button>
        </div>
        {statusLine}
        {dialog}
      </div>
    );
  }
  if (can.impersonate === true) {
    return (
      <div className="space-y-1">
        <div data-msi-imp="" className="msi-imp flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button type="button" variant="outline" write data-msi-act="imp-open" onClick={() => setOpen(true)}>
            <Lock className="size-4" aria-hidden="true" />
            Sign in as {user}…
          </Button>
          <span className="text-sm text-text-muted">
            asks for your YubiKey and a reason · ends after at most {max} min · your own session ends · {user} sees it
            in their history and at their next sign-in
          </span>
        </div>
        {statusLine}
        {dialog}
      </div>
    );
  }
  if (view.impersonate_refusal_code || view.impersonate_refusal) {
    return (
      <div data-msi-imp-refusal="" className="msi-imp-refusal">
        <Locked>{refusalWords(view.impersonate_refusal_code, user, view.impersonate_refusal)}</Locked>
      </div>
    );
  }
  return statusLine;
}
