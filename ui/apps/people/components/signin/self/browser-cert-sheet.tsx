'use client';

/**
 * <BrowserCertSheet>: "Create a browser certificate" (the mockup's
 * bc_sheet; the old openCreateForm / createGo). "Valid for" is 1 to the
 * server's limit (also the default). When no fresh sign-in this person
 * has may create a certificate (D26, certFreshProblem), the sheet says so
 * on opening and Create is off: no window opens. Create checks the days,
 * then opens the fresh sign-in inside the click, then POSTs {days, proof}.
 * The answer goes straight to onCreated (the shown-once dialog): it is
 * never kept here nor in the query cache.
 */
import * as React from 'react';
import { Lock } from 'lucide-react';
import { requestJSON, type BrowserCertAnswer, type MySignIn } from '@portcullis/api';
import { Button, FreshAuthError, Input, Label, cancelFreshAuth, usePeopleFresh } from '@portcullis/ui';
import { certFreshProblem, daysProblem } from '../../../lib/signin/self';
import { FreshLine, InlineAlert, SelfSheet, messageOf } from './self-sheet';

export interface BrowserCertSheetProps {
  open: boolean;
  onClose: () => void;
  view: Pick<MySignIn, 'fresh_auth' | 'cert_fresh' | 'cert_fresh_refusal' | 'methods' | 'limits'>;
  /** After a fresh sign-in window ended (the next view read adds ?refresh=1). */
  onWindowEnded: () => void;
  /** The new certificate: shown once, then dropped. */
  onCreated: (answer: BrowserCertAnswer) => void;
}

/** The refusal before the window, as a sentence (the mockup's bad note). */
export function certFreshNote(view: BrowserCertSheetProps['view']): string {
  const p = certFreshProblem(view);
  if (!p) return '';
  const s = p.charAt(0).toUpperCase() + p.slice(1);
  // The Hub accepts some methods, but this person has none of them set up.
  return (view.cert_fresh || []).length
    ? `${s}: you don’t have one set up yet. Add a passkey first.`
    : `${s.replace(/\.$/, '')}.`;
}

export function BrowserCertSheet({ open, onClose, view, onWindowEnded, onCreated }: BrowserCertSheetProps) {
  const fresh = usePeopleFresh(view.fresh_auth);
  const max = view.limits?.effective?.browser_cert_days || 1;
  const [days, setDays] = React.useState(String(max));
  const [rule, setRule] = React.useState('');
  const [err, setErr] = React.useState('');
  const [wait, setWait] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const refusal = certFreshNote(view);

  // Every opening starts at the limit.
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setDays(String(max));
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
    const problem = daysProblem(days, max);
    setRule(problem);
    if (problem || refusal) return;
    const n = Number(days.trim());
    setBusy(true);
    // The window opens in this click, before any await.
    fresh({ onStatus: setWait }).then(
      async (r) => {
        setWait('');
        onWindowEnded();
        if (r.kind !== 'proof') {
          setBusy(false);
          return;
        }
        setWait('Creating your certificate…');
        try {
          const answer = await requestJSON<BrowserCertAnswer>('/api/me/signin/browser-certificates', {
            method: 'POST',
            body: { days: n, ...r.proof },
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
      title="Create a browser certificate"
      sub="A file you install in this browser or computer"
      subId="msi-bc-sub"
      footer={
        <>
          <Button type="button" variant="outline" data-msi-act="panel-close" onClick={close}>
            Cancel
          </Button>
          <Button type="button" write data-msi-act="bc-go" onClick={go} disabled={busy || !!refusal}>
            <Lock className="size-4" aria-hidden="true" />
            Create and download
          </Button>
        </>
      }
    >
      <div className="space-y-1">
        <Label htmlFor="msi-days">Valid for</Label>
        <div className="flex items-center gap-2">
          <Input
            id="msi-days"
            data-msi-days=""
            type="number"
            inputMode="numeric"
            min={1}
            max={max}
            step={1}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            className="w-28 font-mono"
            aria-invalid={rule ? true : undefined}
            aria-describedby={rule ? 'msi-days-hint msi-days-err' : 'msi-days-hint'}
          />
          <span className="text-sm text-text-muted">days</span>
        </div>
        <p id="msi-days-hint" className="text-sm text-text-muted">
          1 to {max} days (the server’s limit).
        </p>
        <InlineAlert id="msi-days-err" text={rule} />
      </div>
      <FreshLine>
        You sign in again in a small window with a passkey or your YubiKey to confirm it’s you. Then you download the
        file and see its password once.
      </FreshLine>
      {refusal && (
        <p
          data-msi-bc-refusal=""
          role="note"
          className="rounded-md border border-danger-text/40 p-3 text-sm text-danger-text"
        >
          {refusal}
        </p>
      )}
      {wait && (
        <p role="status" className="text-sm text-text-muted">
          {wait}
        </p>
      )}
      <InlineAlert text={err} />
    </SelfSheet>
  );
}
