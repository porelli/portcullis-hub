'use client';

/**
 * <DNSPlan target compact?> (was web/dns.js render/load; Network mockup,
 * the DNS plan): an added domain's plan ({name}) or the main domain's
 * ('main'), in a domain's detail row (data-dns-row), the phone's plan
 * sheet (compact) and <MainDNSSheet>.
 *
 * The head: "DNS plan of <name>", "checked <short>" (the Hub's zone) and
 * Check again (data-dns-refresh), which reads the plan again with
 * ?refresh=1; a read, so it works while impersonating. The main plan says
 * it is read-only, and never offers Fix or signing whatever the server's
 * flags say (its fixes are the server command, as text). Then the records,
 * the CAA and the DNSSEC. "Loading the DNS plan…" on the first read only:
 * while a refresh loads, the plan read before stays drawn (focus stays
 * put) and Fix / signing wait for the answer. A failed read says so with
 * Try again. Nothing polls.
 */
import * as React from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, cn, useSession } from '@portcullis/ui';
import { useDNSPlan } from '../../../lib/hub-settings/network/queries';
import { useHubTime } from '../../../lib/time/hub-time';
import { SectionError } from '../../access/section-error';
import { DNSCAA } from './dns-caa';
import { DNSDNSSEC } from './dns-dnssec';
import { DNSRecords, WRAP } from './dns-records';

export interface DNSPlanProps {
  /** An added domain (its name and DNS provider id, from its domains row) or the main domain. */
  target: { name: string; provider?: string } | 'main';
  /** The phone layout (record cards). */
  compact?: boolean;
}

export const MAIN_READ_ONLY = "Read-only: the main domain's records are set on the server with ";

export function DNSPlan({ target, compact }: DNSPlanProps) {
  const main = target === 'main';
  const { domain } = useSession();
  const name = main ? domain : target.name;
  const [refresh, setRefresh] = React.useState(0);
  const q = useDNSPlan(main ? 'main' : target.name, refresh);
  const { short } = useHubTime();
  const again = React.useCallback(() => setRefresh((r) => r + 1), []);
  const plan = q.data;
  // The plan read before, shown while Check again / a write's refresh loads.
  const stale = q.isPlaceholderData;

  let body: React.ReactNode;
  if (plan) {
    body = (
      <>
        <DNSRecords name={name} items={plan.items} main={main} compact={compact} onWritten={again} stale={stale} />
        <DNSCAA caa={plan.caa} />
        <DNSDNSSEC
          d={plan.dnssec}
          main={main}
          name={name}
          provider={main ? undefined : target.provider}
          onSigned={again} stale={stale} />
      </>
    );
  } else if (q.isError) {
    body = <SectionError what="DNS plan" error={q.error} onRetry={() => void q.refetch()} />;
  } else {
    body = <p className="text-sm text-text-muted">Loading the DNS plan…</p>;
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <b className={cn('min-w-0', WRAP)}>DNS plan of {plan?.name || name}</b>
        {plan?.checked_at ? <span className="text-xs text-text-muted">checked {short(plan.checked_at)}</span> : null}
        <span className="flex-1" />
        <Button type="button" variant="ghost" size="sm" data-dns-refresh="" aria-busy={stale || undefined} onClick={again}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          Check again
        </Button>
      </div>
      {main ? (
        <p role="note" className="rounded border border-border bg-surface-2 px-3 py-2 text-sm">
          {MAIN_READ_ONLY}
          <code className="font-mono">./portcullis dns setup</code>.
        </p>
      ) : null}
      {body}
    </div>
  );
}
