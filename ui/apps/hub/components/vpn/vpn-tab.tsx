'use client';

/**
 * <VpnTab inst>: a VPN provider's tab (Plan 3f Task 5). Shows:
 * - Use for Portcullis access + refresh setting + Save
 * - Facts: Ranges, Devices, Map freshness
 * - Left-out devices table (problems)
 * - Static assignments table (for static source)
 * - DNS records + acknowledge button
 */
import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type InstanceView, type VPNView } from '@portcullis/api';
import { Button, Mono, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, confirm, toast } from '@portcullis/ui';
import { dayDate, shortDate } from '../../lib/instance/format';
import { useVPNView } from '../../lib/instance/queries';
import { vpnOnlyThrough, leftOutRows } from '../../lib/vpn/model';
import { Pick } from '../settings/editors/pick';

function VpnProviderView({ inst, v }: { inst: InstanceView; v: VPNView }) {
  const id = inst.id;
  const qc = useQueryClient();
  const provider = v.providers.find((p) => p.id === id);

  const [wireState, setWireState] = React.useState<{ wired: boolean; refresh: string } | null>(null);
  const [staticForm, setStaticForm] = React.useState<{ ip: string; user: string; name: string }>({ ip: '', user: '', name: '' });
  const [staticError, setStaticError] = React.useState<string>('');
  const [result, setResult] = React.useState<{ ok: boolean; text: string } | null>(null);

  if (!provider) {
    return <div className="text-sm text-text-muted">This app has no VPN.</div>;
  }

  const state = wireState ?? { wired: provider.wired, refresh: provider.refresh };

  const refreshedText = provider.refreshed_at ? ' · refreshed ' + dayDate(provider.refreshed_at as string) : '';
  const mapStatus = !provider.wired ? 'not wired' : provider.stale ? 'stale' : 'fresh';

  const wireMut = useMutation({
    mutationFn: async (body: { wired: boolean; refresh: string }) => {
      await unwrap<void>(
        await api.PUT('/api/instances/{id}/vpn-provider', { params: { path: { id } }, body })
      );
      await qc.invalidateQueries({ queryKey: ['vpn'] });
    },
    onSuccess: () => {
      setResult({ ok: true, text: 'Saved.' });
      toast.success('VPN provider updated');
    },
    onError: (err) => setResult({ ok: false, text: (err as Error).message || 'The request failed.' }),
  });

  const handleWireSave = async () => {
    setResult(null);
    const wired = state.wired;
    const refresh = state.refresh;

    if (!wired) {
      const dead = vpnOnlyThrough(v.reach, id);
      const body = dead.length
        ? `These apps accept only ${id} and become unreachable: ${dead.join(', ')}.`
        : undefined;
      if (!(await confirm({ title: `Stop using ${id} for Portcullis access?`, body, danger: true }))) return;
    } else {
      if (
        !(await confirm({
          title: `Use ${id} for Portcullis access?`,
          body: 'Its devices become a way into VPN-only apps (still behind sign-in and bound to their owners).',
        }))
      )
        return;
    }

    wireMut.mutate({ wired, refresh });
  };

  const assignMut = useMutation({
    mutationFn: async (body: { user: string; name: string }) => {
      await unwrap<void>(
        await api.PUT('/api/instances/{id}/vpn-static/{ip}', {
          params: { path: { id, ip: encodeURIComponent(staticForm.ip) } },
          body,
        })
      );
      await qc.invalidateQueries({ queryKey: ['vpn'] });
    },
    onSuccess: () => {
      setStaticForm({ ip: '', user: '', name: '' });
      setStaticError('');
      toast.success('Static assignment added');
    },
    onError: (err) => {
      setStaticError((err as Error).message || 'The assignment failed.');
    },
  });

  const handleAssign = async () => {
    setStaticError('');
    const { ip, user, name } = staticForm;
    if (!ip || !user || !name) {
      setStaticError('All fields are required.');
      return;
    }
    if (
      !(await confirm({
        title: `Assign ${ip}?`,
        body: `Traffic from ${ip} counts as ${user}'s device ${name}.`,
      }))
    )
      return;

    assignMut.mutate({ user, name });
  };

  const unassignMut = useMutation({
    mutationFn: async (ip: string) => {
      await unwrap<void>(
        await api.DELETE('/api/instances/{id}/vpn-static/{ip}', {
          params: { path: { id, ip: encodeURIComponent(ip) } },
        })
      );
      await qc.invalidateQueries({ queryKey: ['vpn'] });
    },
    onSuccess: () => {
      toast.success('Static assignment removed');
    },
    onError: (err) => {
      setResult({ ok: false, text: (err as Error).message || 'The removal failed.' });
    },
  });

  const handleRemove = (ip: string) => {
    setResult(null);
    unassignMut.mutate(ip);
  };

  const dnsAckMut = useMutation({
    mutationFn: async () => {
      await unwrap<void>(
        await api.POST('/api/instances/{id}/vpn-dns/ack', { params: { path: { id } } })
      );
      await qc.invalidateQueries({ queryKey: ['vpn'] });
    },
    onSuccess: () => {
      toast.success('DNS records acknowledged');
    },
    onError: (err) => {
      setResult({ ok: false, text: (err as Error).message || 'The acknowledgement failed.' });
    },
  });

  const handleDnsAck = () => {
    setResult(null);
    dnsAckMut.mutate();
  };

  const leftOut = leftOutRows(provider);

  return (
    <div data-vpn-provider={id} className="space-y-6">
      <div>
        <h2 className="mb-3 text-lg font-semibold">{provider.label}</h2>

        {/* Wire section */}
        <div className="mb-4 space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-vpn-wire=""
              checked={state.wired}
              onChange={(e) => setWireState({ ...state, wired: e.target.checked })}
              className="rounded border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              style={{ minWidth: 'var(--pc-touch)', minHeight: 'var(--pc-touch)' }}
            />
            Use for Portcullis access
          </label>
          {provider.source === 'hook' && (
            <label className="flex items-center gap-2 text-sm">
              refresh
              <input
                type="text"
                data-vpn-refresh=""
                value={state.refresh}
                onChange={(e) => setWireState({ ...state, refresh: e.target.value })}
                className="w-20 rounded border border-border bg-surface px-2 py-1 text-sm"
                size={6}
              />
            </label>
          )}
          <Button data-vpn-act="wire" onClick={handleWireSave} disabled={wireMut.isPending} size="sm">
            Save
          </Button>
        </div>

        {/* Facts */}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="font-medium">Ranges</dt>
          <dd>{provider.ranges.join(', ')}</dd>
          <dt className="font-medium">Devices</dt>
          <dd>
            {provider.devices} ({provider.online} online)
          </dd>
          <dt className="font-medium">Map</dt>
          <dd>
            {mapStatus}
            {refreshedText}
          </dd>
          {provider.last_error && (
            <>
              <dt className="font-medium">Last error</dt>
              <dd className="text-danger-text">{provider.last_error}</dd>
            </>
          )}
        </dl>
      </div>

      {/* Left out table */}
      {leftOut.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Left out</h3>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Device</TableHead>
                  <TableHead>Left out because</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {leftOut.map((row, i) => (
                  <TableRow key={i}>
                    <TableCell>
                      <Mono>{row.device}</Mono>
                    </TableCell>
                    <TableCell>{row.reason}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {/* Static assignments */}
      {provider.source === 'static' && (
        <div data-vpn-static="">
          <h3 className="mb-2 text-sm font-semibold">Static assignments</h3>
          {provider.static.length > 0 && (
            <div className="mb-3 overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Address</TableHead>
                    <TableHead>Person</TableHead>
                    <TableHead>Device</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {provider.static.map((s) => (
                    <TableRow key={s.ip}>
                      <TableCell>
                        <Mono data-vpn-ip="">{s.ip}</Mono>
                      </TableCell>
                      <TableCell>{s.user}</TableCell>
                      <TableCell>{s.name}</TableCell>
                      <TableCell>
                        <Button
                          data-vpn-act="unassign"
                          onClick={() => handleRemove(s.ip)}
                          disabled={unassignMut.isPending}
                          variant="outline"
                          size="sm"
                        >
                          Remove
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          {/* Assign row */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-0">
                <label htmlFor="vpn-s-ip" className="block text-xs text-text-muted">
                  Address
                </label>
                <input
                  id="vpn-s-ip"
                  data-vpn-s-ip=""
                  type="text"
                  placeholder="address"
                  value={staticForm.ip}
                  onChange={(e) => setStaticForm({ ...staticForm, ip: e.target.value })}
                  className="w-32 rounded border border-border bg-surface px-2 py-1 text-sm"
                />
              </div>
              <div className="min-w-0 grow">
                <label htmlFor="vpn-s-user" className="block text-xs text-text-muted">
                  Person
                </label>
                <Pick
                  kind="person"
                  value={staticForm.user}
                  onChange={(v) => setStaticForm({ ...staticForm, user: v })}
                  label="Person"
                  data-vpn-s-user=""
                  population
                />
              </div>
              <div className="min-w-0 grow">
                <label htmlFor="vpn-s-name" className="block text-xs text-text-muted">
                  Device name
                </label>
                <input
                  id="vpn-s-name"
                  data-vpn-s-name=""
                  type="text"
                  placeholder="device name"
                  value={staticForm.name}
                  onChange={(e) => setStaticForm({ ...staticForm, name: e.target.value })}
                  className="w-full rounded border border-border bg-surface px-2 py-1 text-sm"
                />
              </div>
              <Button data-vpn-act="assign" onClick={handleAssign} disabled={assignMut.isPending} size="sm">
                Assign
              </Button>
            </div>
            {staticError && (
              <div role="alert" className="text-sm text-danger-text">
                {staticError}
              </div>
            )}
          </div>
        </div>
      )}

      {/* DNS */}
      <div data-vpn-dns="">
        <h3 className="mb-2 text-sm font-semibold">DNS</h3>
        {provider.dns_manual && <p className="mb-2 text-sm">Configure these records in the app by hand, then acknowledge.</p>}
        {provider.dns_error && (
          <p className="mb-2 text-sm text-warn-text">The DNS hook failed: {provider.dns_error}</p>
        )}
        {provider.dns_records.length > 0 && (
          <div className="mb-2 overflow-x-auto">
            <Table>
              <TableBody>
                {provider.dns_records.map((r, i) => (
                  <TableRow key={i}>
                    <TableCell>
                      <Mono>{r.name}</Mono>
                    </TableCell>
                    <TableCell>A</TableCell>
                    <TableCell>
                      <Mono>{r.value}</Mono>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {provider.dns_manual &&
          (provider.dns_acked ? (
            <p className="text-sm text-text-muted">Acknowledged.</p>
          ) : (
            <Button data-vpn-act="dns-ack" onClick={handleDnsAck} disabled={dnsAckMut.isPending} variant="outline" size="sm">
              I configured them
            </Button>
          ))}
      </div>

      {/* Result */}
      {result && (
        <div data-vpn-result="" role={result.ok ? 'status' : 'alert'} className={result.ok ? 'text-sm text-text-muted' : 'text-sm text-danger-text'}>
          {result.text}
        </div>
      )}
    </div>
  );
}

export function VpnTab({ inst }: { inst: InstanceView }) {
  const { data: vpn, isLoading, error } = useVPNView(true);

  if (isLoading) return <Skeleton className="h-64" />;
  if (error) {
    return (
      <div role="alert" className="text-sm text-danger-text" data-vpn-tab-error="">
        {(error as Error).message || 'The VPN view could not be read.'}
      </div>
    );
  }
  if (!vpn) return <div className="text-sm text-text-muted">No VPN data available.</div>;

  return <VpnProviderView inst={inst} v={vpn} />;
}
