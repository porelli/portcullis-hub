'use client';

/**
 * <ArchivesSection instance onBackUp> (data-bk-archives; the old
 * web/backups.js archivesHtml): "Instance archives", the drawn sentence,
 * the filters once there is an archive, then data-bk-list: the archives,
 * or "No instance backups yet" (data-bk-empty) with Back up an instance…
 * and Turn on scheduled backups, or "No archive matches the filters" with
 * the filters in words and Clear the filters. instance is ?instance=; the
 * filter follows it when the address changes.
 *
 * backedUp (the page's useBackupNow result) puts its note above the card
 * (data-bk-tab-result) and rings the new archive's row (data-bk-new) for
 * RING_MS the first time it shows; nothing is ringed on a failure or Stop.
 */
import * as React from 'react';
import Link from 'next/link';
import { CheckCircle2, XCircle } from 'lucide-react';
import type { BackupEntry } from '@portcullis/api';
import { Button, Mono, READ_ONLY_REASON, ReadOnlyReasonScope, Skeleton, useCanWrite } from '@portcullis/ui';
import { OverviewCard } from '../instance/overview/card';
import { filterSummary, filtered, fmtSize, type Filters } from '../../lib/backups/model';
import type { BackupNowResult } from './backup-now-dialog';
import { useBackups } from '../../lib/backups/queries';
import { ArchiveFilters, writeInstanceParam } from './archive-filters';
import { ArchivesTable } from './archives-table';
import { SectionError } from './section-error';
import { useRefreshOnOpEnd } from './use-refresh-on-op-end';

const none = (instance = ''): Filters => ({ instance, reasons: new Set(), deleted: false });

/** How long the new archive's row stays ringed. */
export const RING_MS = 2500;

/**
 * The Back up an instance… outcome (data-bk-tab-result): "Backup <archive>
 * written (<size>)." — plus "It's hidden by the filters." and Clear the
 * filters when its row is filtered out — or why no backup was written.
 */
function ResultNote({
  result,
  entry,
  hidden,
  onClear,
}: {
  result: BackupNowResult;
  entry?: BackupEntry;
  hidden: boolean;
  onClear: () => void;
}) {
  if (result.kind === 'failed') {
    return (
      <div data-bk-tab-result="" role="alert" className="flex items-start gap-2 rounded border border-danger p-3 text-sm">
        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
        <p className="min-w-0 [overflow-wrap:anywhere]">{result.text}</p>
      </div>
    );
  }
  return (
    <div data-bk-tab-result="" role="status" className="flex items-start gap-2 rounded border border-success p-3 text-sm">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <p className="min-w-0">
          Backup <Mono className="break-all">{result.archive}</Mono> written{entry ? ' (' + fmtSize(entry.size) + ')' : ''}.
          {hidden && " It's hidden by the filters."}
        </p>
        {hidden && (
          <Button type="button" variant="outline" size="sm" onClick={onClear}>
            Clear the filters
          </Button>
        )}
      </div>
    </div>
  );
}

export function ArchivesSection({
  instance = '',
  onBackUp,
  backedUp = null,
}: {
  instance?: string;
  onBackUp?: () => void;
  /** useBackupNow's result: the note above the archives and the new row's ring. */
  backedUp?: BackupNowResult | null;
}) {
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

  const clear = () => {
    writeInstanceParam('');
    setF(none());
  };

  const list = query.data;
  const archive = backedUp?.kind === 'ok' ? backedUp.archive : '';
  const entry = archive && list ? list.find((b) => b.archive === archive) : undefined;
  const shownNew = !!entry && filtered([entry], f).length > 0;

  // The new row is ringed once, for RING_MS, the first time it shows
  // (after Clear the filters, when it was hidden).
  const [ring, setRing] = React.useState('');
  const [rung, setRung] = React.useState('');
  if (shownNew && rung !== archive) {
    setRung(archive);
    setRing(archive);
  }
  React.useEffect(() => {
    if (!ring) return;
    const t = window.setTimeout(() => setRing(''), RING_MS);
    return () => window.clearTimeout(t);
  }, [ring]);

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
      <ArchivesTable rows={rows} fresh={ring} />
    ) : (
      <div data-bk-nomatch="" className="flex flex-col items-center gap-2 p-6 text-center">
        <h3 className="text-base font-semibold">No archive matches the filters</h3>
        <p className="text-sm text-text-muted">{filterSummary(f)}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2"
          onClick={clear}
        >
          Clear the filters
        </Button>
      </div>
    );
  }

  return (
    <>
      {backedUp && <ResultNote result={backedUp} entry={entry} hidden={!!entry && !shownNew} onClear={clear} />}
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
    </>
  );
}
