'use client';

/**
 * <RemoveAccountDialog host> (web/ssh.js "Remove account…", a prompt();
 * Access mockup (a), Remove an account): "Remove an account from <id>",
 * "The host locks the account, ends its sessions and removes it at its
 * next sync.", the field "Portcullis account" (<Input list> over the
 * host's reported accounts), Cancel focused and a red Remove the account,
 * off while the field is empty. It POSTs
 * /api/ssh/hosts/{id}/accounts/{name}/remove (no fresh sign-in, as
 * before). The Hub's refusal shows under the field and the dialog stays
 * open; done: "The host removes <name> at its next sync.".
 *
 * A dialog of its own rather than confirm(): the approve button follows the
 * field (confirm() can't disable it from its body).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type SSHHostView } from '@portcullis/api';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  toast,
} from '@portcullis/ui';
import { invalidateSSH } from '../../lib/access/queries';
import { PHONE } from './code-dialog';

export interface RemoveAccountDialogProps {
  host: SSHHostView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function RemoveAccountDialog({ host, open, onOpenChange }: RemoveAccountDialogProps) {
  const qc = useQueryClient();
  const [name, setName] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const ids = React.useId();
  const field = `${ids}-account`;
  const list = `${ids}-accounts`;
  const errId = `${ids}-error`;
  const value = name.trim();

  const close = (o: boolean) => {
    if (o) return;
    setName('');
    setError('');
    setBusy(false);
    onOpenChange(false);
  };

  const submit = async () => {
    if (!value || busy) return;
    setBusy(true);
    setError('');
    try {
      await unwrap<void>(
        await api.POST('/api/ssh/hosts/{id}/accounts/{name}/remove', {
          params: { path: { id: host.id, name: value } },
          body: {},
        })
      );
      toast.success(`The host removes ${value} at its next sync.`);
      void invalidateSSH(qc);
      close(false);
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      {open && (
        <DialogContent
          className={PHONE}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            cancelRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="break-all">Remove an account from {host.id}</DialogTitle>
            <DialogDescription>The host locks the account, ends its sessions and removes it at its next sync.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <Label htmlFor={field}>Portcullis account</Label>
            <Input
              id={field}
              list={list}
              value={name}
              placeholder="a username"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errId : undefined}
              onChange={(e) => setName(e.target.value)}
            />
            <datalist id={list}>
              {(host.accounts || []).map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
            {error && (
              <p id={errId} role="alert" className="break-words text-sm text-danger-text">
                {error}
              </p>
            )}
          </form>
          <DialogFooter className="gap-2">
            <Button ref={cancelRef} type="button" variant="outline" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button write type="button" variant="danger" disabled={!value || busy} onClick={() => void submit()}>
              Remove the account
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
