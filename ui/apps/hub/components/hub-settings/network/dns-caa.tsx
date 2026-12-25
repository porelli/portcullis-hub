'use client';

/**
 * <DNSCAA caa> (was web/dns.js caaLine; Network mockup, the plan's CAA
 * facts and the certificate account switch; data-dns-caa).
 *
 * - "CAA issuer": the issuer, or "skipped (unknown CA)" when none;
 * - "Pinned to account": the Hub's short account (the full account_uri in
 *   title and in an sr-only span), "CA-only" when empty;
 * - "Would issue now": exactly the server's would_issue (yes / no), never
 *   inferred from the rest.
 *
 * While CAA is relaxed (caa.relaxed, the fail-safe ACME flip: notes
 * choice 8), "Certificate account switch" and relaxedWords' warn note
 * (the relaxed window's end in the Hub's zone; a null until reads "until
 * the server's next check"; an unknown cause uses the pin words), then
 * the settle point's line. All server text is text.
 */
import * as React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { DNSPlanCAA } from '@portcullis/api';
import { Badge, Mono, cn } from '@portcullis/ui';
import { relaxedWords } from '../../../lib/hub-settings/network/model';
import { useHubTime } from '../../../lib/time/hub-time';
import { WRAP } from './dns-records';

export const SETTLE_LINE =
  'The settle point is kept on the server (never in backups). An unknown TTL fails closed: nothing is written.';

const UP = './portcullis up';

/** relaxedWords' text with ./portcullis up as code. */
function withCode(text: string) {
  const at = text.indexOf(UP);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <code className="font-mono">{UP}</code>
      {text.slice(at + UP.length)}
    </>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className={cn('min-w-0 text-sm', WRAP)}>{children}</dd>
    </div>
  );
}

export function DNSCAA({ caa }: { caa: DNSPlanCAA }) {
  const { short } = useHubTime();
  const c = (caa ?? {}) as Partial<DNSPlanCAA>;
  const issuer = typeof c.issuer === 'string' ? c.issuer : '';
  const account = typeof c.account === 'string' ? c.account : '';
  const uri = typeof c.account_uri === 'string' ? c.account_uri : '';
  const relaxed = relaxedWords({ issuer, relaxed: c.relaxed ?? null }, (iso) => short(iso));

  return (
    <div data-dns-caa="" className="flex min-w-0 flex-col gap-2">
      <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
        <Fact label="CAA issuer">{issuer ? <Mono className={cn('text-xs', WRAP)}>{issuer}</Mono> : 'skipped (unknown CA)'}</Fact>
        <Fact label="Pinned to account">
          {account ? (
            <span title={uri || account}>
              <Mono className={cn('text-xs', WRAP)} aria-hidden={uri ? true : undefined}>
                {account}
              </Mono>
              {uri ? <span className="sr-only">{uri}</span> : null}
            </span>
          ) : (
            'CA-only'
          )}
        </Fact>
        <Fact label="Would issue now">
          {c.would_issue === true ? <Badge variant="success">yes</Badge> : <Badge variant="danger">no</Badge>}
        </Fact>
      </dl>
      {relaxed ? (
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-xs font-semibold text-text-muted">Certificate account switch</p>
          <div role="status" className="flex items-start gap-2 rounded border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn-text" aria-hidden="true" />
            <span data-caa-relaxed="" className={cn('min-w-0 flex-1', WRAP)}>
              {relaxed.lead ? (
                <>
                  <b>{relaxed.lead}</b>{' '}
                </>
              ) : null}
              {withCode(relaxed.text)}
            </span>
          </div>
          <p className="text-xs text-text-muted">{SETTLE_LINE}</p>
        </div>
      ) : null}
    </div>
  );
}
