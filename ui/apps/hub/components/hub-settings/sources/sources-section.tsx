'use client';

/**
 * <SourcesSection>: the Settings → Template sources card (Plan 7g; the old
 * index.html sources section, which sections/sources.tsx mounts in
 * [data-sources-root]). One <SettingsCard id="sources">, in the old order:
 *
 *   - the table (<SourcesTable>, #sources-list);
 *   - the sync block: Sync all sources (data-src-sync, a write) and its
 *     line, then <SyncStatus> (#source-sync-status). The click POSTs
 *     /api/sources/sync; while it runs (minutes, maybe) the button is busy
 *     ("Syncing…") and disabled, and the status reads "running…" (Review
 *     Focus 3). Success: the toast "All sources synced"; a refusal: inline
 *     (role="alert") under the button, never a toast. Both end with
 *     sourcesChanged;
 *   - the add form (<AddSource>).
 *
 * The list and the last sync load on their own: one failing shows its
 * words with Try again in place, the other still renders. The header's
 * status line is sourcesStatus (just the count while the sync read fails).
 * Nothing polls. While impersonating Add, Sync all and Remove… are off with
 * READ_ONLY_REASON and send nothing; the lists stay.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { api, unwrap, type SourceSyncStatus } from '@portcullis/api';
import { Button, Mono, Skeleton, toast, useCanWrite } from '@portcullis/ui';
import { SettingsCard } from '../settings-card';
import { useSectionStatus } from '../section-status';
import { sourcesStatus } from '../../../lib/hub-settings/sources/model';
import { sourcesChanged, useSourceSync, useSources } from '../../../lib/hub-settings/sources/queries';
import { refusalOf } from '../../../lib/hub-settings/refusal';
import { loadErrorWords } from '../../../lib/hub-settings/signin/model';
import { useHubTime } from '../../../lib/time/hub-time';
import { AddSource } from './add-source';
import { SourcesTable } from './sources-table';
import { SyncStatus } from './sync-status';

export const SYNCED = 'All sources synced';

function LoadError({ what, words, error, onRetry }: { what: 'list' | 'sync'; words: string; error: Error; onRetry: () => void }) {
  return (
    <div
      role="alert"
      data-src-load-error={what}
      className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
    >
      <span className="min-w-0 break-words">
        {words}: {loadErrorWords(error)}.
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** The status while Sync all's POST runs: the Hub's own record only comes with the answer (nothing polls). */
function runningNow(): SourceSyncStatus {
  const now = new Date();
  return {
    trigger: 'api',
    running: true,
    started_at: now.toISOString(),
    finished_at: '0001-01-01T00:00:00Z',
    started_unix: Math.floor(now.getTime() / 1000),
    ok: false,
    sources: [],
  };
}

export function SourcesSection() {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const { short } = useHubTime();
  const list = useSources();
  const sync = useSourceSync();
  const [syncing, setSyncing] = React.useState<SourceSyncStatus | null>(null);
  const [syncError, setSyncError] = React.useState<string | null>(null);
  const busy = React.useRef(false);

  let status: string | undefined;
  if (list.data && sync.isSuccess) status = sourcesStatus(list.data, sync.data, short);
  else if (list.data && sync.isError) status = sourcesStatus(list.data, null, short).split(' · ')[0];
  useSectionStatus(status);

  async function syncAll() {
    if (busy.current || !canWrite) return;
    busy.current = true;
    setSyncError(null);
    setSyncing(runningNow());
    try {
      await unwrap(await api.POST('/api/sources/sync', { body: {} }));
      toast.success(SYNCED);
    } catch (err) {
      setSyncError(refusalOf(err).text);
    } finally {
      busy.current = false;
      setSyncing(null);
      await sourcesChanged(qc);
    }
  }

  let table: React.ReactNode;
  if (list.data) table = <SourcesTable list={list.data} last={sync.data} />;
  else if (list.error)
    table = (
      <LoadError what="list" words="The template sources couldn’t be loaded" error={list.error} onRetry={() => void list.refetch()} />
    );
  else table = <Skeleton data-src-loading="" className="h-24 w-full" />;

  let last: React.ReactNode;
  if (syncing) last = <SyncStatus last={syncing} />;
  else if (sync.isSuccess) last = <SyncStatus last={sync.data} />;
  else if (sync.error)
    last = <LoadError what="sync" words="The last sync couldn’t be loaded" error={sync.error} onRetry={() => void sync.refetch()} />;
  else last = <Skeleton className="h-5 w-2/3" />;

  return (
    <SettingsCard id="sources" title="Template sources" sub="The git repositories the Marketplace’s templates come from.">
      <div className="space-y-5">
        {table}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              write
              variant="outline"
              data-src-sync=""
              disabled={!!syncing}
              aria-busy={syncing ? true : undefined}
              onClick={() => void syncAll()}
            >
              <RefreshCw className={syncing ? 'h-4 w-4 motion-safe:animate-spin' : 'h-4 w-4'} aria-hidden="true" />
              {syncing ? 'Syncing…' : 'Sync all sources'}
            </Button>
            <span className="text-sm text-text-muted">
              Pulls every repository. The Hub also syncs at every start and on <Mono>./portcullis upgrade</Mono>.
            </span>
          </div>
          {syncError ? (
            <p role="alert" data-src-sync-error="" className="text-sm text-danger-text [overflow-wrap:anywhere]">
              {syncError}
            </p>
          ) : null}
          {last}
        </div>
        <AddSource />
      </div>
    </SettingsCard>
  );
}
