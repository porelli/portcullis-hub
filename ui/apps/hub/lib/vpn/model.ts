/**
 * The VPN tab's pure helpers (Plan 3f Task 5): the old vpnOnlyThrough and
 * the map's left-out rows.
 */
import type { VPNProviderView, VPNView } from '@portcullis/api';

/**
 * The apps that accept only provider id (the old vpnOnlyThrough): VPN-only
 * apps whose Through names id and nothing else, sorted. Unwiring id makes
 * them unreachable, so the unwire confirm lists them.
 */
export function vpnOnlyThrough(reach: VPNView['reach'] | undefined, id: string): string[] {
  const r = reach || {};
  return Object.keys(r)
    .filter((k) => {
      const via = r[k]?.via || [];
      return r[k]?.mode === 'vpn' && via.length === 1 && via[0] === id;
    })
    .sort();
}

/** One left-out device: Device, and the Hub's words for "Left out because". */
export type LeftOutRow = { device: string; reason: string };

/** The devices the provider's map left out, and why ("its owner guest1 isn't in the VPN users group"). */
export function leftOutRows(p: Pick<VPNProviderView, 'problems'>): LeftOutRow[] {
  return (p.problems || []).map((d) => ({ device: d.id, reason: d.reason }));
}
