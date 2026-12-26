'use client';

/**
 * <VPNCard>: VPN devices (the old loadVPN / removeVPN): every provider's,
 * one row per device (data-vpn-id, data-vpn-name). A built-in device has
 * Remove… when source.remove is given (a confirm, Cancel focused); a
 * provider app's device links to its Hub page ("Manage in <provider> ↗",
 * only on a safe Hub URL). Read once, and again after a removal.
 *
 * The person page: {list: /api/people/{u}/vpn-devices, remove} (remove
 * only with can.vpn_remove); 9e passes its own.
 */
import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Wifi } from 'lucide-react';
import { requestJSON } from '@portcullis/api';
import { Button, confirm, hubHref, hubLinkProps, useSession } from '@portcullis/ui';

export interface VPNDevice {
  id: string;
  provider: string;
  provider_label: string;
  name: string;
  address: string;
  online: boolean;
  managed: boolean;
  manage?: { route: string; params?: Record<string, string>; label: string };
}

export interface VPNSource {
  /** The list's URL. */
  list: string;
  /** A device's DELETE URL; absent: no Remove. */
  remove?: (id: string) => string;
}

export const vpnKey = (list: string) => ['vpn-devices', list] as const;

function manageHref(session: ReturnType<typeof useSession>, m: VPNDevice['manage']): string {
  if (!m || typeof m.route !== 'string' || !/^\/[a-z0-9/_-]*$/.test(m.route)) return '';
  const q = new URLSearchParams(m.params || {}).toString();
  return hubHref(session, m.route + (q ? `?${q}` : ''));
}

export function VPNCard({ source, headingId = 'msi-vpn-h' }: { source: VPNSource; headingId?: string }) {
  const session = useSession();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: vpnKey(source.list),
    retry: false,
    queryFn: async () => {
      const r = await requestJSON<VPNDevice[] | { devices?: VPNDevice[] }>(source.list);
      return Array.isArray(r) ? r : (r && r.devices) || [];
    },
  });
  const [err, setErr] = React.useState('');
  const remove = (d: VPNDevice) =>
    void confirm({
      title: `Remove ${d.name}?`,
      body: <p>It can’t connect any more.</p>,
      confirmLabel: 'Remove',
      danger: true,
      onApprove: async () => {
        await requestJSON(source.remove!(d.id), { method: 'DELETE' });
        setErr('');
        await qc.invalidateQueries({ queryKey: vpnKey(source.list) });
      },
    });
  return (
    <div className="space-y-2">
      <h3 id={headingId} className="flex items-center gap-2 text-sm font-semibold">
        <Wifi className="size-4" aria-hidden="true" />
        VPN devices
      </h3>
      {q.isError ? (
        <p className="text-sm text-text-muted">
          VPN devices aren’t available: {q.error instanceof Error ? q.error.message : String(q.error)}
        </p>
      ) : q.isPending ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : (
        <ul data-msi-vpn="" aria-labelledby={headingId} className="divide-y divide-border text-sm">
          {q.data.length === 0 && <li className="py-1.5 text-text-muted">No VPN devices.</li>}
          {q.data.map((d) => {
            const href = d.managed ? '' : manageHref(session, d.manage);
            return (
              <li
                key={d.id}
                data-vpn-id={d.id}
                data-vpn-name={d.name}
                className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-1.5"
              >
                <span className="min-w-0 break-words font-medium">{d.name}</span>
                <span className="min-w-0 text-text-muted">
                  {[d.managed ? 'built-in VPN' : d.provider_label, d.address].filter(Boolean).join(' · ') +
                    (d.online ? ' · online' : '')}
                </span>
                <span className="flex-1" />
                {d.managed ? (
                  source.remove && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      write
                      data-msi-act="vpn-remove"
                      data-vpn-id={d.id}
                      data-vpn-name={d.name}
                      onClick={() => remove(d)}
                    >
                      Remove…
                    </Button>
                  )
                ) : href ? (
                  <a
                    href={href}
                    {...hubLinkProps(true)}
                    className="inline-flex items-center gap-1 underline underline-offset-2"
                  >
                    Manage in {d.provider_label}
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                    <span className="sr-only">(opens the Hub in a new tab)</span>
                  </a>
                ) : (
                  <span className="text-text-muted">managed in {d.provider_label}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {err && (
        <p role="alert" className="text-sm text-danger-text">
          {err}
        </p>
      )}
    </div>
  );
}
