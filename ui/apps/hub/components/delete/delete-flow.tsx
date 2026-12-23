'use client';

/**
 * The delete (contract §11.4; the old renderInstDelete / deleteInstance):
 * a typed-id dialog with the opt-in "Delete without a backup" row, then
 * the op in the progress sheet; when the op ends ok the instance's page
 * shows the result (<DeletedResult>). A failed op (say its backup step)
 * leaves the instance, now "delete not finished", and the next Delete…
 * says how a retry continues.
 *
 * The body is {confirm} and, only when the admin ticked the row,
 * {confirm, backup: false} (the server decodes strictly). The "AI never
 * skips the backup" rule is the server's: this row is admin-only and
 * audited there.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, api, unwrap, type AsyncOp, type InstanceView } from '@portcullis/api';
import { Mono, toast, typedConfirm } from '@portcullis/ui';
import { instName, type CatalogMap } from '../../lib/apps/model';
import { OP_WATCH_GIVE_UP_ERRORS, useOpRecord } from '../../lib/updates/queries';
import { useOpProgress } from '../op/op-progress-context';
import { useClearLeaveGuardsOf, useGuardedNavigate } from '../instance/leave-guard';
import { useDeletedResults } from './deleted-result';

const NOTE = 'rounded-md border border-warn/60 p-2 text-sm text-warn-text';

function Groups({ inst }: { inst: InstanceView }) {
  const groups = [inst.access_group, inst.admin_group].filter(Boolean);
  const named = groups.map((g) => (
    <React.Fragment key={g}>
      {' '}
      <Mono>{g}</Mono>
    </React.Fragment>
  ));
  if (inst.groups_mode === 'existing') return <li>not its groups{named}: existing groups are never deleted</li>;
  if (!groups.length) return null;
  return <li>its groups{named} (kept, with a warning, if anything else uses them)</li>;
}

function DeleteBody({ id, inst, retry }: { id: string; inst?: InstanceView; retry: boolean }) {
  return (
    <div className="space-y-3">
      {retry && (
        <p className={NOTE} data-inst-del-retry="">
          A previous delete stopped part-way: deleting again continues where it stopped (its first backup, if it took
          one, is kept).
        </p>
      )}
      <p className="break-words">
        Deleting <Mono>{id}</Mono> is permanent. The Hub first takes a backup (kept under Backups, restorable into a new
        instance), unless you choose below to delete without one, then removes:
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>its containers and volumes (all its data)</li>
        <li>its Keycloak clients and access role</li>
        <li>its generated secrets, settings, policies and share links</li>
        {inst && <Groups inst={inst} />}
      </ul>
      {inst?.default && <p className="text-text-muted">Its app stays in the Marketplace; installing it again starts a fresh instance.</p>}
    </div>
  );
}

async function readInstances(): Promise<InstanceView[]> {
  return unwrap<InstanceView[]>(await api.GET('/api/instances', {}));
}

interface Watch {
  id: string;
  opId: string;
  name: string;
}

/**
 * Follows one delete op (the sheet's own record query, so no extra
 * polling while the sheet is open) until it ends, then records the
 * result and opens the instance's page, or (failed) reads the list again.
 */

/** The admin is on instance id's page now (read at the moment, not at render). */
function onPageOf(id: string): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.replace(/\/+$/, '');
  return path === '/apps/instance' && new URLSearchParams(window.location.search).get('id') === id;
}

function DeleteWatcher({ watch, onEnd }: { watch: Watch; onEnd: () => void }) {
  const { data, error, errorUpdateCount } = useOpRecord(watch.id, watch.opId, 'sheet');
  const qc = useQueryClient();
  const results = useDeletedResults();
  const progress = useOpProgress();
  const clearGuardsOf = useClearLeaveGuardsOf();
  const navigate = useGuardedNavigate();
  const ended = React.useRef(false);

  React.useEffect(() => {
    if (ended.current) return;
    // The record can't be followed: rotated away (404), another op's
    // record answered for it, or reads failing for good. The sheet says
    // why; the list is read again.
    const gone =
      (error instanceof ApiError && error.status === 404) ||
      errorUpdateCount >= OP_WATCH_GIVE_UP_ERRORS ||
      (!!data && !!data.op_id && data.op_id !== watch.opId);
    if (!gone && (!data || data.running)) return;
    ended.current = true;
    if (!gone && data && data.ok) {
      const r = data.result || {};
      results.set(watch.id, {
        name: watch.name,
        backup: r.backup || undefined,
        warnings: data.warnings || [],
        noBackup: r.no_backup === 'true',
      });
      // The page shows the result at once, without waiting for the next poll.
      qc.setQueryData<InstanceView[]>(['instances'], (l) => l?.filter((i) => i.id !== watch.id));
      toast.success(watch.id + ' deleted');
      // The instance is gone: its own unsaved drafts can't be saved anywhere
      // (another instance's still can: never cleared here).
      clearGuardsOf(watch.id);
      // Only an admin still with this delete (its page or its sheet) is
      // taken to the result; anyone else stays put (the toast says it, the
      // result is kept for its page).
      if (onPageOf(watch.id) || progress.isOpen(watch.id)) {
        void navigate('/apps/instance/?id=' + encodeURIComponent(watch.id));
      }
    }
    void qc.invalidateQueries({ queryKey: ['instances'] });
    void qc.invalidateQueries({ queryKey: ['instance-ops'] });
    onEnd();
  }, [data, error, errorUpdateCount, watch, qc, results, progress, clearGuardsOf, navigate, onEnd]);

  return null;
}

export interface DeleteFlow {
  open(id: string): void;
  /** The running deletes' watchers: render it under the provider. */
  watchers: React.ReactNode;
}

export function useDeleteFlow(): DeleteFlow {
  const qc = useQueryClient();
  const progress = useOpProgress();
  const results = useDeletedResults();
  const [watches, setWatches] = React.useState<Watch[]>([]);

  const open = React.useCallback(
    (id: string) => {
      void (async () => {
        let list: InstanceView[] | undefined;
        try {
          list = await qc.ensureQueryData({ queryKey: ['instances'], queryFn: readInstances });
        } catch {
          list = undefined; // unreadable: the dialog still works on the id alone
        }
        const inst = list?.find((i) => i.id === id);
        const catalog = qc.getQueryData<CatalogMap>(['templates']);
        const name = inst ? instName(inst, catalog) : id;
        const retry = inst?.state === 'deleting';
        let opId = '';
        const ok = await typedConfirm({
          title: `Delete ${name}?`,
          body: <DeleteBody id={id} inst={inst} retry={retry} />,
          expected: id,
          confirmLabel: `Back up and delete ${id}`,
          danger: true,
          // Cancelled while the DELETE is in flight, the delete would run untracked.
          holdWhileBusy: true,
          hooks: { approve: 'inst-delete=1', input: 'inst-del-confirm' },
          option: {
            label: retry ? 'Continue without a backup' : 'Delete without a backup',
            description: retry
              ? 'Tick it only to finish a delete an administrator started without a backup: the Hub refuses that retry otherwise. A delete that took a backup continues with it.'
              : 'Off by default. Only administrators can choose it, and it is audited. An AI assistant can never skip the backup.',
            hook: 'inst-del-nobackup',
            noteHook: 'inst-del-nobackup-warn',
            whenOn: {
              note: (
                <>
                  No backup will be taken: the data of <Mono>{id}</Mono> is gone for good and can&apos;t be restored.
                </>
              ),
              confirmLabel: `Delete ${id} without a backup`,
            },
          },
          onApprove: async ({ option }) => {
            const op = await unwrap<AsyncOp>(
              await api.DELETE('/api/instances/{id}', {
                params: { path: { id } },
                body: option ? { confirm: id, backup: false } : { confirm: id },
              })
            );
            opId = op.op_id;
          },
        });
        if (!ok) return;
        results.clear(id);
        void qc.invalidateQueries({ queryKey: ['instances'] });
        void qc.invalidateQueries({ queryKey: ['instance-ops'] });
        progress.open(id, opId || undefined);
        if (opId) setWatches((w) => [...w.filter((x) => x.id !== id), { id, opId, name }]);
      })();
    },
    [qc, progress, results]
  );

  const end = React.useCallback((id: string) => setWatches((w) => w.filter((x) => x.id !== id)), []);
  const watchers = watches.map((w) => (
    <DeleteWatcher key={w.id + '/' + w.opId} watch={w} onEnd={() => end(w.id)} />
  ));
  return { open, watchers };
}
