'use client';

/**
 * <UnwireDialog from label onClose>: Settings → Mail's Unwire… (the
 * mockup's dialog, which replaces the old PortcullisMailProvider.unwire
 * confirm, ruling 5): "Unwire <label> as the mail server?", every mail
 * password voided, and a choice of Drain first (checked) or Stop now.
 * Cancel has the focus; the red Unwire PUTs /api/instances/{from}/
 * mail-provider {wired: false, drain}, then says "Unwiring <id>…" and
 * reads the mail views and the Settings counts again (invalidateMail).
 * A refusal stays in the dialog, the choice kept.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  toast,
} from '@portcullis/ui';
import { PASSWORDS_VOIDED, failureText, unwireMail } from '../../../lib/mail/provider';
import { invalidateMail } from '../../../lib/hub-settings/mail/queries';

export const UNWIRE_DRAIN =
  "Every mail domain drains first (up to 7 days, the MTA-STS max_age); the provider stops once they're all off.";
export const UNWIRE_NOW = 'Mail stops at once: senders may bounce.';

export interface UnwireDialogProps {
  /** The wired provider's instance id. */
  from: string;
  /** Its label (or template): text. */
  label: string;
  onClose: () => void;
}

export function UnwireDialog({ from, label, onClose }: UnwireDialogProps) {
  const qc = useQueryClient();
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const [drain, setDrain] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const name = React.useId();

  const go = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    // The POST goes out here: a refusal or an error still ends with a refetch.
    let sent = false;
    try {
      sent = true;
      await unwireMail(from, drain);
    } catch (err) {
      setError(failureText(err));
      setBusy(false);
      return;
    } finally {
      if (sent) {
        void invalidateMail(qc);
        void qc.invalidateQueries({ queryKey: ['instances'] });
      }
    }
    toast.success('Unwiring ' + from + '…');
    onClose();
  };

  const choice = (value: boolean, title: string, hint: string) => (
    <label className="flex items-start gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
      <input
        type="radio"
        className="mt-1"
        name={name}
        data-mail-unwire-drain={value ? 'drain' : 'now'}
        checked={drain === value}
        onChange={() => setDrain(value)}
      />
      <span>
        {title}
        <span className="block text-text-muted">{hint}</span>
      </span>
    </label>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        data-mail-unwire=""
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          cancelRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{'Unwire ' + label + ' as the mail server?'}</DialogTitle>
          <DialogDescription>{PASSWORDS_VOIDED}</DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-2 text-sm">
          <legend className="sr-only">How to stop</legend>
          {choice(true, 'Drain first', UNWIRE_DRAIN)}
          {choice(false, 'Stop now', UNWIRE_NOW)}
        </fieldset>
        <div data-mail-unwire-status="" className="text-sm">
          {error && (
            <p role="alert" className="text-danger-text">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button ref={cancelRef} variant="outline" data-mail-unwire-cancel="" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button write variant="danger" data-mail-unwire-go="" disabled={busy} onClick={() => void go()}>
            Unwire
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
