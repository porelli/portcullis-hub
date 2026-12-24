'use client';

/**
 * useDismiss(): Dismiss <user>… on an app leaver's card (the old
 * doctor.js dismiss(), a window.confirm): the styled confirm, Cancel
 * focused, a red "Dismiss <user>". Approving POSTs
 * /api/instances/{inst}/ai/dismiss {user, companion}; a refusal shows in
 * the dialog, which stays open. Every Doctor write reads the report again.
 */
import * as React from 'react';
import type { DoctorFinding } from '@portcullis/api';
import { confirm } from '@portcullis/ui';
import { useDismiss as useDismissMutation } from '../../lib/doctor/queries';

export type DoctorDismiss = NonNullable<DoctorFinding['dismiss']>[number];

/** The confirm's words for user in app (its name, else its id). */
export function dismissWords(user: string, app: string) {
  return {
    title: 'Dismiss ' + user + '?',
    body:
      'Only do this once ' +
      user +
      "'s account was deactivated or deleted in " +
      app +
      ': otherwise they keep their access to it.' +
      " The finding goes away; it isn't muted, so it can't come back for the same account.",
    confirmLabel: 'Dismiss ' + user,
  };
}

/** (d, app name) → asks, then dismisses; true when it was dismissed. */
export function useDismiss(): (d: DoctorDismiss, app: string) => Promise<boolean> {
  const mutation = useDismissMutation();
  const { mutateAsync } = mutation;
  return React.useCallback(
    (d: DoctorDismiss, app: string) =>
      confirm({
        ...dismissWords(d.user, app || d.instance),
        danger: true,
        onApprove: async () => {
          await mutateAsync({ instance: d.instance, user: d.user, companion: d.companion });
        },
      }),
    [mutateAsync]
  );
}
