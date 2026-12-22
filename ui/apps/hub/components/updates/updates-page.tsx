'use client';

/**
 * <UpdatesPage>: /updates/ (the old #updates tab, after updates-list.html):
 * the header (its status line, Update all minors…, and Check for updates /
 * Update all (majors too)… — in a ⋯ bottom sheet below md), the current or
 * last batch (batch.html; while one runs, the fleet shows the other apps),
 * the fleet, the Database upgrades, and the maintenance window at the bottom. The list
 * polls while a batch or an update runs (useUpdatesList).
 */
import * as React from 'react';
import { Clock, MoreHorizontal, RefreshCw, TriangleAlert } from 'lucide-react';
import type { UpdatesList } from '@portcullis/api';
import {
  Button,
  Mono,
  Sheet,
  SheetContent,
  SheetTitle,
  Skeleton,
  toast,
  useMediaQuery,
} from '@portcullis/ui';
import { batchCandidates, headerStatus } from '../../lib/updates/model';
import { useApplyBatch, useSyncSources, useUpdatesList } from '../../lib/updates/queries';
import { confirmMajorsToo, confirmMinors } from './batch-confirms';
import { DatabaseUpgrades } from './database-upgrades';
import { BatchPanel } from './batch-panel';
import { FleetTable } from './fleet-table';
import { MaintenanceWindowForm } from './maintenance-window-form';

/** The status line, its window's HH:MM–HH:MM (server time, verbatim) in monospace. */
function StatusLine({ text }: { text: string }) {
  const parts = text.split(/(\d\d:\d\d–\d\d:\d\d)/);
  return (
    <p data-upd-status="" className="text-sm text-text-muted">
      {parts.map((p, i) => (i % 2 ? <Mono key={i}>{p}</Mono> : p))}
    </p>
  );
}

function Header({ list }: { list: UpdatesList }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const sync = useSyncSources();
  const apply = useApplyBatch();

  const minors = batchCandidates(list, 'minor');
  const all = batchCandidates(list, 'major');
  const majors = all.filter((u) => u.kind === 'major');
  // While a batch runs, the page's batch actions are disabled (batch.html).
  const batchRunning = !!list.batch?.running;
  const showMajors = majors.length > 0 && !batchRunning;

  const check = async () => {
    try {
      await sync.mutateAsync();
      toast.success('Templates checked');
    } catch (err) {
      toast.error((err as Error).message || 'Failed');
    }
  };
  const updateMinors = () => void confirmMinors(minors, apply.mutateAsync);
  const updateMajorsToo = () => void confirmMajorsToo(all, majors, apply.mutateAsync);
  /** A sheet item: the sheet closes, then the action runs. */
  const fromSheet = (action: () => void) => () => {
    setSheetOpen(false);
    action();
  };

  const checkButton = (sheet: boolean) => (
    <Button
      write
      variant={sheet ? 'ghost' : 'outline'}
      size="sm"
      className={sheet ? 'w-full justify-start' : undefined}
      data-upd-check=""
      disabled={sync.isPending || batchRunning}
      onClick={sheet ? fromSheet(() => void check()) : () => void check()}
    >
      <RefreshCw className="h-4 w-4" aria-hidden="true" />
      Check for updates
    </Button>
  );
  const majorsButton = (sheet: boolean) =>
    showMajors && (
      <Button
        write
        variant={sheet ? 'ghost' : 'outline'}
        size="sm"
        className={sheet ? 'w-full justify-start' : undefined}
        data-upd-all-major=""
        data-majors={majors.map((u) => u.instance).join(',')}
        onClick={sheet ? fromSheet(updateMajorsToo) : updateMajorsToo}
      >
        {sheet && <TriangleAlert className="h-4 w-4" aria-hidden="true" />}
        Update all (majors too)…
      </Button>
    );
  const minorsButton = (
    <Button
      write
      size={wide ? 'sm' : 'default'}
      className={wide ? undefined : 'flex-1'}
      data-upd-all=""
      disabled={!minors.length || batchRunning}
      onClick={updateMinors}
    >
      Update all minors…
    </Button>
  );

  return (
    <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">Updates</h1>
        <StatusLine text={headerStatus(list, new Date(), !wide)} />
      </div>
      {wide ? (
        <div className="flex flex-wrap items-center gap-2">
          {checkButton(false)}
          {majorsButton(false)}
          {minorsButton}
        </div>
      ) : (
        <div className="flex items-center gap-2">
          {minorsButton}
          <Button
            variant="outline"
            aria-label="More update actions"
            aria-expanded={sheetOpen}
            onClick={() => setSheetOpen(true)}
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
            <SheetContent side="bottom" aria-describedby={undefined} className="space-y-1 pb-8 pt-10">
              <SheetTitle className="sr-only">Update actions</SheetTitle>
              {checkButton(true)}
              {majorsButton(true)}
              <hr className="my-1 border-border" />
              <Button asChild variant="ghost" size="sm" className="w-full justify-start">
                <a href="#upd-window" onClick={() => setSheetOpen(false)}>
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  Maintenance window
                </a>
              </Button>
            </SheetContent>
          </Sheet>
        </div>
      )}
    </header>
  );
}

/** While a batch runs, its apps (listed in its panel): the fleet shows the others. */
function batchApps(list: UpdatesList): ReadonlySet<string> | undefined {
  if (!list.batch?.running) return undefined;
  return new Set((list.batch.steps || []).map((s) => s.key.slice(s.key.indexOf(':') + 1)));
}

export function UpdatesPage() {
  const { data: list, error } = useUpdatesList();
  const wide = useMediaQuery('(min-width: 768px)');

  return (
    <section className="space-y-6 p-4 md:p-6">
      {list ? (
        <>
          <Header list={list} />
          {/* The current or last batch comes first (batch.html), until the next one
              starts; keyed by its op id, so a new batch starts with fresh rows. */}
          {list.batch?.steps?.length ? <BatchPanel key={list.batch.op_id ?? ''} list={list} /> : null}
          <p className="max-w-3xl text-sm text-text-muted">
            Every app keeps running the template version and images it was installed or last updated with. A template
            update is held until the app is updated: by hand, or in the maintenance window for the apps whose mode
            allows it.
          </p>
          <FleetTable list={list} others={batchApps(list)} />
          <DatabaseUpgrades list={list} />
        </>
      ) : error ? (
        <>
          <h1 className="text-xl font-semibold">Updates</h1>
          <div role="alert" className="text-sm text-danger-text">
            {error.message || 'Failed'}
          </div>
        </>
      ) : (
        <>
          <h1 className="text-xl font-semibold">Updates</h1>
          <Skeleton className="h-40 w-full" />
        </>
      )}
      <section id="upd-window" aria-labelledby="upd-window-title" className="space-y-2">
        <h2 id="upd-window-title" className="text-lg font-semibold">
          Maintenance window
        </h2>
        <p className="text-sm text-text-muted">
          {wide
            ? "Automatic updates run in this window of the server's time, one app at a time, each backed up first and rolled back on failure."
            : "Automatic updates run in this window of the server's time."}
        </p>
        <MaintenanceWindowForm />
      </section>
    </section>
  );
}
