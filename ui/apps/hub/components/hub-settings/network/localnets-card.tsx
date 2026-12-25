'use client';

/**
 * <LocalNetsCard>: Settings → Network → Local networks. STUB (Plan 7b
 * Task 6): Task 8 replaces this file with the real card (the CIDR list
 * with the server's per-line notes), keeping the export, no props, and
 * the card id "localnets" (the jump link's target).
 */
import { SettingsCard } from '../settings-card';

export function LocalNetsCard() {
  return (
    <SettingsCard id="localnets" title="Local networks">
      <p className="text-sm text-text-muted">Built in Plan 7b Task 8.</p>
    </SettingsCard>
  );
}
