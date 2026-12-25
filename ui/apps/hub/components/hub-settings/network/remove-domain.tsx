'use client';

/**
 * <RemoveDomainDialog name onClose onWarning> (was index.html's
 * confirm('Remove ' + name + '? Its records and website certificate
 * (HTTPS) are removed. Refused while an instance uses it.') and its
 * toasts; Network mockup, "Remove"): mounted while open.
 *
 * "Remove <name>?" / "Its records and website certificate (HTTPS) are
 * removed.", Cancel (focused) and a red Remove (a write). Remove sends
 * DELETE /api/domains/{name}:
 *   - 204: closed, "Removed <name>.";
 *   - 200 {warning}: closed, and the card shows "Removed <name>, but:
 *     <warning>" as an inline note (onWarning; the old red toast);
 *   - in_use: the dialog stays with 7.0's <InUseNote> (its users linked)
 *     and Remove off: nothing more can be sent from it;
 *   - any other refusal: its text in the dialog, Remove can be tried again.
 * Every answer ends with invalidateNetwork.
 *
 * Its own dialog, not confirm(): confirm() shows a refusal as plain text
 * and re-enables its approve button, and the in_use refusal needs both the
 * linked users and Remove off (as drawn).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { api, unwrap } from '@portcullis/api';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  toast,
  useCanWrite,
} from '@portcullis/ui';
import { invalidateNetwork } from '../../../lib/hub-settings/network/queries';
import { isInUse, refusalOf, type Refusal } from '../../../lib/hub-settings/refusal';
import { InUseNote } from '../in-use-note';
import { PHONE } from '../../ssh/code-dialog';

export const REMOVE_BODY = 'Its records and website certificate (HTTPS) are removed.';

export function RemoveDomainDialog({
  name,
  onClose,
  onWarning,
}: {
  name: string;
  onClose: () => void;
  onWarning: (text: string) => void;
}) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = React.useState(false);
  const [refusal, setRefusal] = React.useState<Refusal | null>(null);
  const inUse = refusal !== null && isInUse(refusal);

  const remove = async () => {
    if (busy || inUse || !canWrite) return;
    setBusy(true);
    setRefusal(null);
    try {
      const r = await api.DELETE('/api/domains/{name}', { params: { path: { name } } });
      const body = await unwrap<{ warning?: unknown } | undefined>(r);
      const warning = r.response.status === 200 && body && typeof body.warning === 'string' ? body.warning : '';
      void invalidateNetwork(qc);
      if (warning) onWarning(`Removed ${name}, but: ${warning}`);
      else toast.success(`Removed ${name}.`);
      onClose();
    } catch (err) {
      void invalidateNetwork(qc);
      setBusy(false);
      setRefusal(refusalOf(err));
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent
        className={PHONE}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          cancelRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 [overflow-wrap:anywhere]">
            <Trash2 className="h-5 w-5 shrink-0 text-danger-text" aria-hidden="true" />
            <span className="min-w-0">Remove {name}?</span>
          </DialogTitle>
          <DialogDescription>{REMOVE_BODY}</DialogDescription>
        </DialogHeader>
        {refusal ? (
          inUse ? (
            <InUseNote refusal={refusal} />
          ) : (
            <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
              {refusal.text}
            </p>
          )
        ) : null}
        <DialogFooter className="gap-2">
          <Button ref={cancelRef} type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button write type="button" variant="danger" disabled={busy || inUse} onClick={() => void remove()}>
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
