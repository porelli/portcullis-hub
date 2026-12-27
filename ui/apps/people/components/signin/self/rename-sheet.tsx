'use client';

/**
 * <RenameSheet>: "Rename your passkey" / "Rename your authenticator app"
 * (the mockup's rename_sheet; the old renameGo / authRenameGo). The name
 * is checked with the Hub's rule first (labelProblem), then PUT
 * …/passkeys/{id}/label or …/authenticators/{id}/label {label}. A refusal
 * stays in the sheet; a save closes it and says "Renamed to “<label>”.".
 * No fresh sign-in: it only changes a name.
 */
import * as React from 'react';
import { requestJSON } from '@portcullis/api';
import { Button, Input, Label } from '@portcullis/ui';
import { labelProblem } from '../../../lib/signin/labels';
import { InlineAlert, SelfSheet, messageOf } from './self-sheet';

export type RenameKind = 'passkey' | 'authenticator';

export interface RenameSheetProps {
  open: boolean;
  kind: RenameKind;
  cred: string;
  label: string;
  onClose: () => void;
  /** After a save, with the new name (the page reloads and says so). */
  onRenamed: (label: string) => void;
}

const enc = encodeURIComponent;

export function RenameSheet({ open, kind, cred, label, onClose, onRenamed }: RenameSheetProps) {
  const pk = kind === 'passkey';
  const id = pk ? 'msi-pklabel' : 'msi-authlabel';
  const hook = pk ? { 'data-msi-pklabel': '' } : { 'data-msi-authlabel': '' };
  const [value, setValue] = React.useState(label);
  const [err, setErr] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  // Every opening starts from the current name.
  const key = open ? `${kind}:${cred}` : '';
  const [was, setWas] = React.useState(key);
  if (key !== was) {
    setWas(key);
    setValue(label);
    setErr('');
    setBusy(false);
  }

  const save = async () => {
    const problem = labelProblem(value, kind);
    setErr(problem);
    if (problem) return;
    const name = value.trim();
    setBusy(true);
    try {
      await requestJSON(`/api/me/signin/${pk ? 'passkeys' : 'authenticators'}/${enc(cred)}/label`, {
        method: 'PUT',
        body: { label: name },
      });
      setBusy(false);
      onRenamed(name);
      onClose();
    } catch (e) {
      setBusy(false);
      setErr(messageOf(e));
    }
  };

  return (
    <SelfSheet
      open={open}
      onClose={onClose}
      title={pk ? 'Rename your passkey' : 'Rename your authenticator app'}
      sub="Only you see this name"
      subId="msi-rename-sub"
      footer={
        <>
          <Button type="button" variant="outline" data-msi-act="panel-close" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            write
            data-msi-act={pk ? 'pk-rename-go' : 'totp-rename-go'}
            data-cred={cred}
            onClick={() => void save()}
            disabled={busy}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-1">
        <Label htmlFor={id}>Name</Label>
        <Input
          id={id}
          {...hook}
          data-cred={cred}
          type="text"
          maxLength={64}
          autoComplete="off"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={err ? true : undefined}
          aria-describedby={err ? `${id}-hint ${id}-err` : `${id}-hint`}
        />
        <p id={`${id}-hint`} className="text-sm text-text-muted">
          1–64 characters on one line.
        </p>
        <InlineAlert id={`${id}-err`} text={err} />
      </div>
    </SelfSheet>
  );
}
