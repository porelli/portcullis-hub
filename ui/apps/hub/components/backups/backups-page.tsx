'use client';

/**
 * <BackupsPage>: /backups/ (the old #backups tab, web/backups.js; the
 * Plan 4 mockup's backups.html): the header (Backups, its status line from
 * the archives and the core backup; its primary action Back up an
 * instance…, useBackupNow, also the empty archives' button), the intro,
 * what the sidebar's badge counts (<AttentionList>, data-attention-list),
 * then the core backup card
 * and the scheduled-backups card side by side from lg (stacked below), with
 * the instance archives under both. Each section reads its own query, so
 * one failing never blanks another.
 *
 * ?section=core (the old #backups/core) scrolls the core card into view
 * once, after its read settles. ?instance= filters the archives.
 */
import * as React from 'react';
import { Archive } from 'lucide-react';
import { Button, useQueryParam } from '@portcullis/ui';
import { headerStatus, totals } from '../../lib/backups/model';
import { useBackups, useCoreBackup } from '../../lib/backups/queries';
import { useNow } from '../../lib/time/hub-time';
import { backupsItems } from '../../lib/backups/badges';
import { useNavCountsOnPage } from '../../lib/nav/queries';
import { AttentionList } from '../shell/attention-list';
import { ArchivesSection } from './archives-section';
import { useBackupNow } from './backup-now-dialog';
import { CoreCard } from './core-card';
import { SchedulesCard } from './schedules-card';

/** The status line: once the archives are read; core words once its read settles. */
function Status() {
  const list = useBackups();
  const core = useCoreBackup();
  const now = useNow();
  if (!list.data) return null;
  const c = core.data ?? (core.error ? null : undefined);
  // R14: the full line on the phone too, as drawn.
  return (
    <p data-bk-status="" className="text-sm text-text-muted">
      {headerStatus(totals(list.data), c, now, false)}
    </p>
  );
}

/**
 * What the sidebar's Backups badge counts, one row each (the same read):
 * the core backup's row jumps to its card here, a skipped schedule's to
 * Settings → Servers.
 */
function BackupsAttention() {
  const items = backupsItems(useNavCountsOnPage().data);
  return (
    <AttentionList
      area="backups"
      items={items}
      hrefOf={(it) => (it.href.startsWith('/backups/') ? '#backups-core' : it.href || null)}
    />
  );
}

/** Scrolls #backups-core into view once, when ?section=core and the core read has settled. */
function useScrollToCore(on: boolean) {
  const core = useCoreBackup();
  const done = React.useRef(false);
  const settled = core.isSuccess || core.isError;
  React.useEffect(() => {
    if (!on || !settled || done.current) return;
    done.current = true;
    document.getElementById('backups-core')?.scrollIntoView?.({ block: 'start' });
  }, [on, settled]);
}

export function BackupsPage() {
  const section = useQueryParam('section');
  const instance = useQueryParam('instance');
  useScrollToCore(section === 'core');
  const now = useBackupNow();

  return (
    <section className="space-y-6 p-4 md:p-6">
      <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Backups</h1>
          <Status />
        </div>
        <Button write type="button" size="sm" className="self-start" onClick={now.open}>
          <Archive className="mr-2 h-4 w-4" aria-hidden="true" />
          Back up an instance…
        </Button>
      </header>
      <p className="max-w-3xl text-sm text-text-muted">
        Where the copies of this server&apos;s data are, as far as the Hub can see: the core backup, the scheduled
        instance backups and every instance archive.
      </p>
      <BackupsAttention />
      <div className="grid gap-4 lg:grid-cols-2">
        <CoreCard />
        <SchedulesCard />
      </div>
      <ArchivesSection instance={instance ?? ''} onBackUp={now.open} backedUp={now.result} />
    </section>
  );
}
