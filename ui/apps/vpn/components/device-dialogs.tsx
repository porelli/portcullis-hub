'use client';

/**
 * Remove and Renew, through Plan 2's confirm() (the old window.confirm, and
 * Renew's direct fresh sign-in, notes ambiguity 8). Cancel has the initial
 * focus in both.
 *
 * - askRemove: true when the person chose Remove (the caller sends the
 *   DELETE and shows a refusal on the row).
 * - askRenew: Renew's click (onApprove) starts the fresh sign-in at once,
 *   with no await before it; after the proof the new key is made here and
 *   only its public half is posted. A refusal stays in the dialog; a
 *   cancelled sign-in shows nothing.
 */
import * as React from 'react';
import { Lock } from 'lucide-react';
import { confirm, FreshAuthError, type FreshAuthOptions, type FreshAuthResult } from '@portcullis/ui/vpn';
import type { VPNDeviceConfig } from '@portcullis/api';
import { withNewKey, type ShowConfig } from './key-flow';

// Dialogs are bottom sheets below md (the people dialogs' PHONE).
const PHONE =
  'max-md:top-auto! max-md:bottom-0 max-md:left-0! max-md:max-w-none! max-md:translate-x-0! max-md:translate-y-0! max-md:rounded-b-none';

export function askRemove(name: string): Promise<boolean> {
  return confirm({
    title: `Remove ${name}?`,
    body: <p>It can&apos;t connect any more. To use it again, add it as a new device.</p>,
    confirmLabel: 'Remove',
    danger: true,
    className: PHONE,
  });
}

export interface RenewDeps {
  /** usePeopleFresh(view.fresh_auth): called inside the Renew click. */
  fresh: (opts?: FreshAuthOptions) => Promise<FreshAuthResult>;
  /** POST /vpn/api/devices/{id}/renew with renewBody(publicKey, proof). */
  post: (publicKey: string, proof: { code: string; code_verifier: string; nonce: string }) => Promise<VPNDeviceConfig>;
  onConfig: ShowConfig;
  onStatus: (text: string) => void;
}

export function askRenew(name: string, deps: RenewDeps): Promise<boolean> {
  return confirm({
    title: `Renew ${name}?`,
    body: (
      <>
        <p>
          This makes a new key in this browser and shows a new configuration once. The old configuration stops working;
          import the new one on the phone.
        </p>
        <p className="mt-2 flex items-center gap-1.5 text-sm">
          <Lock className="h-4 w-4" aria-hidden="true" />A fresh sign-in follows.
        </p>
      </>
    ),
    confirmLabel: (
      <>
        <Lock className="h-4 w-4" aria-hidden="true" />
        Renew
      </>
    ),
    className: PHONE,
    // Synchronous up to the popup: fresh() is the first call.
    onApprove: () =>
      deps
        .fresh({ onStatus: deps.onStatus })
        .then(async (r) => {
          if (r.kind !== 'proof') throw new FreshAuthError('incomplete', '');
          deps.onStatus('Renewing…');
          await withNewKey(name, (publicKey) => deps.post(publicKey, r.proof), deps.onConfig);
        })
        .finally(() => deps.onStatus('')),
    // A cancelled sign-in shows nothing; anything else its text.
    refusal: (err) =>
      err instanceof FreshAuthError && (err.reason === 'cancelled' || !err.message) ? null : (
        <p role="alert" className="text-sm text-danger-text">
          {err instanceof Error ? err.message : String(err)}
        </p>
      ),
  });
}
