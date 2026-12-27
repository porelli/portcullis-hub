'use client';

/**
 * <DeviceList> (#vpn-list): the caller's devices (the old vpn.js
 * renderList), a table that becomes stacked cards below md with every
 * action visible. Each row carries data-vpn-id and data-vpn-name. Built-in
 * (managed) rows have Rename, Renew and Remove…; the others say where they
 * are managed. Times are in the Hub's zone. Names, labels and addresses
 * are text nodes.
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { CircleX, Lock, Pencil, Trash2, Wifi } from 'lucide-react';
import { Badge, Button, DataTable, Mono, agoWords, hubDate, useChrome } from '@portcullis/ui/vpn';
import type { VPNDeviceView } from '../lib/queries';

export interface DeviceActions {
  onRename: (d: VPNDeviceView) => void;
  onRenew: (d: VPNDeviceView) => void;
  onRemove: (d: VPNDeviceView) => void;
}

export interface DeviceListProps extends DeviceActions {
  devices: VPNDeviceView[];
  /** A refusal of a row's action, shown on that row. */
  rowError?: { id: string; text: string } | null;
}

function useWhen() {
  const zone = useChrome().timeZone || 'UTC';
  const [now] = React.useState(() => Date.now());
  return {
    seen: (iso: string | null | undefined) => (iso ? agoWords(iso, now) : 'never'),
    expires: (iso: string | null | undefined) => (iso ? hubDate(iso, zone) : 'never'),
  };
}

function State({ online }: { online: boolean }) {
  return <Badge variant={online ? 'success' : 'outline'}>{online ? 'online' : 'offline'}</Badge>;
}

function Actions({ d, onRename, onRenew, onRemove }: { d: VPNDeviceView } & DeviceActions) {
  if (!d.managed) {
    return <span className="text-sm text-text-muted">managed in {d.provider_label}</span>;
  }
  const tall = { minHeight: 'var(--pc-touch)' };
  return (
    <div className="flex flex-wrap gap-2 md:justify-end">
      <Button
        write
        type="button"
        size="sm"
        variant="outline"
        data-vpn-act="rename"
        onClick={() => onRename(d)}
        style={tall}
        aria-label={`Rename ${d.name}`}
      >
        <Pencil className="h-4 w-4" aria-hidden="true" />
        Rename
      </Button>
      <Button
        write
        type="button"
        size="sm"
        variant="outline"
        data-vpn-act="renew"
        onClick={() => onRenew(d)}
        style={tall}
        aria-label={`Renew ${d.name}`}
      >
        <Lock className="h-4 w-4" aria-hidden="true" />
        Renew
      </Button>
      <Button
        write
        type="button"
        size="sm"
        variant="outline"
        data-vpn-act="remove"
        onClick={() => onRemove(d)}
        style={tall}
        className="text-danger-text"
        aria-label={`Remove ${d.name}…`}
      >
        <Trash2 className="h-4 w-4" aria-hidden="true" />
        Remove…
      </Button>
    </div>
  );
}

function RowError({ text }: { text: string }) {
  return (
    <p role="alert" className="mt-1 flex items-start gap-1.5 text-sm text-danger-text">
      <CircleX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}

export function DeviceList({ devices, rowError, ...actions }: DeviceListProps) {
  const when = useWhen();
  const ids = React.useId();
  const errOf = (d: VPNDeviceView) => (rowError && rowError.id === d.id ? rowError.text : '');

  const columns: ColumnDef<VPNDeviceView>[] = [
    { id: 'device', header: 'Device', cell: ({ row }) => <b className="break-words">{row.original.name}</b> },
    { id: 'provider', header: 'Provider', cell: ({ row }) => row.original.provider_label },
    { id: 'address', header: 'Address', cell: ({ row }) => <Mono>{row.original.address}</Mono> },
    {
      id: 'seen',
      header: 'Last seen',
      cell: ({ row }) => (
        <span className="inline-flex flex-wrap items-center gap-1.5">
          {when.seen(row.original.last_seen)} <State online={row.original.online} />
        </span>
      ),
    },
    { id: 'expires', header: 'Expires', cell: ({ row }) => when.expires(row.original.expires) },
    {
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => {
        const e = errOf(row.original);
        return (
          <>
            <Actions d={row.original} {...actions} />
            {e ? <RowError text={e} /> : null}
          </>
        );
      },
    },
  ];

  return (
    <section id="vpn-list" aria-labelledby={`${ids}-h`} className="rounded-lg border border-border bg-surface p-4">
      <h2 id={`${ids}-h`} className="mb-3 flex items-center gap-2 text-lg font-semibold">
        <Wifi className="h-5 w-5" aria-hidden="true" />
        Your devices
      </h2>
      {devices.length === 0 ? (
        <p className="text-sm text-text-muted">No VPN devices yet.</p>
      ) : (
        <DataTable
          columns={columns}
          data={devices}
          rowProps={(d) => ({ 'data-vpn-id': d.id, 'data-vpn-name': d.name })}
          renderCard={(d) => {
            const e = errOf(d);
            return (
              <div className="min-w-0 space-y-1 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <b className="break-words">{d.name}</b> <State online={d.online} />
                </p>
                <p className="min-w-0 break-words text-text-muted">
                  {d.provider_label} · <Mono>{d.address}</Mono>
                </p>
                <p className="text-text-muted">
                  last seen {when.seen(d.last_seen)} · expires {when.expires(d.expires)}
                </p>
                <div className="pt-1">
                  <Actions d={d} {...actions} />
                </div>
                {e ? <RowError text={e} /> : null}
              </div>
            );
          }}
        />
      )}
    </section>
  );
}
