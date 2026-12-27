'use client';

/**
 * <PasswordSheet>: "Reset the password of <u>" (the mockup's
 * password_sheet; the old prompt()): generate one (shown once) or set one
 * (12–128 characters); for another administrator, the warn note and the
 * typed name (body.confirm). The typed password lives only in this sheet's
 * state: Cancel, closing, a save and pagehide empty it, and it goes only
 * into the POST body.
 */
import * as React from 'react';
import { requestJSON } from '@portcullis/api';
import {
  Button,
  Input,
  Label,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  toast,
} from '@portcullis/ui';
import { passwordBox, type ShowSecret } from './secret-box';

/** The password hint (data-pw-hint; the old passwordCopy, TestPasswordActionCopy). */
export function passwordHint(user: string, passwordOn: boolean): string {
  return (
    `Reset password… sets ${user}’s LLDAP password. It signs in to Portcullis only while Password is on` +
    (passwordOn ? '' : ' (it is off now: Hub → Settings → Sign-in)') +
    '; apps that check LDAP passwords use it either way.'
  );
}

export function PasswordHint({ user, passwordOn }: { user: string; passwordOn: boolean }) {
  return (
    <p data-pw-hint="" className="text-sm text-text-muted">
      {passwordHint(user, passwordOn)}
    </p>
  );
}

export interface PasswordSheetProps {
  user: string;
  /** Another administrator: the typed name is asked. */
  otherAdmin: boolean;
  passwordOn: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSecret: ShowSecret;
}

export function PasswordSheet({ user, otherAdmin, passwordOn, open, onOpenChange, onSecret }: PasswordSheetProps) {
  const [mode, setMode] = React.useState<'generate' | 'set'>('generate');
  const [pw, setPw] = React.useState('');
  const [typed, setTyped] = React.useState('');
  const [err, setErr] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  const clear = React.useCallback(() => {
    setPw('');
    setTyped('');
    setErr('');
    setMode('generate');
  }, []);
  // Closing drops the password (state adjusted while rendering, not in an effect).
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) clear();
  }
  React.useEffect(() => {
    window.addEventListener('pagehide', clear);
    return () => window.removeEventListener('pagehide', clear);
  }, [clear]);

  const n = Array.from(pw).length;
  const pwBad = mode === 'set' && (n < 12 || n > 128);
  const typedOK = !otherAdmin || typed === user;
  const save = async () => {
    // The form submits here too, not only the (disabled) button.
    if (!typedOK) return;
    if (pwBad) {
      setErr('A password is 12 to 128 characters.');
      return;
    }
    setBusy(true);
    setErr('');
    const body: Record<string, unknown> = mode === 'generate' ? { generate: true } : { password: pw };
    if (otherAdmin) body.confirm = typed;
    try {
      const res = await requestJSON<unknown>(`/api/directory/users/${encodeURIComponent(user)}/password`, {
        method: 'POST',
        body,
      });
      clear();
      onOpenChange(false);
      const box = passwordBox(res, user);
      if (box) onSecret(box);
      else toast.success('Password changed');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        closeProps={PD_DIALOG_CLOSE}
        aria-describedby="pw-sub"
        className="flex w-full flex-col gap-0 overflow-y-auto p-0 max-md:inset-0 max-md:h-full max-md:w-full sm:max-w-lg"
      >
        <div className="border-b border-border p-4 pr-14">
          <SheetTitle id={PD_DIALOG_TITLE_ID}>Reset the password of {user}</SheetTitle>
          <SheetDescription id="pw-sub">LLDAP password</SheetDescription>
        </div>
        <form
          className="flex-1 space-y-4 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <p className="text-sm">
            Sets {user}’s LLDAP password and signs them out. It signs in to Portcullis only while Password is on (
            {passwordOn ? 'it is on' : 'it is off now: Hub → Settings → Sign-in'}); apps that check LDAP passwords use
            it either way.
          </p>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">Password</legend>
            <label className="flex items-center gap-2 text-sm" style={{ minHeight: 'var(--pc-touch)' }}>
              <input type="radio" name="pw-mode" checked={mode === 'generate'} onChange={() => setMode('generate')} />
              Generate a strong one (shown once)
            </label>
            <label className="flex items-center gap-2 text-sm" style={{ minHeight: 'var(--pc-touch)' }}>
              <input type="radio" name="pw-mode" checked={mode === 'set'} onChange={() => setMode('set')} />
              Set one
            </label>
          </fieldset>
          <div className="space-y-1">
            <Label htmlFor="pw-new">New password</Label>
            <Input
              id="pw-new"
              type="password"
              autoComplete="new-password"
              placeholder="12–128 characters"
              disabled={mode !== 'set'}
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              aria-describedby="pw-new-hint"
            />
            <p id="pw-new-hint" className="text-xs text-text-muted">
              12 to 128 characters.
            </p>
          </div>
          {otherAdmin && (
            <>
              <p role="note" className="rounded-md border border-warn bg-surface-2 p-3 text-sm text-warn-text">
                {user} is an <b>administrator</b>: you are about to take over their password.
              </p>
              <div className="space-y-1">
                <Label htmlFor="pw-typed">
                  Type <b>{user}</b> to confirm
                </Label>
                <Input id="pw-typed" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
              </div>
            </>
          )}
          {err && (
            <p role="alert" className="text-sm text-danger-text">
              {err}
            </p>
          )}
        </form>
        <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-border bg-surface p-4">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              clear();
              onOpenChange(false);
            }}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            write
            data-act="password"
            data-user={user}
            disabled={busy || !typedOK}
            onClick={() => void save()}
          >
            Reset password
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
