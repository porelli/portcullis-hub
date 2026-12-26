'use client';

/**
 * <SetupLinkDialog>: "Send a setup link to <u>" (the mockup's
 * setup_link_dlg; the old invite / invite-go). Create link POSTs
 * …/invite ({authenticator: true} when the box is ticked) and hands the
 * link to the page's shown-once box; the answer is never cached.
 */
import * as React from 'react';
import { requestJSON } from '@portcullis/api';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  formatHubDateTime,
  useSession,
} from '@portcullis/ui';
import { inviteBox, type ShowSecret } from './secret-box';

export interface SetupLinkDialogProps {
  user: string;
  /** The authenticator method is on (the box is offered). */
  authenticatorOn: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSecret: ShowSecret;
  /** After a link was made (the card reads again). */
  onDone?: () => void;
}

export function SetupLinkDialog({ user, authenticatorOn, open, onOpenChange, onSecret, onDone }: SetupLinkDialogProps) {
  const zone = useSession().time_zone || 'UTC';
  const [auth, setAuth] = React.useState(false);
  const [err, setErr] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  // Each opening starts empty (state adjusted while rendering, not in an effect).
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setAuth(false);
      setErr('');
    }
  }
  const go = async () => {
    setBusy(true);
    setErr('');
    try {
      const res = await requestJSON<unknown>(`/api/directory/users/${encodeURIComponent(user)}/invite`, {
        method: 'POST',
        body: auth && authenticatorOn ? { authenticator: true } : {},
      });
      const box = inviteBox(res, user, (iso) => formatHubDateTime(iso, zone));
      onOpenChange(false);
      if (box) onSecret(box);
      onDone?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeProps={PD_DIALOG_CLOSE}>
        <DialogTitle id={PD_DIALOG_TITLE_ID}>Send a setup link to {user}</DialogTitle>
        <DialogDescription>
          Create a new one-time setup link for <b>{user}</b>? Whoever opens it can register a key and sign in as {user}.
          Earlier unused links stop working.
        </DialogDescription>
        {authenticatorOn && (
          <label className="flex items-center gap-2 text-sm" style={{ minHeight: 'var(--pc-touch)' }}>
            <input type="checkbox" data-pp-invite-auth="" checked={auth} onChange={(e) => setAuth(e.target.checked)} />
            Also set up an authenticator app (after the passkey)
          </label>
        )}
        {err && (
          <p role="alert" className="text-sm text-danger-text">
            {err}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" autoFocus onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="button" write data-act="invite-go" data-user={user} disabled={busy} onClick={() => void go()}>
            Create link
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
