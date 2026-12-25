'use client';

/**
 * <HAFrontdoor v>: the HA page's "Front door (DNS failover)" card (was
 * web/ha.js frontdoorHtml plus the credentials note and the NAT
 * sentence; the mockup's ha_content `fd`, `cred` and `nat`).
 *
 * - The front door's status unreadable: its error (data-ha-frontdoor-error,
 *   warn). Else, with a state: "Front door: <badge>" (data-ha-frontdoor;
 *   leading success, anything else warn).
 * - A stale snapshot (state shown, no error): data-ha-frontdoor-stale, the
 *   old sentence with short(snapshot_at) (the text itself when it isn't a
 *   time, "unknown" without one).
 * - HA off: the old "The front door runs once HA is on…" line, no names.
 * - HA on: data-ha-dns, one data-ha-name per name ("<name> → <addresses>:
 *   <worst case>", "no address" in red without one), and one
 *   data-ha-dns-site per site: the site, healthy / unhealthy, "publishes
 *   …" or "publishes nothing", the ingress count, the blind probers' warn
 *   badge and the site's worst case.
 * - Then the credentials note (data-ha-credentials, warn) and the NAT
 *   sentence.
 *
 * Every value from the Hub is a text node (Review Focus 3).
 */
import * as React from 'react';
import { AlertTriangle, Globe } from 'lucide-react';
import type { HADNS, HAView } from '@portcullis/api';
import { Badge, Mono, cn } from '@portcullis/ui';
import { useHubTime } from '../../../lib/time/hub-time';
import { SettingsCard } from '../settings-card';
import { shortOr } from './ha-maintenance';

const WRAP = '[overflow-wrap:anywhere]';

export const FRONTDOOR_SUB = 'Moves the main domain’s addresses away from a failed ingress node.';
export const FRONTDOOR_OFF = 'The front door runs once HA is on: it moves the main domain’s addresses away from a failed ingress node.';
export const NAT_NOTE =
  'A home node behind NAT can be an ingress node only if the public check reaches it: forward TCP 443 (and 80) on your router to it.';

/** A warn note (the mockup's note('warn', …)). */
export function WarnNote({ children, ...hooks }: { children: React.ReactNode; [hook: `data-${string}`]: string }) {
  return (
    <div {...hooks} className={cn('flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm', WRAP)}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn-text" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </div>
  );
}

/** a, b, c as <Mono>s, comma separated. */
function Addresses({ list }: { list: string[] }) {
  return (
    <>
      {list.map((a, i) => (
        <React.Fragment key={i}>
          {i ? ', ' : null}
          <Mono className={cn('text-xs', WRAP)}>{a}</Mono>
        </React.Fragment>
      ))}
    </>
  );
}

const plural = (n: number, one: string) => n + ' ' + one + (n === 1 ? '' : 's');

function DNSName({ d }: { d: HADNS }) {
  const addrs = d.addresses || [];
  const sites = d.per_site || [];
  return (
    <li data-ha-name={d.name} className="flex items-start gap-2">
      <Globe className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
      <div className={cn('min-w-0 space-y-1', WRAP)}>
        <div>
          <Mono className={cn('text-xs', WRAP)}>{d.name}</Mono> →{' '}
          {addrs.length ? <Addresses list={addrs} /> : <Badge variant="danger">no address</Badge>}
          {d.worst_case_text ? ': ' + d.worst_case_text : ''}
        </div>
        {sites.length ? (
          <div className="text-xs text-text-muted">
            {sites.map((s, i) => {
              const ingress = (s.ingress || []).length;
              const published = s.addresses || [];
              return (
                <React.Fragment key={i}>
                  {i ? ' · ' : null}
                  <span data-ha-dns-site={s.site}>
                    {s.site} <Badge variant={s.healthy ? 'success' : 'danger'}>{s.healthy ? 'healthy' : 'unhealthy'}</Badge>{' '}
                    {published.length ? (
                      <>
                        publishes <Addresses list={published} />
                      </>
                    ) : (
                      'publishes nothing'
                    )}{' '}
                    ({plural(ingress, 'ingress node')}
                    {s.blind_probers ? (
                      <>
                        , <Badge variant="warn">{plural(s.blind_probers, 'blind prober')}</Badge>
                      </>
                    ) : null}
                    ){s.worst_case_text ? ' — ' + s.worst_case_text : ''}
                  </span>
                </React.Fragment>
              );
            })}
          </div>
        ) : null}
      </div>
    </li>
  );
}

export function HAFrontdoor({ v }: { v: HAView }) {
  const { short } = useHubTime();
  const fd = v.frontdoor || { state: '', error: '', snapshot_stale: false, snapshot_at: '' };
  const dns = v.dns || [];
  const at = shortOr(short, fd.snapshot_at);
  return (
    <SettingsCard id="ha-frontdoor" title="Front door (DNS failover)" sub={FRONTDOOR_SUB}>
      <div className="space-y-3">
        {fd.error ? (
          <WarnNote data-ha-frontdoor-error="">{fd.error}</WarnNote>
        ) : fd.state ? (
          <div data-ha-frontdoor="" className="flex flex-wrap items-center gap-1 text-sm">
            Front door: <Badge variant={fd.state === 'leading' ? 'success' : 'warn'}>{fd.state}</Badge>
          </div>
        ) : null}
        {!fd.error && fd.state && fd.snapshot_stale ? (
          <WarnNote data-ha-frontdoor-stale="">
            The front door couldn’t read the cluster at its last round: the per-site view is {at ? 'from ' + at : 'unknown'}.
          </WarnNote>
        ) : null}
        {!v.enabled ? (
          <p className="text-sm text-text-muted">{FRONTDOOR_OFF}</p>
        ) : dns.length ? (
          <ul data-ha-dns="" className="space-y-2 text-sm">
            {dns.map((d, i) => (
              <DNSName key={i} d={d} />
            ))}
          </ul>
        ) : null}
        {v.credentials_note ? <WarnNote data-ha-credentials="">{v.credentials_note}.</WarnNote> : null}
        <p className="text-xs text-text-muted">{NAT_NOTE}</p>
      </div>
    </SettingsCard>
  );
}
