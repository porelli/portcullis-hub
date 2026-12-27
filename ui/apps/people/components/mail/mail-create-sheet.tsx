'use client';

/**
 * <MailCreateSheet>: "New mail password" (the mockup's mail_sheet; the old
 * openMailCreate / mailCreateGo). Create checks the label, then opens the
 * fresh sign-in inside the click, then POSTs {label, expiry, proof}. The
 * answer goes straight to onCreated (the shown-once dialog): it is never
 * kept here nor in the query cache. A refusal (the limit's 409) stays in
 * the sheet.
 */
import * as React from 'react';
import { Lock } from 'lucide-react';
import { requestJSON, type CreatedMailPasswordAnswer, type FreshAuthInfo } from '@portcullis/api';
import { Button, FreshAuthError, Input, Label, cancelFreshAuth, usePeopleFresh } from '@portcullis/ui';
import { labelProblem } from '../../lib/signin/labels';
import { EXPIRY, type Expiry } from '../../lib/mail';
import { FreshLine, InlineAlert, SelfSheet, messageOf } from '../signin/self/self-sheet';

export interface MailCreateSheetProps {
  open: boolean;
  onClose: () => void;
  freshAuth: FreshAuthInfo;
  onCreated: (answer: CreatedMailPasswordAnswer) => void;
}

const DEFAULT_EXPIRY: Expiry = '1y';

export function MailCreateSheet({ open, onClose, freshAuth, onCreated }: MailCreateSheetProps) {
  const fresh = usePeopleFresh(freshAuth);
  const [label, setLabel] = React.useState('');
  const [expiry, setExpiry] = React.useState<Expiry>(DEFAULT_EXPIRY);
  const [rule, setRule] = React.useState('');
  const [err, setErr] = React.useState('');
  const [wait, setWait] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  // Every opening starts empty.
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    setLabel('');
    setExpiry(DEFAULT_EXPIRY);
    setRule('');
    setErr('');
    setWait('');
    setBusy(false);
  }

  const close = () => {
    cancelFreshAuth();
    onClose();
  };

  const go = () => {
    setErr('');
    const name = label.trim();
    const problem = labelProblem(name, 'mail');
    setRule(problem);
    if (problem) return;
    setBusy(true);
    // The window opens in this click, before any await.
    fresh({ onStatus: setWait }).then(
      async (r) => {
        setWait('');
        if (r.kind !== 'proof') {
          setBusy(false);
          return;
        }
        setWait('Creating…');
        try {
          const answer = await requestJSON<CreatedMailPasswordAnswer>('/api/me/mail/passwords', {
            method: 'POST',
            body: { label: name, expiry, ...r.proof },
          });
          setWait('');
          setBusy(false);
          onCreated(answer);
        } catch (e) {
          setWait('');
          setBusy(false);
          setErr(messageOf(e));
        }
      },
      (e: unknown) => {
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
      title="New mail password"
      sub="For one device or mail app"
      subId="msi-mail-sub"
      footer={
        <>
          <Button type="button" variant="outline" data-msi-act="panel-close" onClick={close}>
            Cancel
          </Button>
          <Button type="button" write data-msi-act="mail-create-go" onClick={go} disabled={busy}>
            <Lock className="size-4" aria-hidden="true" />
            Create
          </Button>
        </>
      }
    >
      <div className="space-y-1">
        <Label htmlFor="msi-maillabel">Device or app</Label>
        <Input
          id="msi-maillabel"
          data-msi-maillabel=""
          type="text"
          maxLength={64}
          autoComplete="off"
          placeholder="Laptop"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          aria-invalid={rule ? true : undefined}
          aria-describedby={rule ? 'msi-maillabel-hint msi-maillabel-err' : 'msi-maillabel-hint'}
        />
        <p id="msi-maillabel-hint" className="text-sm text-text-muted">
          1–64 characters on one line.
        </p>
        <InlineAlert id="msi-maillabel-err" text={rule} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="msi-mailexp">Expires</Label>
        <select
          id="msi-mailexp"
          data-msi-mailexp=""
          value={expiry}
          onChange={(e) => setExpiry(e.target.value as Expiry)}
          className="h-10 w-full rounded-md border border-border bg-surface px-3 text-sm"
        >
          {EXPIRY.map(([value, words]) => (
            <option key={value} value={value}>
              {words}
            </option>
          ))}
        </select>
      </div>
      <FreshLine>You sign in again in a small window to confirm it’s you. Then you see the password once.</FreshLine>
      {wait && (
        <p role="status" className="text-sm text-text-muted">
          {wait}
        </p>
      )}
      <InlineAlert text={err} />
    </SelfSheet>
  );
}
