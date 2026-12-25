'use client';

/**
 * <DNSPlan target compact?>: a name's DNS plan. STUB (Plan 7b Task 6):
 * Task 7 replaces this file with the real plan (records, Fix, CAA,
 * DNSSEC, the account switch), keeping the export and its props. It is
 * mounted in a domain's detail row (data-dns-row), in the phone sheet
 * (compact) and in <MainDNSSheet> (target 'main').
 */
export interface DNSPlanProps {
  target: { name: string } | 'main';
  /** The phone layout (record cards). */
  compact?: boolean;
}

export function DNSPlan({ target }: DNSPlanProps) {
  return <p className="text-sm text-text-muted">DNS plan of {target === 'main' ? 'the main domain' : target.name}</p>;
}
