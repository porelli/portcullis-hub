'use client';

/**
 * <AccessTable rows> (web/ssh.js accessTable(); Access mockup (a), Who can
 * reach): who reaches what now. Columns Person, Account (<Mono>), Host,
 * root, sudo, Via, Certificate until and Status: `ok` (success) or the
 * Hub's own words (warn). A "needs a stronger sign-in" row adds the drawn
 * footnote. Below md every row is a card ("anna as anna · ok", then "web-1
 * · sudo · via grant web-admins · until 22 Dec, 19:40"). No rows:
 * "Nobody.". Shared by Who can reach…, the grant preview and Access
 * preview.
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import type { AccessRow } from '@portcullis/api';
import { Badge, DataTable, Mono } from '@portcullis/ui';
import { useHubTime } from '../../lib/time/hub-time';

export const STRONGER = 'needs a stronger sign-in';

export const STRONGER_NOTE =
  "“needs a stronger sign-in”: the grant's group asks for a method this person hasn't set up. Their certificate requests are refused until then.";

function Status({ s }: { s: string }) {
  return (
    <Badge data-access-status="" variant={s === 'ok' ? 'success' : 'warn'} className="max-w-full break-words">
      {s}
    </Badge>
  );
}

const via = (r: AccessRow) => (r.via || []).join(', ');

export interface AccessTableProps {
  rows: AccessRow[];
}

export function AccessTable({ rows }: AccessTableProps) {
  const t = useHubTime();
  const until = React.useCallback((r: AccessRow) => (r.until ? t.short(r.until) : '—'), [t]);
  const columns = React.useMemo<ColumnDef<AccessRow>[]>(
    () => [
      { id: 'person', header: 'Person', cell: ({ row }) => row.original.person },
      { id: 'account', header: 'Account', cell: ({ row }) => <Mono>{row.original.account}</Mono> },
      { id: 'host', header: 'Host', cell: ({ row }) => row.original.host || '—' },
      { id: 'root', header: 'root', cell: ({ row }) => (row.original.root ? 'yes' : '') },
      { id: 'sudo', header: 'sudo', cell: ({ row }) => (row.original.sudo ? 'yes' : '') },
      { id: 'via', header: 'Via', cell: ({ row }) => via(row.original) },
      { id: 'until', header: 'Certificate until', cell: ({ row }) => until(row.original) },
      { id: 'status', header: 'Status', cell: ({ row }) => <Status s={row.original.status} /> },
    ],
    [until]
  );

  if (!rows.length) return <p className="text-sm text-text-muted">Nobody.</p>;

  const card = (r: AccessRow) => {
    const line = [r.host || '—', r.root ? 'root' : '', r.sudo ? 'sudo' : '', 'via ' + via(r), 'until ' + until(r)]
      .filter(Boolean)
      .join(' · ');
    return (
      <div className="min-w-0 space-y-1 rounded-lg border border-border bg-surface p-3 text-sm">
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
          <span className="font-medium">{r.person}</span> as <Mono className="break-all">{r.account}</Mono>
          <span aria-hidden="true"> · </span>
          <Status s={r.status} />
        </div>
        <p className="break-words text-text-muted">{line}</p>
      </div>
    );
  };

  return (
    <div className="min-w-0 space-y-2">
      <DataTable columns={columns} data={rows} rowProps={() => ({ 'data-access-row': '' })} renderCard={card} />
      {rows.some((r) => r.status === STRONGER) && <p className="text-sm text-text-muted">{STRONGER_NOTE}</p>}
    </div>
  );
}
