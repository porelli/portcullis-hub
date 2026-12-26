'use client';

/**
 * <ImpersonationDialog>: "Sign in as <u>" (the mockup's imp_dlg; the old
 * openImpersonate). The reason (3–200 characters, one line), then
 * Continue with your YubiKey: the fresh sign-in opens in the click, then
 * POST …/impersonation {reason, code, code_verifier, nonce}, the start is
 * remembered (startRecord) and the top window goes to the Hub's https
 * start link. Closing while the popup is open cancels it, unless the
 * start was already sent.
 */
import * as React from 'react';
import { Eye, Lock } from 'lucide-react';
import { ApiError, requestJSON, type StartedImpersonation } from '@portcullis/api';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  FreshAuthError,
  Input,
  Label,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  cancelFreshAuth,
  usePeopleFresh,
  type FreshAuthInfo,
} from '@portcullis/ui';
import { nextURL, reasonProblem, refusalWords, startRecord, topWindow } from '../../lib/person/impersonation';

export interface ImpersonationDialogProps {
  user: string;
  maxMinutes: number;
  /** The view's fresh_auth. */
  freshAuth?: FreshAuthInfo | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ImpersonationDialog({ user, maxMinutes, freshAuth, open, onOpenChange }: ImpersonationDialogProps) {
  const fresh = usePeopleFresh(freshAuth);
  const [reason, setReason] = React.useState('');
  const [status, setStatus] = React.useState<{ text: string; warn?: boolean }>({ text: '' });
  const [busy, setBusy] = React.useState(false);
  const [touched, setTouched] = React.useState(false);
  const flow = React.useRef(false);
  const started = React.useRef(false);

  // Each opening starts empty: the state while rendering, the flow refs in an effect.
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setReason('');
      setStatus({ text: '' });
      setBusy(false);
      setTouched(false);
    }
  }
  React.useEffect(() => {
    if (open) {
      flow.current = false;
      started.current = false;
    }
  }, [open]);

  const close = () => {
    if (flow.current && !started.current) cancelFreshAuth();
    flow.current = false;
    onOpenChange(false);
  };

  const problem = reasonProblem(reason);
  const fail = (text: string) => {
    flow.current = false;
    setBusy(false);
    setStatus({ text, warn: true });
  };
  const go = () => {
    const r = reason.trim();
    if (reasonProblem(r)) {
      setTouched(true);
      return;
    }
    flow.current = true;
    setBusy(true);
    // The popup opens in this click, before any await.
    fresh({ onStatus: (t) => setStatus({ text: t }) }).then(
      async (res) => {
        if (res.kind !== 'proof') {
          flow.current = false;
          setBusy(false);
          return;
        }
        setStatus({ text: 'Starting…' });
        let ans: StartedImpersonation;
        try {
          ans = await requestJSON<StartedImpersonation>(
            `/api/directory/users/${encodeURIComponent(user)}/impersonation`,
            {
              method: 'POST',
              body: { reason: r, code: res.proof.code, code_verifier: res.proof.code_verifier, nonce: res.proof.nonce },
            }
          );
        } catch (e) {
          if (e instanceof ApiError && e.code) fail(refusalWords(e.code, user));
          else fail(e instanceof Error ? e.message : String(e));
          return;
        }
        const next = nextURL(ans?.next, topWindow.protocol());
        if (!next) {
          fail('The Hub answered no start link: try again.');
          return;
        }
        startRecord.set({ user, id: String(ans.id || '') });
        started.current = true;
        setStatus({ text: `Opening ${user}’s portal…` });
        topWindow.assign(next);
      },
      (e: unknown) => {
        const msg = e instanceof FreshAuthError || e instanceof Error ? e.message : String(e);
        flow.current = false;
        setBusy(false);
        setStatus({ text: msg, warn: !!msg });
      }
    );
  };

  const showProblem = touched && !!problem;
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <DialogContent
        closeProps={PD_DIALOG_CLOSE}
        aria-describedby="msi-imp-sub"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          document.getElementById('msi-imp-cancel')?.focus();
        }}
      >
        <DialogTitle id={PD_DIALOG_TITLE_ID} className="flex items-center gap-2 text-danger-text">
          <Eye className="size-4" aria-hidden="true" />
          Sign in as {user}
        </DialogTitle>
        <DialogDescription id="msi-imp-sub">
          You open {user}’s apps as them for at most <b>{maxMinutes} minutes</b>. Your own session in this browser ends;
          after Stop you sign in again as yourself. {user} reads your reason in their history and at their next sign-in.
        </DialogDescription>
        <form
          className="space-y-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) go();
          }}
        >
          <Label htmlFor="msi-imp-reason">Reason</Label>
          <Input
            id="msi-imp-reason"
            data-msi-imp-reason=""
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            placeholder="3–200 characters, one line"
            value={reason}
            disabled={busy}
            aria-invalid={showProblem || undefined}
            aria-describedby={showProblem ? 'msi-imp-reason-err' : undefined}
            onChange={(e) => {
              setReason(e.target.value);
              setTouched(true);
              setStatus({ text: '' });
            }}
          />
          {showProblem && (
            <p id="msi-imp-reason-err" className="text-sm text-danger-text">
              {problem}
            </p>
          )}
        </form>
        <p className="freshline flex items-start gap-1.5 text-sm text-text-muted">
          <Lock className="mt-0.5 size-3.5 flex-none" aria-hidden="true" />
          <span>
            Then sign in again in a small window with a YubiKey touch (a security key or a YubiKey certificate).
          </span>
        </p>
        <p
          data-msi-imp-status=""
          role="status"
          className={status.warn ? 'min-h-5 text-sm text-warn-text' : 'min-h-5 text-sm text-text-muted'}
        >
          {status.text}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" id="msi-imp-cancel" variant="outline" data-msi-imp="cancel" onClick={close}>
            Cancel
          </Button>
          <Button type="button" variant="danger" write data-msi-imp="go" disabled={busy || !!problem} onClick={go}>
            <Lock className="size-4" aria-hidden="true" />
            Continue with your YubiKey
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
