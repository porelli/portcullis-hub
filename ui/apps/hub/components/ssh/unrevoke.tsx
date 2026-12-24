'use client';

/**
 * unrevoke(r) (web/ssh.js's prompt() for the fingerprint, then
 * fresh('unrevoke'); Access mockup (c), Un-revoke): Plan 2's typedConfirm,
 * titled "Take <short fp> off the revoked list?", with "Hosts accept the
 * key again from their next sync, for any certificate of it that hasn't
 * expired.".
 *
 * - expected is the full fingerprint; the note says "Type the key's full
 *   fingerprint to confirm <full fp>", "It doesn't match yet." until the
 *   typed value matches, and "A fresh sign-in follows. There's no AI tool
 *   for this.".
 * - onApprove (run inside the click) is freshThen(p => POST
 *   /api/ssh/certificates/unrevoke {fingerprint, confirm: typed, ...p}):
 *   approve is on only when the typed value is the fingerprint, so typed
 *   is r.fp. Done: "Taken off the revoked list." A refusal stays in the
 *   dialog. Every ['ssh'] read again after the write.
 * - The typed field is typedConfirm's #cf-typed, on this page only while
 *   the dialog is open; the match note follows its input events.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { api, unwrap, type SSHRevokedView } from '@portcullis/api';
import { Mono, toast, typedConfirm } from '@portcullis/ui';
import { useFreshThen } from '../../lib/access/fresh';
import { shortFP } from '../../lib/access/model';
import { invalidateSSH } from '../../lib/access/queries';

/** typedConfirm's field (Plan 2). */
const TYPED_ID = 'cf-typed';

/** "It doesn't match yet." while #cf-typed isn't the fingerprint. */
function MatchNote({ expected }: { expected: string }) {
  const [typed, setTyped] = React.useState(
    () => (document.getElementById(TYPED_ID) as HTMLInputElement | null)?.value ?? ''
  );
  React.useEffect(() => {
    const on = (e: Event) => {
      const el = e.target as HTMLInputElement | null;
      if (el && el.id === TYPED_ID) setTyped(el.value);
    };
    document.addEventListener('input', on, true);
    document.addEventListener('change', on, true);
    return () => {
      document.removeEventListener('input', on, true);
      document.removeEventListener('change', on, true);
    };
  }, []);
  return (
    <p aria-live="polite" className="text-danger-text">
      {typed === expected ? '' : "It doesn't match yet."}
    </p>
  );
}

export function useUnrevoke(): (r: SSHRevokedView) => void {
  const freshThen = useFreshThen();
  const qc = useQueryClient();
  return React.useCallback(
    (r: SSHRevokedView) => {
      void typedConfirm({
        expected: r.fp,
        title: `Take ${shortFP(r.fp)} off the revoked list?`,
        body: <p>Hosts accept the key again from their next sync, for any certificate of it that hasn&apos;t expired.</p>,
        note: (
          <div className="space-y-1">
            <p>Type the key&apos;s full fingerprint to confirm</p>
            <Mono className="block break-all">{r.fp}</Mono>
            <MatchNote expected={r.fp} />
            <p className="flex items-start gap-2">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>A fresh sign-in follows. There&apos;s no AI tool for this.</span>
            </p>
          </div>
        ),
        confirmLabel: (
          <>
            <Lock className="h-4 w-4" aria-hidden="true" />
            Un-revoke
          </>
        ),
        hooks: { dialog: 'ssh-unrevoke' },
        // No await before freshThen(): the popup opens inside the click.
        onApprove: () =>
          freshThen((p) =>
            api
              .POST('/api/ssh/certificates/unrevoke', { body: { fingerprint: r.fp, confirm: r.fp, ...p } })
              .then((x) => unwrap<{ unrevoked: boolean }>(x))
          ).then(
            () => {
              toast.success('Taken off the revoked list.');
              void invalidateSSH(qc);
            },
            (err: unknown) => {
              void invalidateSSH(qc);
              throw err;
            }
          ),
      });
    },
    [freshThen, qc]
  );
}
