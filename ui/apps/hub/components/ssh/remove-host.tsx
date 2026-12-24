'use client';

/**
 * removeHost(h) (web/ssh.js "Remove host…": confirm('Remove ' + hst.id +
 * '? …') then fresh('remove-host'); Access mockup (a), Remove host): a
 * dialog titled "Remove <id>?" with the managed or unmanaged sentence,
 * "A fresh sign-in follows.", Cancel focused and a red Remove <id>. Its
 * onApprove (run inside the click) starts the fresh sign-in first thing,
 * then DELETEs /api/ssh/hosts/{id} with the proof. Done: "Removed <id>."
 * and every ['ssh'] read again; a refusal stays in the dialog; a cancelled
 * sign-in shows nothing.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { api, unwrap, type SSHHostView } from '@portcullis/api';
import { confirm, toast } from '@portcullis/ui';
import { useFreshThen } from '../../lib/access/fresh';
import { invalidateSSH } from '../../lib/access/queries';
import { PHONE } from './code-dialog';

export function removeHostSentence(h: Pick<SSHHostView, 'id' | 'managed'>): string {
  return h.managed
    ? `${h.id} is managed: at its next sync it removes its Portcullis accounts, their files and its host certificate. People can't reach it through Portcullis any more.`
    : 'An unmanaged host keeps trusting the CA until you remove the trust from it by hand.';
}

/** removeHost(h): the confirm dialog, then the fresh sign-in and the DELETE. */
export function useRemoveHost(): (h: SSHHostView) => void {
  const freshThen = useFreshThen();
  const qc = useQueryClient();
  return React.useCallback(
    (h: SSHHostView) => {
      void confirm({
        title: `Remove ${h.id}?`,
        body: (
          <div className="space-y-2">
            <p className="break-words">{removeHostSentence(h)}</p>
            <p className="flex items-center gap-2 text-text-muted">
              <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
              A fresh sign-in follows.
            </p>
          </div>
        ),
        confirmLabel: (
          <>
            <Lock className="h-4 w-4" aria-hidden="true" />
            <span className="truncate">Remove {h.id}</span>
          </>
        ),
        danger: true,
        className: PHONE,
        // No await before freshThen(): the popup opens inside the click.
        onApprove: () =>
          freshThen((p) =>
            api.DELETE('/api/ssh/hosts/{id}', { params: { path: { id: h.id } }, body: p }).then((r) => unwrap<void>(r))
          ).then(
            () => {
              toast.success(`Removed ${h.id}.`);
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
