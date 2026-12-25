'use client';

/**
 * <NetworkVpnCard>: Settings → Network → VPN. STUB (Plan 7b Task 6):
 * Task 9 replaces this file with the real card (the facts, Plan 3f's
 * settings form, the providers), keeping the export, no props, and the
 * card id "vpn" (the jump link's target).
 */
import { SettingsCard } from '../settings-card';

export function NetworkVpnCard() {
  return (
    <SettingsCard id="vpn" title="VPN">
      <p className="text-sm text-text-muted">Built in Plan 7b Task 9.</p>
    </SettingsCard>
  );
}
