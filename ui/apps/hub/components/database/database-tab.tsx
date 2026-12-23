'use client';

/**
 * <DatabaseTab inst> (data-dbup-section; the old Overview's Database card
 * of web/dbupgrade.js): each declared database service (data-dbup-row) —
 * Service, Engine, Data, Template and State in the old words, with the
 * Hub's reason on the page —, *Upgrade the database…* (data-dbup-open,
 * when one is upgradable) opening the inline panel in data-dbup-box below
 * the table, and the hold after a failed rollback. Below md each row is a
 * card: "db · PostgreSQL <state>" / "data 16 → template 17".
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import type { InstanceView } from '@portcullis/api';
import { Badge, Button, DataTable, EmptyState, Mono } from '@portcullis/ui';
import { dbRows, isHeld, type DBRow } from '../../lib/database/model';
import { HoldCard } from './hold-card';
import { UpgradePanel } from './upgrade-panel';

function State({ r }: { r: DBRow }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge variant={r.state}>{r.words}</Badge>
      {r.reason && <small className="text-xs text-text-muted">{r.reason}</small>}
    </div>
  );
}

const COLUMNS: ColumnDef<DBRow>[] = [
  { id: 'service', header: 'Service', cell: ({ row }) => <Mono>{row.original.service}</Mono> },
  { id: 'engine', header: 'Engine', cell: ({ row }) => row.original.engine },
  { id: 'data', header: 'Data', cell: ({ row }) => <Mono>{row.original.data}</Mono> },
  { id: 'template', header: 'Template', cell: ({ row }) => <Mono>{row.original.template}</Mono> },
  { id: 'state', header: 'State', cell: ({ row }) => <State r={row.original} /> },
];

function RowCard({ r }: { r: DBRow }) {
  return (
    <div className="space-y-1 rounded-lg border border-border bg-surface p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span>
          <Mono>{r.service}</Mono> · {r.engine}
        </span>
        <Badge variant={r.state}>{r.words}</Badge>
      </div>
      <div className="text-text-muted">
        data <Mono>{r.data}</Mono> → template <Mono>{r.template}</Mono>
      </div>
      {r.reason && <small className="block text-xs text-text-muted">{r.reason}</small>}
    </div>
  );
}

const rowProps = (r: DBRow) => ({ 'data-dbup-row': r.service });
const renderCard = (r: DBRow) => <RowCard r={r} />;

export function DatabaseTab({ inst }: { inst: InstanceView }) {
  const [open, setOpen] = React.useState(false);
  const rows = dbRows(inst);
  const headingId = React.useId();
  if (!rows.length) return <EmptyState title="This app declares no database." />;
  const upgradable = rows.some((r) => r.upgradable);
  return (
    <section data-dbup-section="" aria-labelledby={headingId} className="space-y-3">
      <h2 id={headingId} className="text-lg font-semibold">
        Database
      </h2>
      <DataTable columns={COLUMNS} data={rows} rowProps={rowProps} renderCard={renderCard} />
      {upgradable && !open && (
        <Button variant="default" size="sm" data-dbup-open="" onClick={() => setOpen(true)}>
          Upgrade the database…
        </Button>
      )}
      <div data-dbup-box="">{open && <UpgradePanel inst={inst} onClose={() => setOpen(false)} />}</div>
      {isHeld(inst) && <HoldCard inst={inst} />}
    </section>
  );
}
