'use client';

/**
 * <SourcesTable list last> (#sources-list, was index.html sourcesHtml):
 *
 *   - a DataTable: Source (the name in bold, a "default" badge), Git URL
 *     (the cleaned URL as a <Mono> text node, truncated with the full text
 *     in title; "credentials stay on the Hub" when credentials, and nothing
 *     else about them), Last sync (rowSync's badge word, its detail under it
 *     in warn text) and Remove… (data-src-remove="<name>", red outline, a
 *     write) on every row but the default one. Each row is data-name;
 *   - below md, each source a stacked card: the name and badge, the URL,
 *     the last sync and its error line, and Remove…;
 *   - no sources: <EmptyState id="no-sources">.
 *
 * Review Focus 1: the URL is only ever text, never a link. Remove… opens
 * removeSource (its own click handler: it survives every refetch).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Trash2 } from 'lucide-react';
import type { SourceView } from '@portcullis/api';
import { Badge, Button, DataTable, EmptyState, Mono } from '@portcullis/ui';
import { rowSync, type Last } from '../../../lib/hub-settings/sources/model';
import { removeSource } from './remove-source';

/**
 * Our badges are status words, not controls: no colour transition (axe
 * measured one mid-way as low contrast). Important, as Badge's own
 * transition-colors is merged by clsx, not tailwind-merge.
 */
const STILL = 'transition-none!';

function NameCell({ src }: { src: SourceView }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <b className="font-semibold [overflow-wrap:anywhere]">{src.name}</b>
      {src.default ? (
        <Badge variant="outline" className={STILL}>
          default
        </Badge>
      ) : null}
    </span>
  );
}

function UrlCell({ src, wrap }: { src: SourceView; wrap?: boolean }) {
  return (
    <div className="min-w-0 space-y-1">
      <Mono title={src.url} className={wrap ? 'block text-xs [overflow-wrap:anywhere]' : 'block max-w-[28rem] truncate text-xs'}>
        {src.url}
      </Mono>
      {src.credentials ? (
        <Badge variant="secondary" className={STILL}>
          credentials stay on the Hub
        </Badge>
      ) : null}
    </div>
  );
}

function SyncCell({ src, last }: { src: SourceView; last: Last }) {
  const s = rowSync(src.name, last);
  return (
    <div className="min-w-0 space-y-1">
      <Badge variant={s.variant} className={STILL}>
        {s.word}
      </Badge>
      {s.detail ? <div className="text-xs text-warn-text [overflow-wrap:anywhere]">{s.detail}</div> : null}
    </div>
  );
}

function RemoveButton({ src }: { src: SourceView }) {
  const qc = useQueryClient();
  if (src.default) return null;
  return (
    <Button
      type="button"
      write
      variant="outline"
      size="sm"
      className="text-danger-text"
      data-src-remove={src.name}
      onClick={() => void removeSource(src, qc)}
    >
      <Trash2 className="h-4 w-4" aria-hidden="true" />
      Remove…
    </Button>
  );
}

export function SourcesTable({ list, last }: { list: readonly SourceView[]; last: Last }) {
  const columns = React.useMemo<ColumnDef<SourceView>[]>(
    () => [
      { id: 'source', header: 'Source', cell: ({ row }) => <NameCell src={row.original} /> },
      { id: 'url', header: 'Git URL', cell: ({ row }) => <UrlCell src={row.original} /> },
      { id: 'sync', header: 'Last sync', cell: ({ row }) => <SyncCell src={row.original} last={last} /> },
      {
        id: 'actions',
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <RemoveButton src={row.original} />
          </div>
        ),
      },
    ],
    [last]
  );
  const data = React.useMemo(() => [...list], [list]);
  return (
    <div id="sources-list" className="min-w-0">
      {list.length === 0 ? (
        <EmptyState id="no-sources" title="No template sources configured." />
      ) : (
        <DataTable
          columns={columns}
          data={data}
          rowProps={(s) => ({ 'data-name': s.name })}
          renderCard={(s) => (
            <div className="space-y-2 rounded-lg border border-border bg-surface p-3">
              <NameCell src={s} />
              <UrlCell src={s} wrap />
              <SyncCell src={s} last={last} />
              <RemoveButton src={s} />
            </div>
          )}
        />
      )}
    </div>
  );
}
