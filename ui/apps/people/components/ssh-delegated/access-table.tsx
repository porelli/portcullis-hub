'use client';

/**
 * <AccessTable>: who can reach a host group (the old myssh.js
 * accessTable): Person (a link to the person), Account, Host ("—"), sudo
 * ("yes"), Via and Status (the word ok, or the row's own status word in
 * amber). Every value is a text node. Below md the rows stack.
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Badge, DataTable, Mono, personHref } from '@portcullis/ui';
import type { AccessRow } from '../../lib/ssh-delegated';

function Status({ s }: { s: string }) {
  return s === 'ok' ? <Badge variant="success">ok</Badge> : <span className="text-sm text-warn-text">{s}</span>;
}

function Person({ name }: { name: string }) {
  return (
    <a href={personHref(name)} className="underline underline-offset-2">
      {name}
    </a>
  );
}

export function AccessTable({ rows, title }: { rows: AccessRow[]; title: string }) {
  const ids = React.useId();
  const columns: ColumnDef<AccessRow>[] = [
    { id: 'person', header: 'Person', cell: ({ row }) => <Person name={row.original.person} /> },
    { id: 'account', header: 'Account', cell: ({ row }) => <Mono>{row.original.account}</Mono> },
    { id: 'host', header: 'Host', cell: ({ row }) => row.original.host || '—' },
    { id: 'sudo', header: 'sudo', cell: ({ row }) => (row.original.sudo ? 'yes' : '') },
    { id: 'via', header: 'Via', cell: ({ row }) => (row.original.via || []).join(', ') },
    { id: 'status', header: 'Status', cell: ({ row }) => <Status s={row.original.status} /> },
  ];
  return (
    <section aria-labelledby={`${ids}-h`} className="min-w-0 space-y-2">
      <h3 id={`${ids}-h`} className="text-base font-semibold">
        {title}
      </h3>
      {rows.length === 0 ? (
        <p className="text-sm text-text-muted">Nobody.</p>
      ) : (
        <DataTable
          columns={columns}
          data={rows}
          renderCard={(r) => (
            <div className="min-w-0 space-y-1 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <Person name={r.person} /> <Status s={r.status} />
              </p>
              <p className="min-w-0 break-words text-text-muted">
                as <Mono>{r.account}</Mono> on {r.host || '—'}
                {r.sudo ? ' · sudo' : ''}
              </p>
              <p className="min-w-0 break-words text-text-muted">via {(r.via || []).join(', ')}</p>
            </div>
          )}
        />
      )}
    </section>
  );
}
