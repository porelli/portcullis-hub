'use client';

/**
 * <CSRSheet>: a YubiKey certificate from a request (the old openCSRForm /
 * issueGo / renewGo; the mockup's issue_sheet).
 *   - person: "Issue a YubiKey certificate for <u>": a new key on the
 *     person's YubiKey, issued after a fresh sign-in started inside the
 *     click of Issue certificate (usePeopleFresh, ctx yubikey_cert);
 *   - self (9e): "Renew your YubiKey certificate": the key kept.
 * The request must hold its BEGIN line. The answer's PEM shows in
 * <PEMPanel>, held only in this sheet's state: closing drops it. Cancel
 * cancels a fresh sign-in in progress.
 */
import * as React from 'react';
import { Lock } from 'lucide-react';
import {
  type FreshAuthInfo,
  Button,
  FreshAuthError,
  Label,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  cancelFreshAuth,
  usePeopleFresh,
  type FreshAuthProof,
} from '@portcullis/ui';
import { CopyLine } from './copy-line';
import { PEMPanel, type IssuedCert } from './pem-panel';
import { SignInStatus } from './signin-status';

export interface CSRSheetProps {
  mode: 'self' | 'person';
  user: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The fresh sign-in (person mode), as the view gives it. */
  freshAuth?: FreshAuthInfo | null;
  /** Why a certificate can't be made now ('' = go ahead): the view's cert_fresh check. */
  freshProblem?: string;
  /** Sends {csr, …proof} (person) or {csr} (self); resolves with the certificate. */
  onIssue: (body: { csr: string } & Partial<FreshAuthProof>) => Promise<IssuedCert>;
}

const CSR_RE = /-----BEGIN (NEW )?CERTIFICATE REQUEST-----/;

export function csrCommands(mode: 'self' | 'person', user: string): string {
  return mode === 'person'
    ? `ykman piv keys generate --algorithm ECCP256 \\\n  --touch-policy CACHED 9a /tmp/pubkey.pem\nykman piv certificates request --subject "CN=${user}" \\\n  --hash-algorithm SHA256 9a /tmp/pubkey.pem /tmp/request.csr`
    : `ykman piv keys export 9a /tmp/pubkey.pem\nykman piv certificates request --subject "CN=${user}" \\\n  --hash-algorithm SHA256 9a /tmp/pubkey.pem /tmp/request.csr`;
}

export function CSRSheet({ mode, user, open, onOpenChange, freshAuth, freshProblem, onIssue }: CSRSheetProps) {
  const fresh = usePeopleFresh(freshAuth);
  const [csr, setCsr] = React.useState('');
  const [status, setStatus] = React.useState<{ text: string; warn?: boolean }>({ text: '' });
  const [busy, setBusy] = React.useState(false);
  const [res, setRes] = React.useState<IssuedCert | null>(null);
  const person = mode === 'person';

  // Every opening starts empty; closing drops the request and the PEM.
  // (State adjusted while rendering, not in an effect.)
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setCsr('');
      setRes(null);
      setStatus({ text: '' });
      setBusy(false);
    }
  }

  const close = () => {
    cancelFreshAuth();
    onOpenChange(false);
  };

  const send = async (proof?: FreshAuthProof) => {
    setStatus({ text: person ? 'Issuing…' : 'Renewing…' });
    try {
      const r = await onIssue({ csr: csr.trim(), ...(proof || {}) });
      setRes(r);
      setStatus({ text: '' });
    } catch (e) {
      setStatus({ text: e instanceof Error ? e.message : String(e), warn: true });
    } finally {
      setBusy(false);
    }
  };

  const go = () => {
    if (!CSR_RE.test(csr.trim())) {
      setStatus({ text: 'Paste the request from /tmp/request.csr.', warn: true });
      return;
    }
    if (!person) {
      setBusy(true);
      void send();
      return;
    }
    if (freshProblem) {
      setStatus({ text: freshProblem, warn: true });
      return;
    }
    // The popup opens in this click, before any await.
    setBusy(true);
    const p = fresh({ onStatus: (t) => setStatus({ text: t }) });
    p.then(
      (r) => {
        if (r.kind === 'proof') void send(r.proof);
        else setBusy(false);
      },
      (e: unknown) => {
        setBusy(false);
        const msg = e instanceof FreshAuthError ? e.message : e instanceof Error ? e.message : String(e);
        setStatus({ text: msg, warn: !!msg });
      }
    );
  };

  const title = res
    ? person
      ? `YubiKey certificate for ${user}`
      : 'Your new YubiKey certificate'
    : person
      ? `Issue a YubiKey certificate for ${user}`
      : 'Renew your YubiKey certificate';
  return (
    <Sheet open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <SheetContent
        closeProps={PD_DIALOG_CLOSE}
        aria-describedby="msi-csr-sub"
        className="flex w-full flex-col gap-0 overflow-y-auto p-0 max-md:inset-0 max-md:h-full max-md:w-full sm:max-w-lg"
      >
        <div className="border-b border-border p-4 pr-14">
          <SheetTitle id={PD_DIALOG_TITLE_ID}>{title}</SheetTitle>
          <SheetDescription id="msi-csr-sub">{res ? 'Issued' : 'Slot 9a, touch policy cached'}</SheetDescription>
        </div>
        <div className="flex-1 space-y-3 p-4">
          {res ? (
            <PEMPanel res={res} who={person ? user : 'Your new YubiKey certificate'} />
          ) : (
            <>
              <p className="text-sm">
                {person
                  ? `1. On the computer with ${user}’s YubiKey inserted, create a key and a request:`
                  : '1. With your YubiKey inserted (the one you signed in with), create a request for its key:'}
              </p>
              <ul>
                <CopyLine text={csrCommands(mode, user)} hook={{ 'data-msi-cmds': '' }} />
              </ul>
              <div className="space-y-1">
                <Label htmlFor="msi-csr">2. Paste the request (/tmp/request.csr)</Label>
                <textarea
                  id="msi-csr"
                  data-msi-csr=""
                  rows={6}
                  spellCheck={false}
                  placeholder="-----BEGIN CERTIFICATE REQUEST-----"
                  value={csr}
                  onChange={(e) => setCsr(e.target.value)}
                  className="w-full rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs"
                />
              </div>
              {person && (
                <p className="freshline flex items-start gap-1.5 text-sm text-text-muted">
                  <Lock className="mt-0.5 size-3.5 flex-none" aria-hidden="true" />
                  <span>You’ll be asked to sign in again (a fresh sign-in) before it’s saved.</span>
                </p>
              )}
            </>
          )}
          <SignInStatus panel text={status.text} warn={status.warn} />
        </div>
        <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-border bg-surface p-4">
          {res ? (
            <Button type="button" data-msi-act="panel-close" onClick={close}>
              Done
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" data-msi-act="panel-close" onClick={close}>
                Cancel
              </Button>
              <Button
                type="button"
                write
                data-msi-act={person ? 'yk-issue-go' : 'yk-renew-go'}
                onClick={go}
                disabled={busy}
              >
                {person && <Lock className="size-4" aria-hidden="true" />}
                {person ? 'Issue certificate' : 'Renew certificate'}
              </Button>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
