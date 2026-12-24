'use client';

/**
 * <ArchivesSection instance onBackUp> (data-bk-archives; the old
 * web/backups.js archivesHtml): "Instance archives", the drawn sentence,
 * the filters once there is an archive, then data-bk-list: the archives,
 * or "No instance backups yet" (data-bk-empty) with Back up an instance…
 * and Turn on scheduled backups, or "No archive matches the filters" with
 * the filters in words and Clear the filters. instance is ?instance=; the
 * filter follows it when the address changes.
 */
import * as React from 'react';
import Link from 'next/link';
import { Button, READ_ONLY_REASON, ReadOnlyReasonScope, Skeleton, useCanWrite } from '@portcullis/ui';
import { OverviewCard } from '../instance/overview/card';
import { filterSummary, filtered, type Filters } from '../../lib/backups/model';
import { useBackups } from '../../lib/backups/queries';
import { ArchiveFilters, writeInstanceParam } from './archive-filters';
import { ArchivesTable } from './archives-table';
import { SectionError } from './section-error';
import { useRefreshOnOpEnd } from './use-refresh-on-op-end';

const none = (instance = ''): Filters => ({ instance, reasons: new Set(), deleted: false });

export function ArchivesSection({ instance = '', onBackUp }: { instance?: string; onBackUp?: () => void }) {
  const query = useBackups();
  // Here, not in the table: it lives through the loading, empty and no-match states.
  useRefreshOnOpEnd();
  const canWrite = useCanWrite();
  const reasonId = React.useId();
  const [f, setF] = React.useState<Filters>(() => none(instance));

  // A new ?instance= (a link, back/forward) replaces the instance filter.
  const [seen, setSeen] = React.useState(instance);
  if (seen !== instance) {
    setSeen(instance);
    setF((cur) => ({ ...cur, instance }));
  }

  const list = query.data;
  let body: React.ReactNode;
  if (query.error) {
    body = <SectionError error={query.error} onRetry={() => void query.refetch()} />;
  } else if (!list) {
    body = <Skeleton data-bk-loading="" className="h-32 w-full" />;
  } else if (!list.length) {
    body = (
      <div data-bk-empty="" className="flex flex-col items-center gap-2 p-6 text-center">
        <h3 className="text-base font-semibold">No instance backups yet</h3>
        <p className="text-sm text-text-muted">Back up an app here, on its Backups tab, or turn on scheduled backups.</p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <Button write type="button" size="sm" onClick={onBackUp}>
            Back up an instance…
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/?section=servers">Turn on scheduled backups</Link>
          </Button>
        </div>
      </div>
    );
  } else {
    const rows = filtered(list, f);
    body = rows.length ? (
      <ArchivesTable rows={rows} />
    ) : (
      <div data-bk-nomatch="" className="flex flex-col items-center gap-2 p-6 text-center">
        <h3 className="text-base font-semibold">No archive matches the filters</h3>
        <p className="text-sm text-text-muted">{filterSummary(f)}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2"
          onClick={() => {
            writeInstanceParam('');
            setF(none());
          }}
        >
          Clear the filters
        </Button>
      </div>
    );
  }

  return (
    <OverviewCard title="Instance archives" data-bk-archives="">
      <div className="min-w-0 space-y-3">
        <p className="-mt-2 text-sm text-text-muted">
          Every archive under the Hub&apos;s backups directory, deleted instances&apos; included.
        </p>
        {list && list.length > 0 && <ArchiveFilters list={list} value={f} onChange={setF} />}
        {!canWrite && list && (
          <p id={reasonId} className="text-xs text-text-muted">
            {READ_ONLY_REASON}
          </p>
        )}
        <ReadOnlyReasonScope id={reasonId}>
          <div data-bk-list="" className="min-w-0">
            {body}
          </div>
        </ReadOnlyReasonScope>
      </div>
    </OverviewCard>
  );
}
