'use client';

/**
 * <PasswordSheet>: "Change your password" (the mockup's pw_sheet; the old
 * openPasswordForm / passwordGo). Save checks the rules inline first,
 * then opens the fresh sign-in inside the click (usePeopleFresh), then
 * sends PUT /api/me/signin/password {password, code, code_verifier,
 * nonce}. The typed passwords live only in this sheet's state: a save, a
 * refusal, closing and pagehide all empty them.
 *
 * removePassword: the Remove… confirm (Cancel focused, a red Remove
 * password), then DELETE /api/me/signin/password.
 */
import * as React from 'react';
import { Lock } from 'lucide-react';
import { requestJSON, type MySignIn } from '@portcullis/api';
import { Button, FreshAuthError, Input, Label, cancelFreshAuth, confirm, toast, usePeopleFresh } from '@portcullis/ui';
import { passwordProblem } from '../../../lib/signin/self';
import { FreshLine, InlineAlert, SelfSheet, messageOf } from './self-sheet';

export interface PasswordSheetProps {
  open: boolean;
  onClose: () => void;
  view: Pick<MySignIn, 'fresh_auth'>;
  /** After a fresh sign-in window ended (the next view read adds ?refresh=1). */
  onWindowEnded: () => void;
  /** After a save: read the view again. */
  onSaved: () => void;
}

export const PASSWORD_SAVED = 'Your password is saved. You are signed out of your other sessions.';

export function PasswordSheet({ open, onClose, view, onWindowEnded, onSaved }: PasswordSheetProps) {
  const fresh = usePeopleFresh(view.fresh_auth);
  const [pw1, setPw1] = React.useState('');
  const [pw2, setPw2] = React.useState('');
  const [rule, setRule] = React.useState('');
  const [err, setErr] = React.useState('');
  const [wait, setWait] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const clear = React.useCallback(() => {
    setPw1('');
    setPw2('');
  }, []);
  // Every opening starts empty; closing drops the passwords.
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setPw1('');
      setPw2('');
      setRule('');
      setErr('');
      setWait('');
      setBusy(false);
    }
  }
  React.useEffect(() => {
    window.addEventListener('pagehide', clear);
    return () => window.removeEventListener('pagehide', clear);
  }, [clear]);

  const close = () => {
    cancelFreshAuth();
    clear();
    onClose();
  };

  const save = () => {
    setErr('');
    const problem = passwordProblem(pw1, pw2);
    setRule(problem);
    if (problem) return;
    // The local copy the PUT sends; the inputs are emptied whatever happens.
    let password: string | null = pw1;
    setBusy(true);
    // The window opens in this click, before any await.
    fresh({ onStatus: setWait }).then(
      async (r) => {
        setWait('');
        onWindowEnded();
        if (r.kind !== 'proof') {
          password = null;
          clear();
          setBusy(false);
          return;
        }
        try {
          await requestJSON('/api/me/signin/password', { method: 'PUT', body: { password, ...r.proof } });
          password = null;
          clear();
          setBusy(false);
          toast.success(PASSWORD_SAVED);
          onSaved();
          onClose();
        } catch (e) {
          password = null;
          clear();
          setBusy(false);
          setErr(messageOf(e));
        }
      },
      (e: unknown) => {
        password = null;
        clear();
        setWait('');
        setBusy(false);
        setErr(e instanceof FreshAuthError ? e.message : messageOf(e));
      }
    );
  };

  return (
    <SelfSheet
      open={open}
      onClose={close}
      title="Change your password"
      sub="Your LLDAP password: Portcullis and the apps that check it"
      subId="msi-pw-sub"
      footer={
        <>
          <Button type="button" variant="outline" data-msi-act="panel-close" onClick={close}>
            Cancel
          </Button>
          <Button type="button" write data-msi-act="pw-go" onClick={save} disabled={busy}>
            <Lock className="size-4" aria-hidden="true" />
            Save password
          </Button>
        </>
      }
    >
      <div className="space-y-1">
        <Label htmlFor="msi-pw1">New password</Label>
        <Input
          id="msi-pw1"
          data-msi-pw1=""
          type="password"
          autoComplete="new-password"
          value={pw1}
          onChange={(e) => setPw1(e.target.value)}
          aria-describedby="msi-pw1-hint"
        />
        <p id="msi-pw1-hint" className="text-sm text-text-muted">
          12 to 128 characters.
        </p>
      </div>
      <div className="space-y-1">
        <Label htmlFor="msi-pw2">Again</Label>
        <Input
          id="msi-pw2"
          data-msi-pw2=""
          type="password"
          autoComplete="new-password"
          value={pw2}
          onChange={(e) => setPw2(e.target.value)}
          aria-invalid={rule ? true : undefined}
          aria-describedby={rule ? 'msi-pw2-err' : undefined}
        />
        <InlineAlert id="msi-pw2-err" text={rule} />
      </div>
      <FreshLine>
        You sign in again in a small window to confirm it’s you. Changing it signs you out everywhere.
      </FreshLine>
      {wait && (
        <p role="status" className="text-sm text-text-muted">
          {wait}
        </p>
      )}
      <InlineAlert text={err} />
    </SelfSheet>
  );
}

/** Remove… on the password row: asks (Cancel focused), then DELETE. Resolves true when removed. */
export function removePassword(): Promise<boolean> {
  let removed = false;
  return confirm({
    title: 'Remove your password?',
    body: <p>You then sign in with your other methods only. This signs you out everywhere.</p>,
    confirmLabel: 'Remove password',
    danger: true,
    onApprove: async () => {
      await requestJSON('/api/me/signin/password', { method: 'DELETE' });
      removed = true;
    },
  }).then(() => removed);
}
