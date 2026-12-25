'use client';

/**
 * <NetworkVpnCard>: Settings → Network → VPN (was web/index.html
 * 5604–5640, loadVPNSettings), as settings-network.html draws it:
 *
 *   - the facts (read-only, set on the server): Mode and public enrolment,
 *     the VPN service (up, or down with wg.error and the init command), the
 *     built-in VPN, and the instances stopped fail closed;
 *   - Plan 3f's <VpnSettingsCard> (data-vpn-settings) with the settings
 *     from this read, on 7.0's card footer;
 *   - "VPN providers": a table (stacked cards below md) whose names open
 *     the provider's VPN tab, and the link to Access → VPN devices.
 *
 * A failed read shows the inline error with Try again; the other Network
 * cards don't depend on it. Server text (wg.error, labels, ids) is text.
 */
import * as React from 'react';
import Link from 'next/link';
import type { VPNProviderView, VPNView } from '@portcullis/api';
import {
  Badge,
  Mono,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  useMediaQuery,
} from '@portcullis/ui';
import { SettingsCard } from '../settings-card';
import { SectionError } from '../../access/section-error';
import { VpnSettingsCard } from '../../vpn/vpn-settings-card';
import { useVPNView } from '../../../lib/instance/queries';
import { instanceHref } from '../../../lib/updates/format';

const SUB =
  'Who may use Portcullis VPNs, how many built-in devices each person may have and for how long, and the VPN providers.';

export const PROVIDERS_FOOT_LEAD =
  'A provider’s name opens its VPN tab (wire it, the map, static assignments). Everyone’s devices: ';

const WRAP = '[overflow-wrap:anywhere]';
const LINK = 'font-medium text-accent underline-offset-2 hover:underline';

/** A provider's VPN tab on its instance page. */
export const providerHref = (id: string) => instanceHref(id, 'vpn');

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function Facts({ v }: { v: VPNView }) {
  const stopped = v.failed_closed ?? [];
  return (
    <dl data-vpn-facts="" className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
      <dt className="text-text-muted">Mode</dt>
      <dd className={`min-w-0 ${WRAP}`}>
        <code>{v.mode}</code> · public enrolment {v.public_enrol ? 'on' : 'off'}{' '}
        <span className="text-xs text-text-muted">
          (set on the server: <code>./portcullis vpn mode apps|admin|server</code>)
        </span>
      </dd>
      <dt className="text-text-muted">VPN service</dt>
      <dd className={`min-w-0 ${WRAP}`}>
        {v.wg?.up ? (
          <Badge variant="success">up</Badge>
        ) : (
          <>
            <Badge variant="danger">down</Badge>
            {v.wg?.error ? <> {v.wg.error}</> : null}{' '}
            <span className="text-xs text-text-muted">
              (on the server: <code>./portcullis vpn init</code>)
            </span>
          </>
        )}
      </dd>
      <dt className="text-text-muted">Built-in VPN</dt>
      <dd className={`min-w-0 ${WRAP}`}>
        {v.builtin ? (
          <>
            <Mono className="text-xs">{v.builtin.subnet}</Mono>, UDP port {v.builtin.port},{' '}
            {plural(v.builtin.devices, 'device', 'devices')}
          </>
        ) : (
          'off'
        )}
      </dd>
      {stopped.length > 0 ? (
        <>
          <dt className="text-text-muted">Stopped (fail closed)</dt>
          <dd className={`min-w-0 ${WRAP}`}>
            {stopped.map((id) => (
              <React.Fragment key={id}>
                <code>{id}</code> <Badge variant="danger">unreachable</Badge>{' '}
              </React.Fragment>
            ))}
            <span className="text-xs text-text-muted">VPN-only apps stop when their VPN is down.</span>
          </dd>
        </>
      ) : null}
    </dl>
  );
}

function ProviderName({ p }: { p: VPNProviderView }) {
  return (
    <span className={`min-w-0 ${WRAP}`}>
      <Link className={LINK} href={providerHref(p.id)}>
        {p.label}
      </Link>{' '}
      <Mono className="text-xs">{p.id}</Mono>
    </span>
  );
}

const ranges = (p: VPNProviderView) => ((p.ranges ?? []).length ? p.ranges.join(', ') : '—');

function MapBadge({ p }: { p: VPNProviderView }) {
  if (!p.wired) return null;
  return p.stale ? <Badge variant="warn">stale</Badge> : <Badge variant="success">fresh</Badge>;
}

function ProvidersTable({ list }: { list: VPNProviderView[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Provider</TableHead>
          <TableHead>Source</TableHead>
          <TableHead>Wired</TableHead>
          <TableHead>Ranges</TableHead>
          <TableHead>Devices</TableHead>
          <TableHead>Map</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {list.map((p) => (
          <TableRow key={p.id} data-vpn-provider={p.id}>
            <TableCell className="min-w-0 align-top">
              <ProviderName p={p} />
            </TableCell>
            <TableCell className="align-top text-xs">{p.source}</TableCell>
            <TableCell className="align-top">
              {p.wired ? <Badge variant="success">yes</Badge> : <Badge variant="outline">no</Badge>}
            </TableCell>
            <TableCell className={`align-top ${WRAP}`}>
              <Mono className="text-xs">{ranges(p)}</Mono>
            </TableCell>
            <TableCell className="align-top tabular-nums">{p.devices ?? 0}</TableCell>
            <TableCell className="align-top">
              <MapBadge p={p} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ProviderCards({ list }: { list: VPNProviderView[] }) {
  return (
    <ul className="space-y-2">
      {list.map((p) => (
        <li key={p.id} data-vpn-provider={p.id} className="min-w-0 space-y-1 rounded-lg border border-border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link className={`${LINK} min-w-0 ${WRAP}`} href={providerHref(p.id)}>
              {p.label}
            </Link>
            {p.wired ? <Badge variant="success">wired</Badge> : <Badge variant="outline">not wired</Badge>}
          </div>
          <p className={`text-xs text-text-muted ${WRAP}`}>
            <code>{p.id}</code> · {p.source}
          </p>
          <p className={`text-xs text-text-muted ${WRAP}`}>
            {ranges(p)} · {plural(p.devices ?? 0, 'device', 'devices')}
            {p.wired ? ` · map ${p.stale ? 'stale' : 'fresh'}` : ''}
          </p>
        </li>
      ))}
    </ul>
  );
}

function Providers({ list }: { list: VPNProviderView[] }) {
  const wide = useMediaQuery('(min-width: 768px)');
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="text-sm font-semibold">VPN providers</h3>
      {list.length === 0 ? (
        <p className="text-sm text-text-muted">No VPN providers.</p>
      ) : wide ? (
        <ProvidersTable list={list} />
      ) : (
        <ProviderCards list={list} />
      )}
      <p className="text-xs text-text-muted">
        {PROVIDERS_FOOT_LEAD}
        <Link className={LINK} href="/access/?section=vpn">
          Access → VPN devices
        </Link>
        .
      </p>
    </div>
  );
}

export function NetworkVpnCard() {
  const q = useVPNView();
  let body: React.ReactNode;
  if (q.isError) body = <SectionError what="VPN settings" error={q.error} onRetry={() => void q.refetch()} />;
  else if (!q.data) body = <p className="text-sm text-text-muted">Loading the VPN…</p>;
  else {
    const v = q.data;
    body = (
      <div className="min-w-0 space-y-4">
        <Facts v={v} />
        <VpnSettingsCard settings={v.settings ?? null}>
          <Providers list={v.providers ?? []} />
        </VpnSettingsCard>
      </div>
    );
  }
  return (
    <SettingsCard id="vpn" title="VPN" sub={SUB}>
      {body}
    </SettingsCard>
  );
}
