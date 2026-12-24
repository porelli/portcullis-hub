'use client';

/**
 * <VPNDevices> (web/access.js renderVPN(); Access mockup (d)): Access →
 * VPN devices, ACCESS_SLOTS.sections.vpn.
 *
 * - Reads useVPNDevices() (no polling; again after each Remove and on Try
 *   again).
 * - From md up a table: Person (their page on people.<domain>), Device,
 *   Provider (provider_label), Address (<Mono>), Last seen, Expires
 *   ("never"), Status (a badge with the word online / offline) and the
 *   action. The table is drawn by hand so a refused Remove can show in a
 *   row of its own under the device's row (DataTable has no detail rows);
 *   below md it is DataTable's stacked cards ("Laptop of anna · online").
 * - The action: a built-in device (managed) gets Remove… (data-vpn-remove,
 *   removeDevice()); a provider device gets its manage link ("Manage in
 *   NetBird →") only when ROUTE_PATHS.hub has the route (routeHref), else
 *   "in <provider_label>" as text.
 * - removeDevice(d): a confirm() with the old words, Cancel focused, a red
 *   "Remove the device", a bottom sheet below md. Approved, it sends
 *   DELETE /api/vpn/devices/{id}; a refusal stays under its row
 *   ("Couldn't remove it: <status> <message>. Nothing changed.",
 *   role="alert"); either way the list is read again.
 * - Device names and every other server string are text nodes.
 */
import * as React from 'react';
import Link from 'next/link';
import type { ColumnDef } from '@tanstack/react-table';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Wifi, XCircle } from 'lucide-react';
import { api, ApiError, unwrap, type HostDeviceView } from '@portcullis/api';
import { Badge, Button, confirm, DataTable, EmptyState, Mono, Skeleton, useMediaQuery, useSession } from '@portcullis/ui';
import { personHref } from '../../lib/access/model';
import { useVPNDevices } from '../../lib/access/queries';
import { routeHref } from '../../lib/route-href';
import { useHubTime, type HubTime } from '../../lib/time/hub-time';
import { PHONE } from '../ssh/code-dialog';
import { SectionError } from './section-error';
import type { SlotProps } from './slots';

const HEADS = ['Person', 'Device', 'Provider', 'Address', 'Last seen', 'Expires', 'Status'];

const lastSeen = (d: HostDeviceView, t: HubTime) => (d.last_seen ? t.short(d.last_seen) : 'never');
const expires = (d: HostDeviceView, t: HubTime) => (d.expires ? t.date(d.expires) : 'never');

/** "<status> <message>" of a refusal, without a trailing period. */
function refusalText(err: unknown): string {
  const e = err instanceof Error ? err : new Error(String(err));
  const message = (e.message || 'failed').trim().replace(/\.+$/, '');
  const status = e instanceof ApiError && e.status ? `${e.status} ` : '';
  return status + message;
}

function peopleHost(peopleURL: string): string {
  try {
    return new URL(peopleURL).host;
  } catch {
    return '';
  }
}

function Person({ user }: { user: string }) {
  const session = useSession();
  const host = peopleHost(session.people_url);
  return (
    <a
      href={personHref(session, user)}
      target="_blank"
      rel="noopener noreferrer"
      title={host ? `Open ${user}'s page on ${host}` : undefined}
      className="font-mono text-primary underline-offset-2 hover:underline"
    >
      {user}
    </a>
  );
}

function Status({ d }: { d: HostDeviceView }) {
  return (
    <Badge variant={d.online ? 'success' : 'secondary'} className="gap-1.5">
      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
      {d.online ? 'online' : 'offline'}
    </Badge>
  );
}

interface RowCtx {
  t: HubTime;
  remove: (d: HostDeviceView) => void;
}

function Action({ d, ctx }: { d: HostDeviceView; ctx: RowCtx }) {
  if (d.managed) {
    return (
      <Button
        write
        type="button"
        variant="outline"
        size="sm"
        className="text-danger-text"
        data-vpn-remove={d.id}
        aria-label={`Remove ${d.user}'s VPN device ${d.name}…`}
        onClick={() => ctx.remove(d)}
      >
        Remove…
      </Button>
    );
  }
  const href = routeHref(d.manage);
  if (href && d.manage) {
    return (
      <Link
        href={href}
        data-vpn-manage={d.id}
        className="inline-flex items-center gap-1 whitespace-nowrap text-sm text-primary underline-offset-2 hover:underline"
      >
        {d.manage.label}
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    );
  }
  return <span className="whitespace-nowrap text-sm text-text-muted">in {d.provider_label}</span>;
}

function Refusal({ text }: { text: string }) {
  return (
    <div
      role="alert"
      data-vpn-refusal=""
      className="flex items-start gap-2 break-words rounded border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
    >
      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger-text" aria-hidden="true" />
      <span className="min-w-0">
        Couldn&apos;t remove it: <Mono>{text}</Mono>. Nothing changed.
      </span>
    </div>
  );
}

function Table({ devices, refused, ctx }: { devices: HostDeviceView[]; refused: Record<string, string>; ctx: RowCtx }) {
  return (
    <div className="relative w-full overflow-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-border">
          <tr>
            {HEADS.map((h) => (
              <th key={h} className="h-10 px-2 text-left align-middle font-medium text-text-muted">
                {h}
              </th>
            ))}
            <th className="h-10 px-2">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {devices.map((d) => (
            <React.Fragment key={d.id}>
              <tr data-vpn-device={d.id} className={refused[d.id] ? '' : 'border-b border-border'}>
                <td className="p-2 align-middle">
                  <Person user={d.user} />
                </td>
                <td className="max-w-[16rem] truncate p-2 align-middle" title={d.name}>
                  {d.name}
                </td>
                <td className="p-2 align-middle">{d.provider_label}</td>
                <td className="whitespace-nowrap p-2 align-middle">{d.address ? <Mono>{d.address}</Mono> : '—'}</td>
                <td className="whitespace-nowrap p-2 align-middle tabular-nums">{lastSeen(d, ctx.t)}</td>
                <td className="whitespace-nowrap p-2 align-middle tabular-nums">{expires(d, ctx.t)}</td>
                <td className="p-2 align-middle">
                  <Status d={d} />
                </td>
                <td className="p-2 text-right align-middle">
                  <Action d={d} ctx={ctx} />
                </td>
              </tr>
              {refused[d.id] && (
                <tr data-vpn-refused={d.id} className="border-b border-border">
                  <td colSpan={8} className="px-2 pb-3">
                    <Refusal text={refused[d.id]!} />
                  </td>
                </tr>
              )}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Card({ d, refusal, ctx }: { d: HostDeviceView; refusal: string | undefined; ctx: RowCtx }) {
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-border bg-surface p-3 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
        <span className="min-w-0 break-words">
          <b>{d.name}</b> of <Person user={d.user} />
        </span>
        <span aria-hidden="true"> · </span>
        <Status d={d} />
      </div>
      <p className="break-words text-text-muted">
        {d.provider_label} · {d.address ? <Mono>{d.address}</Mono> : '—'}
      </p>
      <p className="break-words text-text-muted">
        last seen {lastSeen(d, ctx.t)} · expires {expires(d, ctx.t)}
      </p>
      <div className="flex justify-end">
        <Action d={d} ctx={ctx} />
      </div>
      {refusal && <Refusal text={refusal} />}
    </div>
  );
}

const CARD_COLUMNS: ColumnDef<HostDeviceView>[] = [{ id: 'device', header: 'Device', cell: ({ row }) => row.original.name }];
const cardRowProps = (d: HostDeviceView) => ({ 'data-vpn-device': d.id });

export function VPNDevices(_props: SlotProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const t = useHubTime();
  const session = useSession();
  const q = useVPNDevices();
  const qc = useQueryClient();
  const [refused, setRefused] = React.useState<Record<string, string>>({});

  const removeDevice = React.useCallback(
    async (d: HostDeviceView) => {
      const ok = await confirm({
        title: `Remove ${d.user}'s VPN device "${d.name}"?`,
        body: (
          <p className="break-words">
            It can&apos;t connect any more. {d.user} can add a new device on their VPN page.
          </p>
        ),
        confirmLabel: 'Remove the device',
        danger: true,
        className: PHONE,
      });
      if (!ok) return;
      setRefused(({ [d.id]: _gone, ...rest }) => rest);
      try {
        await unwrap<void>(await api.DELETE('/api/vpn/devices/{id}', { params: { path: { id: d.id } } }));
      } catch (err) {
        setRefused((r) => ({ ...r, [d.id]: refusalText(err) }));
      }
      await qc.invalidateQueries({ queryKey: ['vpn', 'devices'] });
    },
    [qc]
  );

  const ctx: RowCtx = { t, remove: (d) => void removeDevice(d) };

  if (q.error && !q.data) {
    return <SectionError what="VPN devices" error={q.error} onRetry={() => void q.refetch()} />;
  }
  const devices = q.data;
  if (!devices) return <Skeleton data-vpn-loading="" className="h-32 w-full" />;

  const host = peopleHost(session.people_url);

  return (
    <div className="min-w-0 space-y-3">
      <p data-vpn-intro="" className="text-sm text-text-muted">
        Every person&apos;s VPN devices on every provider.
      </p>
      {!devices.length ? (
        <EmptyState
          data-vpn-empty=""
          title="No VPN devices"
          description={`People add devices on their VPN page (${host}/vpn). Provider apps' devices show here too.`}
        >
          <Wifi className="mx-auto h-6 w-6 text-text-muted" aria-hidden="true" />
        </EmptyState>
      ) : wide ? (
        <Table devices={devices} refused={refused} ctx={ctx} />
      ) : (
        <DataTable
          columns={CARD_COLUMNS}
          data={devices}
          rowProps={cardRowProps}
          renderCard={(d) => <Card d={d} refusal={refused[d.id]} ctx={ctx} />}
        />
      )}
      <p data-vpn-footer="" className="text-sm text-text-muted">
        Built-in devices can be removed here. A provider app&apos;s devices are managed in that app.
      </p>
    </div>
  );
}
