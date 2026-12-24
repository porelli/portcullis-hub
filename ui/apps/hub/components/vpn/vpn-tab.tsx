'use client';

/**
 * <VpnTab inst>: a VPN app's provider page (the old renderVPNTab /
 * vpnTabAct, instance-tabs.html's VPN frames), from GET /api/vpn's entry
 * for this instance:
 * - the provider card (data-vpn-provider): Use for Portcullis access, the
 *   refresh (a hook-mapped provider only) and Save…, which asks first
 *   (switching off lists the apps that accept only this provider: they
 *   become unreachable) and then PUTs {wired, refresh}; the facts (Ranges,
 *   Devices, Map) and the devices the map left out, with why;
 * - Static assignments (a static provider only): Address, Person, Device,
 *   Remove (DELETE …/vpn-static/<ip>, the IP percent-encoded once by the
 *   client), and the Assign row (address, person picker, device name),
 *   whose Assign… asks, then PUTs; a refusal stays in the row with what was
 *   typed;
 * - DNS: the records, and for a hand-configured app I configured them
 *   (POST …/vpn-dns/ack).
 * On the phone the left-out and static rows stack. Every write is a
 * <Button write>; refusals are inline next to what they concern.
 */
import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type InstanceView, type VPNProviderView, type VPNView } from '@portcullis/api';
import {
  Badge,
  Button,
  Mono,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  confirm,
  toast,
  useMediaQuery,
} from '@portcullis/ui';
import { shortDate } from '../../lib/instance/format';
import { useVPNView } from '../../lib/instance/queries';
import { leftOutRows, vpnOnlyThrough } from '../../lib/vpn/model';
import { OverviewCard } from '../instance/overview/card';
import { Pick } from '../settings/editors/pick';

const NOTE = 'text-sm text-text-muted';
const ALERT = 'text-sm text-danger-text';
const INPUT =
  'w-full min-w-0 rounded border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';
const TOUCH = { minHeight: 'var(--pc-touch)' } as const;

const errText = (err: unknown, fallback: string) => (err as Error | null)?.message || fallback;

type Result = { ok: boolean; text: string } | null;

/** Use for Portcullis access, the refresh, Save…, the facts and the left-out devices. */
function ProviderCard({ id, p, v, wide }: { id: string; p: VPNProviderView; v: VPNView; wide: boolean }) {
  const qc = useQueryClient();
  const [draft, setDraft] = React.useState<{ wired: boolean; refresh: string } | null>(null);
  const [result, setResult] = React.useState<Result>(null);
  const hook = p.source === 'hook';
  const form = draft ?? { wired: p.wired, refresh: p.refresh || '60s' };

  const save = useMutation({
    mutationFn: async (body: { wired: boolean; refresh: string }) => {
      await unwrap(await api.PUT('/api/instances/{id}/vpn-provider', { params: { path: { id } }, body }));
      await qc.invalidateQueries({ queryKey: ['vpn'] });
    },
    onSuccess: (_d, body) => {
      setDraft(null);
      setResult({ ok: true, text: 'Saved.' });
      toast.success(body.wired ? id + ' is used for Portcullis access' : id + ' is no longer used for Portcullis access');
    },
    onError: (err) => setResult({ ok: false, text: errText(err, 'The VPN provider could not be saved.') }),
  });

  const submit = async () => {
    if (save.isPending) return;
    const { wired } = form;
    let ok: boolean;
    if (wired) {
      ok = await confirm({
        title: 'Use ' + id + ' for Portcullis access?',
        body: 'Its devices become a way into VPN-only apps (still behind sign-in and bound to their owners).',
      });
    } else {
      const dead = vpnOnlyThrough(v.reach, id);
      ok = await confirm({
        title: 'Stop using ' + id + ' for Portcullis access?',
        body: dead.length ? (
          <>
            {'These apps accept only ' + id + ' and become unreachable: '}
            {dead.map((d, i) => (
              <React.Fragment key={d}>
                {i > 0 && ', '}
                <Mono>{d}</Mono>
              </React.Fragment>
            ))}
            .
          </>
        ) : undefined,
        confirmLabel: 'Stop using it',
        danger: true,
      });
    }
    if (!ok) return;
    setResult(null);
    save.mutate({ wired, refresh: hook ? form.refresh.trim() : '' });
  };

  const left = leftOutRows(p);
  return (
    <OverviewCard title={p.label || id} data-vpn-provider={id} className="space-y-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            data-vpn-wire=""
            className="rounded border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            style={{ minWidth: 'var(--pc-touch)', minHeight: 'var(--pc-touch)' }}
            checked={form.wired}
            onChange={(e) => {
              setDraft({ ...form, wired: e.target.checked });
              setResult(null);
            }}
          />
          Use for Portcullis access
        </label>
        {hook && (
          <label className="flex items-center gap-2 text-sm">
            refresh
            <input
              type="text"
              data-vpn-refresh=""
              className={INPUT + ' w-24 font-mono'}
              style={TOUCH}
              value={form.refresh}
              onChange={(e) => {
                setDraft({ ...form, refresh: e.target.value });
                setResult(null);
              }}
            />
          </label>
        )}
        <Button write type="button" size="sm" data-vpn-act="wire" disabled={save.isPending} onClick={() => void submit()}>
          Save…
        </Button>
      </div>
      <div data-vpn-result="" className="mt-2">
        {result && (
          <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'text-sm' : ALERT}>
            {result.text}
          </p>
        )}
      </div>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm" data-vpn-facts="">
        <dt className="text-text-muted">Ranges</dt>
        <dd className="break-words">
          <Mono>{(p.ranges || []).join(', ') || '—'}</Mono>
        </dd>
        <dt className="text-text-muted">Devices</dt>
        <dd>
          {p.devices || 0} ({p.online || 0} online)
        </dd>
        <dt className="text-text-muted">Map</dt>
        <dd>
          {p.wired ? <Badge variant={p.stale ? 'warn' : 'success'}>{p.stale ? 'stale' : 'fresh'}</Badge> : 'not wired'}
          {p.refreshed_at ? ' · refreshed ' + shortDate(p.refreshed_at) : ''}
        </dd>
        {p.last_error && (
          <>
            <dt className="text-text-muted">Last error</dt>
            <dd className="break-words text-danger-text">{p.last_error}</dd>
          </>
        )}
      </dl>
      {left.length > 0 &&
        (wide ? (
          <Table className="mt-3" aria-label="Left out of the map" data-vpn-left-out="">
            <TableHeader>
              <TableRow>
                <TableHead>Device</TableHead>
                <TableHead>Left out because</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {left.map((r, i) => (
                <TableRow key={r.device + ':' + i} data-vpn-left-row="">
                  <TableCell>
                    <Mono>{r.device}</Mono>
                  </TableCell>
                  <TableCell className="text-sm">{r.reason}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <ul className="mt-3 divide-y divide-border" aria-label="Left out of the map" data-vpn-left-out="">
            {left.map((r, i) => (
              <li key={r.device + ':' + i} data-vpn-left-row="" className="space-y-1 py-2 text-sm">
                <div>
                  <Mono className="font-semibold">{r.device}</Mono>
                </div>
                <div className="break-words text-text-muted">{r.reason}</div>
              </li>
            ))}
          </ul>
        ))}
    </OverviewCard>
  );
}

/** A static assignment's Remove and its refusal. */
function RemoveCell({ id, ip }: { id: string; ip: string }) {
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: async () => {
      // openapi-fetch percent-encodes path params (IPv6's colons): encoded once, never twice.
      await unwrap<void>(await api.DELETE('/api/instances/{id}/vpn-static/{ip}', { params: { path: { id, ip } } }));
      await qc.invalidateQueries({ queryKey: ['vpn'] });
    },
    onSuccess: () => toast.success(ip + ' unassigned'),
  });
  return (
    <div className="space-y-1">
      <Button
        write
        type="button"
        variant="outline"
        size="sm"
        data-vpn-act="unassign"
        aria-label={'Remove ' + ip}
        disabled={remove.isPending}
        onClick={() => remove.mutate()}
      >
        Remove
      </Button>
      {remove.error && (
        <p role="alert" className={ALERT}>
          {errText(remove.error, 'The assignment could not be removed.')}
        </p>
      )}
    </div>
  );
}

const EMPTY_ROW = { ip: '', user: '', name: '' };

/** Static assignments: the rows, Remove, and the Assign row. */
function StaticCard({ id, p, wide }: { id: string; p: VPNProviderView; wide: boolean }) {
  const qc = useQueryClient();
  const [row, setRow] = React.useState(EMPTY_ROW);
  const [refusal, setRefusal] = React.useState('');
  const alertId = React.useId();
  const rows = p.static || [];

  const assign = useMutation({
    mutationFn: async (a: { ip: string; user: string; name: string }) => {
      await unwrap<void>(
        await api.PUT('/api/instances/{id}/vpn-static/{ip}', {
          params: { path: { id, ip: a.ip } },
          body: { user: a.user, name: a.name },
        })
      );
      await qc.invalidateQueries({ queryKey: ['vpn'] });
    },
    onSuccess: (_d, a) => {
      setRow(EMPTY_ROW);
      toast.success(a.ip + ' assigned to ' + a.user);
    },
    // The refusal stays in the row, and so does what was typed.
    onError: (err) => setRefusal(errText(err, 'The address could not be assigned.')),
  });

  const edit = (next: Partial<typeof row>) => {
    setRow({ ...row, ...next });
    setRefusal('');
  };

  const submit = async () => {
    if (assign.isPending) return;
    const ip = row.ip.trim();
    const user = row.user.trim();
    const name = row.name.trim();
    if (!ip || !user || !name) {
      setRefusal('Type the address, the person and the device name.');
      return;
    }
    const ok = await confirm({
      title: 'Assign ' + ip + '?',
      body: 'Traffic from ' + ip + ' counts as ' + user + "'s device " + name + '.',
    });
    if (!ok) return;
    setRefusal('');
    assign.mutate({ ip, user, name });
  };

  const described = refusal ? alertId : undefined;
  return (
    <OverviewCard title="Static assignments" data-vpn-static="" className="space-y-0">
      {!rows.length ? (
        <p className={NOTE}>No addresses are assigned yet.</p>
      ) : wide ? (
        <Table aria-label="Static assignments">
          <TableHeader>
            <TableRow>
              <TableHead>Address</TableHead>
              <TableHead>Person</TableHead>
              <TableHead>Device</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((s) => (
              <TableRow key={s.ip} data-vpn-static-row="">
                <TableCell>
                  <Mono data-vpn-ip={s.ip}>{s.ip}</Mono>
                </TableCell>
                <TableCell>{s.user}</TableCell>
                <TableCell>{s.name}</TableCell>
                <TableCell className="text-right">
                  <RemoveCell id={id} ip={s.ip} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <ul className="divide-y divide-border" aria-label="Static assignments">
          {rows.map((s) => (
            <li key={s.ip} data-vpn-static-row="" className="space-y-1 py-2 text-sm">
              <div>
                <Mono data-vpn-ip={s.ip} className="font-semibold">
                  {s.ip}
                </Mono>
              </div>
              <div className="break-words text-text-muted">
                {s.user} · {s.name}
              </div>
              <RemoveCell id={id} ip={s.ip} />
            </li>
          ))}
        </ul>
      )}
      <div data-vpn-assign="" className="mt-3 space-y-2">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-center">
          <input
            type="text"
            data-vpn-s-ip=""
            aria-label="Address"
            placeholder="address"
            autoComplete="off"
            spellCheck={false}
            className={INPUT + ' font-mono'}
            style={TOUCH}
            value={row.ip}
            aria-invalid={refusal ? true : undefined}
            aria-describedby={described}
            onChange={(e) => edit({ ip: e.target.value })}
          />
          <Pick
            kind="person"
            population
            label="Person"
            placeholder="person"
            data-vpn-s-user=""
            style={TOUCH}
            value={row.user}
            aria-invalid={refusal ? true : undefined}
            aria-describedby={described}
            onChange={(user) => edit({ user })}
          />
          <input
            type="text"
            data-vpn-s-name=""
            aria-label="Device name"
            placeholder="device name"
            autoComplete="off"
            className={INPUT}
            style={TOUCH}
            value={row.name}
            aria-invalid={refusal ? true : undefined}
            aria-describedby={described}
            onChange={(e) => edit({ name: e.target.value })}
          />
          <Button write type="button" size="sm" data-vpn-act="assign" disabled={assign.isPending} onClick={() => void submit()}>
            Assign…
          </Button>
        </div>
        {refusal && (
          <p id={alertId} role="alert" className={ALERT}>
            {refusal}
          </p>
        )}
      </div>
    </OverviewCard>
  );
}

/** DNS: the records and, for an app configured by hand, I configured them. */
function DnsCard({ id, p }: { id: string; p: VPNProviderView }) {
  const qc = useQueryClient();
  const ack = useMutation({
    mutationFn: async () => {
      await unwrap<void>(await api.POST('/api/instances/{id}/vpn-dns/ack', { params: { path: { id } } }));
      await qc.invalidateQueries({ queryKey: ['vpn'] });
    },
    onSuccess: () => toast.success('DNS records of ' + id + ' acknowledged'),
  });
  const records = p.dns_records || [];
  return (
    <OverviewCard title="DNS" data-vpn-dns="" className="space-y-0">
      {p.dns_manual ? (
        <p className="mb-2 text-sm">Configure these records in the app by hand, then acknowledge.</p>
      ) : p.dns_error ? (
        <p className="mb-2 break-words text-sm text-warn-text">The DNS hook failed: {p.dns_error}</p>
      ) : null}
      {records.length > 0 && (
        <Table aria-label="DNS records">
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Value</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {records.map((r, i) => (
              <TableRow key={r.name + ':' + i} data-vpn-dns-row="">
                <TableCell className="break-all">
                  <Mono>{r.name}</Mono>
                </TableCell>
                <TableCell>{r.type || 'A'}</TableCell>
                <TableCell className="break-all">
                  <Mono>{r.value}</Mono>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {p.dns_manual &&
        (p.dns_acked ? (
          <p className={NOTE + ' mt-2'}>Acknowledged.</p>
        ) : (
          <div className="mt-2 space-y-1">
            <Button
              write
              type="button"
              variant="outline"
              size="sm"
              data-vpn-act="dns-ack"
              disabled={ack.isPending}
              onClick={() => ack.mutate()}
            >
              I configured them
            </Button>
            {ack.error && (
              <p role="alert" className={ALERT}>
                {errText(ack.error, 'The records could not be acknowledged.')}
              </p>
            )}
          </div>
        ))}
    </OverviewCard>
  );
}

export function VpnTab({ inst }: { inst: InstanceView }) {
  const id = inst.id;
  const { data: v, error, isPending } = useVPNView(true);
  const wide = useMediaQuery('(min-width: 768px)');

  if (isPending) return <Skeleton className="h-64" />;
  if (error || !v) {
    return (
      <p role="alert" className={ALERT} data-vpn-tab-error="">
        {errText(error, 'The VPN view could not be read.')}
      </p>
    );
  }
  const p = (v.providers || []).find((x) => x.id === id);
  if (!p) return <p className={NOTE}>This app has no VPN.</p>;

  return (
    <div className="grid gap-3 lg:grid-cols-2" data-vpn-tab="">
      <div className="min-w-0 space-y-3">
        <ProviderCard id={id} p={p} v={v} wide={wide} />
        {p.source === 'static' && <StaticCard id={id} p={p} wide={wide} />}
      </div>
      <div className="min-w-0">
        <DnsCard id={id} p={p} />
      </div>
    </div>
  );
}
