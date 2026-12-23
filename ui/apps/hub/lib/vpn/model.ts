/**
 * VPN model helpers (Plan 3f Task 5).
 */
import type { VPNProviderView } from '@portcullis/api';

/** The apps that accept only this provider (the old vpnOnlyThrough). */
export function vpnOnlyThrough(reach: Record<string, { mode: string; via: string[] }>, id: string): string[] {
  return Object.keys(reach || {})
    .filter((k) => {
      const r = reach[k];
      return r && r.mode === 'vpn' && r.via.length === 1 && r.via[0] === id;
    })
    .sort();
}

/** Left-out device rows: Device and "Left out because". */
export function leftOutRows(p: VPNProviderView): Array<{ device: string; reason: string }> {
  return (p.problems || []).map((d) => ({ device: d.id, reason: d.reason }));
}
