'use client';

import * as React from 'react';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type Table as TanStackTable,
  type VisibilityState,
} from '@tanstack/react-table';
import { useMediaQuery } from './lib/use-media-query';
import { cn } from './lib/utils';

interface DataTableProps<TData, TValue> {
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  className?: string;
  /** Attributes for each row: its <tr>, or its stacked card (data-* hooks). */
  rowProps?: (row: TData) => React.HTMLAttributes<HTMLElement> & Record<`data-${string}`, string | undefined>;
  /** The stacked view's card of a row (below md), instead of label/value pairs. */
  renderCard?: (row: TData) => React.ReactNode;
  /** Column id → shown (false hides it; a missing id is shown). The caller owns the state (its column menu). */
  columnVisibility?: VisibilityState;
}

type RowExtras<TData> = Pick<DataTableProps<TData, unknown>, 'rowProps' | 'renderCard'>;

export function DataTable<TData, TValue>({
  columns,
  data,
  className,
  rowProps,
  renderCard,
  columnVisibility,
}: DataTableProps<TData, TValue>) {
  const isDesktop = useMediaQuery('(min-width: 768px)');

  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    ...(columnVisibility ? { state: { columnVisibility } } : {}),
  });

  if (!isDesktop) {
    return <StackedView table={table} rowProps={rowProps} renderCard={renderCard} />;
  }

  return <TableView table={table} className={className} rowProps={rowProps} />;
}

function TableView<TData>({
  table,
  className,
  rowProps,
}: { table: TanStackTable<TData>; className?: string } & RowExtras<TData>) {
  return (
    <div className={cn('relative w-full overflow-auto', className)}>
      <table className="w-full caption-bottom text-sm">
        <thead className="border-b border-border">
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <th
                  key={header.id}
                  className="h-10 px-2 text-left align-middle font-medium text-text-muted"
                >
                  {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows?.length ? (
            table.getRowModel().rows.map((row) => (
              <tr
                {...rowProps?.(row.original)}
                key={row.id}
                className="border-b border-border transition-colors hover:bg-surface-2"
                data-state={row.getIsSelected() && 'selected'}
              >
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="p-2 align-middle">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={table.getVisibleLeafColumns().length} className="h-24 text-center">
                No results.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function StackedView<TData>({ table, rowProps, renderCard }: { table: TanStackTable<TData> } & RowExtras<TData>) {
  const rows = table.getRowModel().rows;

  if (!rows?.length) {
    return <div className="p-8 text-center text-text-muted">No results.</div>;
  }

  // Header context per leaf column, looked up by column id (not by position, which
  // breaks with grouped headers). Placeholders are skipped: they belong to group rows.
  const headerById = new Map(
    table
      .getFlatHeaders()
      .filter((h) => !h.isPlaceholder)
      .map((h) => [h.column.id, h] as const)
  );

  if (renderCard) {
    return (
      <div className="space-y-4">
        {rows.map((row) => (
          <div {...rowProps?.(row.original)} key={row.id}>
            {renderCard(row.original)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {rows.map((row) => (
        <dl {...rowProps?.(row.original)} key={row.id} className="rounded-lg border border-border bg-surface p-4 space-y-3">
          {row.getVisibleCells().map((cell) => {
            const column = cell.column;
            const header = column.columnDef.header;
            const meta = column.columnDef.meta as { label?: string } | undefined;

            // Label: meta.label > string header > rendered function header > column id.
            // A function header is rendered with flexRender, never stringified.
            let label: React.ReactNode = column.id;
            if (meta?.label) {
              label = meta.label;
            } else if (typeof header === 'string') {
              label = header;
            } else if (typeof header === 'function') {
              const headerContext = headerById.get(column.id)?.getContext();
              if (headerContext) {
                // Call the template directly: flexRender always wraps a function in an
                // element, so an empty render could not be told apart from a real one.
                // Header templates must therefore not use hooks (TanStack's own
                // header templates are plain functions of the context).
                const rendered: React.ReactNode = header(headerContext);
                const empty = rendered === null || rendered === undefined || rendered === false || rendered === true || rendered === '';
                label = empty ? column.id : rendered;
              }
            }

            return (
              <div key={cell.id} className="flex flex-col gap-1">
                <dt className="text-sm font-medium text-text-muted">{label}</dt>
                <dd className="text-sm text-text">{flexRender(cell.column.columnDef.cell, cell.getContext())}</dd>
              </div>
            );
          })}
        </dl>
      ))}
    </div>
  );
}
