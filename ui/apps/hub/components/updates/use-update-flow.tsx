'use client';

/**
 * useUpdateFlow(): one app's Update, shared by the instance card and the
 * fleet rows (the old updateOne and the card's data-upd-go):
 *
 * 1. a fresh preview (GET /api/instances/{id}/update);
 * 2. refusals first: they go to refusal[id] (shown inline next to the
 *    button), and no dialog opens; it clears once a preview of that app
 *    is read again without refusals;
 * 3. the in-page confirm, with the changes listed;
 * 4. its approve POSTs {plan_hash} inside the click; a refused start (409)
 *    or any ApiError rejects, so the message stays in the open dialog (and
 *    the mutation reads the stale preview again);
 * 5. on the 202 the progress sheet opens on the new op;
 * 6. when that op ends ok, a toast names the backup.
 *
 * The op is watched through the record the sheet polls (no poller of its
 * own: these queries have no interval). If the sheet was closed, the
 * Updates list's own poll noticing the app no longer updates reads the
 * record once more.
 */
import * as React from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import type { UpdateChange, UpdatePreview } from '@portcullis/api';
import { Badge, Mono, confirm, toast } from '@portcullis/ui';
import { useOpProgress } from '../op/op-progress-context';
import { fetchOpRecord, fetchUpdatePreview, useStartUpdate, useUpdatesList } from '../../lib/updates/queries';
import { changeText, kindVariant } from '../../lib/updates/model';

export interface UpdateFlow {
  start(id: string): Promise<void>;
  /** The inline refusal (or error) of each app's last Update, by id. */
  refusal: Record<string, string | undefined>;
}

/** A change's badge: its kind's colour (patch, minor, major); others neutral. */
export function changeVariant(change: string): 'secondary' | 'info' | 'danger' {
  return change === 'patch' || change === 'minor' || change === 'major' ? kindVariant(change) : 'secondary';
}

function ConfirmBody({ id, p }: { id: string; p: UpdatePreview }) {
  const text =
    p.kind === 'major'
      ? `This is a major update of ${id}: it may change how the app behaves.`
      : `Update ${id} (${p.kind || 'update'})?`;
  const changes: UpdateChange[] = p.changes || [];
  return (
    <div className="space-y-3">
      <p>{text}</p>
      {changes.length > 0 && (
        <ul className="space-y-1">
          {changes.map((c) => (
            <li key={c.service} className="flex flex-wrap items-center gap-2">
              <Mono className="break-all">{changeText(c)}</Mono> <Badge variant={changeVariant(c.change)}>{c.change}</Badge>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs">{id} stops while it is backed up and updated, and is rolled back on failure.</p>
    </div>
  );
}

type Watch = { id: string; opId: string; since: number };

export function useUpdateFlow(): UpdateFlow {
  const queryClient = useQueryClient();
  const progress = useOpProgress();
  const startUpdate = useStartUpdate();
  const { data: list, dataUpdatedAt: listAt } = useUpdatesList({ poll: false });
  const [refusal, setRefusal] = React.useState<Record<string, string | undefined>>({});
  const [watches, setWatches] = React.useState<Watch[]>([]);

  // A refusal stays (its button disabled) until a preview of that app is
  // read again, by anyone (an invalidation, a refetch), without refusals.
  React.useEffect(
    () =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'success') return;
        const [root, id] = event.query.queryKey as [unknown, unknown];
        if (root !== 'update' || typeof id !== 'string') return;
        const data = event.query.state.data as UpdatePreview | undefined;
        if ((data?.refusals || []).length) return;
        setRefusal((r) => (r[id] === undefined ? r : { ...r, [id]: undefined }));
      }),
    [queryClient]
  );

  const records = useQueries({
    queries: watches.map((w) => ({
      queryKey: ['op-record', w.id, w.opId],
      queryFn: () => fetchOpRecord(w.id, w.opId),
      staleTime: Infinity,
    })),
  });

  // The ends of watched ops: ok → the toast; any end → the views read again.
  React.useEffect(() => {
    const ended = watches.filter((w, i) => {
      const r = records[i]?.data;
      return r && r.op_id === w.opId && !r.running;
    });
    if (!ended.length) return;
    for (const w of ended) {
      const r = records[watches.indexOf(w)]!.data!;
      if (r.ok) toast.success(`${w.id} updated (backup ${r.result?.archive ?? ''})`);
      queryClient.invalidateQueries({ queryKey: ['update', w.id] });
    }
    queryClient.invalidateQueries({ queryKey: ['updates'] });
    setWatches((ws) => ws.filter((w) => !ended.includes(w)));
  }, [records, watches, queryClient]);

  // The list (read after the start) says a watched app no longer runs this
  // op, while its record still says running: read the record again, once
  // per list read.
  const reread = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!list) return;
    watches.forEach((w, i) => {
      if (listAt <= w.since || !records[i]?.data?.running) return;
      const row = list.instances.find((u) => u.instance === w.id);
      if (row?.updating?.op_id === w.opId) return;
      const key = `${w.id}/${w.opId}@${listAt}`;
      if (reread.current.has(key)) return;
      reread.current.add(key);
      queryClient.refetchQueries({ queryKey: ['op-record', w.id, w.opId], exact: true });
    });
  }, [list, listAt, records, watches, queryClient]);

  const start = React.useCallback(
    async (id: string) => {
      setRefusal((r) => ({ ...r, [id]: undefined }));
      let p: UpdatePreview;
      try {
        p = await queryClient.fetchQuery({ queryKey: ['update', id], queryFn: () => fetchUpdatePreview(id), staleTime: 0 });
      } catch (err) {
        setRefusal((r) => ({ ...r, [id]: (err as Error).message || 'Failed' }));
        return;
      }
      if ((p.refusals || []).length) {
        setRefusal((r) => ({ ...r, [id]: p.refusals.join('; ') }));
        return;
      }
      let opId = '';
      const ok = await confirm({
        title: p.kind === 'major' ? `Major update of ${id}` : `Update ${id}?`,
        body: <ConfirmBody id={id} p={p} />,
        confirmLabel: `Update ${id}`,
        onApprove: async () => {
          const op = await startUpdate.mutateAsync({ id, plan_hash: p.plan_hash });
          opId = op.op_id;
        },
      });
      if (!ok || !opId) return;
      setWatches((ws) => [...ws, { id, opId, since: Date.now() }]);
      progress.open(id, opId);
    },
    [queryClient, startUpdate, progress]
  );

  return { start, refusal };
}
