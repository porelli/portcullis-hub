'use client';

/**
 * <DNSDNSSEC d main name provider? onSigned> (was web/dns.js dnssecBlock and its
 * Copy / sign clicks; Network mockup, the plan's DNSSEC line and the sign
 * dialog; data-dns-dnssec).
 *
 * "DNSSEC (zone <zone>): <state>" (an unknown state is its own text,
 * neutral), the DS rows (key tag, algorithm, digest type, digest wrapping)
 * each with Copy (data-dns-copy="<i>", dsLine, "DS copied: <line>"; when
 * the clipboard refuses, "Select the DS and copy it." inline), the steps,
 * then:
 * - an added domain, only where the server says d.can_sign: Turn on
 *   DNSSEC signing… (data-dnssec-sign) with "The provider can sign this
 *   zone.", which asks for the whole zone and POSTs exactly {"enable":
 *   true};
 * - the main domain, when not secure: the server command as text; never
 *   a signing control.
 * Signing is only ever turned on: nothing here offers the other way, and
 * no request body ever says otherwise.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, ShieldCheck } from 'lucide-react';
import { api, unwrap, type DNSPlanDNSSEC } from '@portcullis/api';
import { Badge, Button, Mono, cn, confirm, toast } from '@portcullis/ui';
import { dnssecState, dsLine } from '../../../lib/hub-settings/network/model';
import { invalidateNetwork, invalidateNetworkButPlans, useDNSProviders } from '../../../lib/hub-settings/network/queries';
import { ServerCommand, WRAP, waitProps } from './dns-records';

const list = <T,>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : []);

export const COPY_FAILED = 'Select the DS and copy it.';
export const CAN_SIGN = 'The provider can sign this zone.';

/** The sign dialog's body: the provider signs the whole zone, not only this name. */
function signBody(provider: string, zone: string, name: string) {
  return (
    <p>
      {provider} signs the <b>whole zone</b> <code className={cn('font-mono', WRAP)}>{zone}</code>
      {zone !== name ? `, not only ${name}` : ''}. Then
      add the DS record it shows at your registrar; until you do, the zone stays unsigned for resolvers.
    </p>
  );
}

/** Asks, then POSTs {"enable": true} (the only body there is); a refusal stays in the dialog. */
export function signZone(opts: { name: string; zone: string; provider: string; onDone: () => void; qc: ReturnType<typeof useQueryClient> }) {
  const { name, zone, provider, onDone, qc } = opts;
  return confirm({
    title: `Turn on DNSSEC signing for ${zone}?`,
    body: signBody(provider, zone, name),
    confirmLabel: 'Turn on signing',
    onApprove: async () => {
      try {
        await unwrap(await api.POST('/api/domains/{name}/dnssec', { params: { path: { name } }, body: { enable: true } }));
      } catch (err) {
        void invalidateNetwork(qc);
        throw err;
      }
      toast.success(`Turning on DNSSEC signing for ${zone}: add the DS it shows at your registrar.`);
      // The refresh bump reads this plan again: the rest is invalidated.
      onDone();
      void invalidateNetworkButPlans(qc);
    },
  });
}

/** Turn on DNSSEC signing…: mounted only where the server says can_sign. */
function SignButton({
  name,
  zone,
  providerId,
  onSigned,
  stale,
}: {
  name: string;
  zone: string;
  providerId: string;
  onSigned: () => void;
  stale: boolean;
}) {
  const qc = useQueryClient();
  // The id comes from the domains row (no extra GET /api/domains); the
  // label from the providers list (cached for 5 minutes).
  const providers = useDNSProviders().data;
  const id = providerId;
  const provider = providers?.find((p) => p.id === id)?.label || id || 'The DNS provider';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        write
        type="button"
        variant="outline"
        size="sm"
        data-dnssec-sign=""
        {...waitProps(stale)}
        onClick={() => {
          if (!stale) void signZone({ name, zone, provider, onDone: onSigned, qc });
        }}
      >
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        Turn on DNSSEC signing…
      </Button>
      <span className="text-xs text-text-muted">{CAN_SIGN}</span>
    </div>
  );
}

export interface DNSDNSSECProps {
  d: DNSPlanDNSSEC;
  /** The main domain's plan: the server command, never signing. */
  main: boolean;
  /** The plan's domain (signing's route). */
  name: string;
  /** The added domain's DNS provider id (its domains row); the main plan has none. */
  provider?: string;
  /** After signing was accepted: read the plan again with refresh. */
  onSigned: () => void;
  /** The plan shown is the one read before (a refresh is loading): signing waits for it. */
  stale?: boolean;
}

export function DNSDNSSEC({ d, main, name, provider = '', onSigned, stale = false }: DNSDNSSECProps) {
  const x = (d ?? {}) as Partial<DNSPlanDNSSEC>;
  const zone = typeof x.zone === 'string' && x.zone ? x.zone : name;
  const state = dnssecState((x.state ?? '') as DNSPlanDNSSEC['state']);
  const ds = list(x.ds);
  const steps = list(x.steps);
  const [copyFailed, setCopyFailed] = React.useState(false);

  const copy = async (i: number) => {
    const rec = ds[i];
    if (!rec) return;
    const line = dsLine(rec);
    try {
      await navigator.clipboard.writeText(line);
      setCopyFailed(false);
      toast.success(`DS copied: ${line}`);
    } catch {
      setCopyFailed(true);
    }
  };

  return (
    <div data-dns-dnssec="" className="flex min-w-0 flex-col gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span>
          DNSSEC (zone <code className={cn('font-mono', WRAP)}>{zone || '—'}</code>):
        </span>
        <Badge variant={state.variant}>{state.word}</Badge>
      </div>
      {ds.length ? (
        <ul className="flex flex-col gap-1" aria-label="DS records">
          {ds.map((r, i) => (
            <li key={i} className="flex min-w-0 items-start gap-2 rounded border border-border px-2 py-1">
              <span className="min-w-0 flex-1 text-xs">
                <span className="text-text-muted">key tag</span> {r.key_tag ?? '—'} ·{' '}
                <span className="text-text-muted">algorithm</span> {r.algorithm ?? '—'} ·{' '}
                <span className="text-text-muted">digest type</span> {r.digest_type ?? '—'}
                <br />
                <Mono className={cn('text-xs', WRAP)}>{r.digest ?? '—'}</Mono>
              </span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-dns-copy={String(i)}
                aria-label={`Copy DS ${r.key_tag}`}
                onClick={() => void copy(i)}
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                Copy
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {copyFailed ? (
        <p role="status" className="text-xs text-warn-text">
          {COPY_FAILED}
        </p>
      ) : null}
      {steps.length ? (
        <ul className={cn('list-disc pl-4 text-xs text-text-muted', WRAP)}>
          {steps.map((s, i) => (
            <li key={i}>{String(s)}</li>
          ))}
        </ul>
      ) : null}
      {!main && x.can_sign === true ? <SignButton name={name} zone={zone} providerId={provider} onSigned={onSigned} stale={stale} /> : null}
      {main && x.state && x.state !== 'secure' ? <ServerCommand set="dnssec" /> : null}
    </div>
  );
}
