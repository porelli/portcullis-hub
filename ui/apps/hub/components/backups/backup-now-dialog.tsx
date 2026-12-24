'use client';

/**
 * useBackupNow(): the Backups page's "Back up an instance…" (the old
 * web/backups.js backupNowHtml / backupNow, the Plan 4 mockup's dialog).
 * open() asks with confirm() (data-bk-now-row): the instance picker
 * (data-bk-now-pick, every instance by id), the hint, and how big its last
 * archive was ("expect a minute or two"); the approve button
 * (data-bk-tab-now) says "Back up <id>" and follows the pick. Cancel has
 * the focus. Approve POSTs /api/instances/{id}/backups: a refusal stays in
 * the dialog, a 202 opens the op sheet on its op_id. Below md the dialog
 * is a bottom sheet.
 *
 * result is what the op left once it ended, for ArchivesSection's note
 * (data-bk-tab-result): ok with the new archive, or why no backup was
 * written (the error, or a Stop's words). The archives are read again by
 * the section's useRefreshOnOpEnd (the op record ending), not here.
 */
import * as React from 'react';
import type { InstanceView, OpRecord } from '@portcullis/api';
import { confirm } from '@portcullis/ui';
import { useOpProgress } from '../op/op-progress-context';
import { opPhase, opWords } from '../op/op-words';
import { useOpEnd } from '../backups-tab/use-op-end';
import { instName } from '../../lib/apps/model';
import { useInstances } from '../../lib/apps/queries';
import { expectWords, fmtSize, lastSize } from '../../lib/backups/model';
import { startBackup, useBackups } from '../../lib/backups/queries';

export type BackupNowResult = { kind: 'ok'; archive: string } | { kind: 'failed'; text: string };

/** The dialog's pick, shared by its body and its approve label (both render in the ConfirmProvider). */
interface PickStore {
  get(): string;
  set(id: string): void;
  subscribe(fn: () => void): () => void;
}

function pickStore(initial: string): PickStore {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set: (id) => {
      value = id;
      subs.forEach((fn) => fn());
    },
    subscribe: (fn) => {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

function usePick(store: PickStore): string {
  return React.useSyncExternalStore(store.subscribe, store.get, store.get);
}

const byId = (list: InstanceView[] | undefined) => [...(list || [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** The bottom sheet below md (DialogContent's centring overridden, as the setup dialog's). */
const SHEET =
  'max-md:top-auto! max-md:bottom-0 max-md:left-0! max-md:max-w-none! max-md:translate-x-0! max-md:translate-y-0! max-md:rounded-b-none';

const HINT = 'Only live instances are listed. Deleted instances have no data left to back up.';
const STOPS = 'A running instance is stopped while its volumes are copied (databases at rest), then started again.';

function NowBody({ store }: { store: PickStore }) {
  const id = usePick(store);
  const instances = byId(useInstances().data);
  const list = useBackups().data;
  const pickId = React.useId();
  const hintId = React.useId();
  const inst = instances.find((i) => i.id === id);
  const name = inst ? instName(inst) : id;
  let size = '';
  if (list) {
    const last = lastSize(list, id);
    size = last === undefined ? ' ' + name + ' has no archive yet.' : ` ${name} was about ${fmtSize(last)} last time: ${expectWords(last)}.`;
  }
  return (
    <div className="space-y-3 text-left text-text">
      <div className="flex flex-col gap-1">
        <label htmlFor={pickId} className="text-sm font-medium">
          Instance
        </label>
        <select
          id={pickId}
          data-bk-now-pick=""
          aria-describedby={hintId}
          value={id}
          onChange={(e) => store.set(e.target.value)}
          className="min-w-0 max-w-full rounded border border-border bg-surface px-2 text-sm"
          style={{ minHeight: 'var(--pc-touch)' }}
        >
          {instances.map((i) => (
            <option key={i.id} value={i.id}>
              {i.id + ' · ' + instName(i)}
            </option>
          ))}
        </select>
        <span id={hintId} className="text-xs text-text-muted">
          {HINT}
        </span>
      </div>
      <p data-bk-now-expect="" className="rounded border border-border bg-surface-2 p-3 text-sm">
        {STOPS}
        {size}
      </p>
    </div>
  );
}

function ApproveLabel({ store }: { store: PickStore }) {
  return <>Back up {usePick(store)}</>;
}

/** Why no backup was written: the error, or what a Stop left. */
function failedText(r: OpRecord): string {
  const why = opPhase(r) === 'stopped' ? opWords('backup').stopped : r.error || 'the backup failed';
  return 'No backup was written: ' + why;
}

export function useBackupNow(): { open(): void; result: BackupNowResult | null } {
  const instances = useInstances();
  const progress = useOpProgress();
  const [run, setRun] = React.useState<{ instance: string; opId: string } | null>(null);
  const [result, setResult] = React.useState<BackupNowResult | null>(null);

  useOpEnd(run?.instance ?? '', run?.opId, (r) => {
    setRun(null);
    const archive = typeof r.result?.archive === 'string' ? r.result.archive : '';
    setResult(r.ok && archive ? { kind: 'ok', archive } : { kind: 'failed', text: failedText(r) });
  });

  const list = instances.data;
  const open = React.useCallback(() => {
    const ids = byId(list).map((i) => i.id);
    const store = pickStore(ids[0] ?? '');
    let started: { instance: string; opId: string } | null = null;
    void confirm({
      title: 'Back up an instance',
      body: ids.length ? (
        <NowBody store={store} />
      ) : (
        <p>{list ? 'No instance to back up.' : 'The instances are still being read: try again in a moment.'}</p>
      ),
      confirmLabel: ids.length ? <ApproveLabel store={store} /> : null,
      cancelLabel: ids.length ? 'Cancel' : 'Close',
      className: SHEET,
      hooks: { dialog: 'bk-now-row', approve: 'bk-tab-now' },
      onApprove: async () => {
        const id = store.get();
        const op = await startBackup(id);
        started = { instance: id, opId: op.op_id };
      },
    }).then((ok) => {
      if (!ok || !started) return;
      setResult(null);
      setRun(started);
      progress.open(started.instance, started.opId);
    });
  }, [list, progress]);

  return { open, result };
}
