'use client';

/**
 * <DriftAlert>: enabled apps vs. running containers (GET /api/drift, the
 * old renderDrift). Each item has its actions; one that changes what runs
 * asks first (the old DRIFT_ACTIONS' confirm words). While one runs, the
 * pressed button says what it does and the item's others wait. A refusal
 * (also an item resolved elsewhere: 404 or 409) shows under the item, the
 * buttons come back and a re-check runs.
 */
import * as React from 'react';
import type { DriftItem } from '@portcullis/api';
import { Button, Mono, confirm, toast } from '@portcullis/ui';
import { useDrift, useRecheckDrift, useResolveDrift, type DriftAction } from '../../lib/apps/queries';
import { instanceHref } from '../../lib/updates/format';

type Meta = { label: string; variant: 'default' | 'danger' | 'outline'; confirm: string | null };

/** The old DRIFT_ACTIONS. */
export const DRIFT_ACTIONS: Record<DriftAction, Meta> = {
  start: { label: 'Start', variant: 'default', confirm: null },
  apply: { label: 'Apply settings', variant: 'default', confirm: 'Regenerate the override of %s and recreate its containers?' },
  restart: { label: 'Restart', variant: 'default', confirm: 'Restart %s (every container stops, the selected ones start again)?' },
  disable: { label: 'Disable', variant: 'danger', confirm: 'Disable %s and remove its containers?' },
  stop: { label: 'Stop & remove', variant: 'danger', confirm: 'Stop and remove the containers of %s?' },
  adopt: { label: 'Enable', variant: 'outline', confirm: 'Mark %s as enabled (runs compose up)?' },
};

/** The pressed button's words while its action runs (the old resolveDrift). */
function busyWords(a: DriftAction): string {
  if (a === 'apply') return 'Applying…';
  if (a === 'disable' || a === 'stop') return 'Disabling…';
  return DRIFT_ACTIONS[a].label + '…';
}

function ConfirmBody({ text, id, disable }: { text: string; id: string; disable: boolean }) {
  const [before, after] = text.split('%s');
  return (
    <>
      <p>
        {before}
        <Mono>{id}</Mono>
        {after}
      </p>
      {disable && (
        <p className="mt-2 text-sm text-text-muted">Its data, settings and backups are kept; Enable starts it again.</p>
      )}
    </>
  );
}

function isAction(a: string): a is DriftAction {
  return Object.prototype.hasOwnProperty.call(DRIFT_ACTIONS, a);
}

function Item({ d, onRefused }: { d: DriftItem; onRefused: () => void }) {
  const resolve = useResolveDrift();
  const [busy, setBusy] = React.useState<DriftAction | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const actions = (d.actions || []).filter(isAction);

  const run = async (a: DriftAction) => {
    if (busy) return;
    const meta = DRIFT_ACTIONS[a];
    if (meta.confirm) {
      const ok = await confirm({
        title: `${meta.label} ${d.id}?`,
        body: <ConfirmBody text={meta.confirm} id={d.id} disable={a === 'disable'} />,
        confirmLabel: meta.label,
        danger: meta.variant === 'danger',
      });
      if (!ok) return;
    }
    setBusy(a);
    setError(null);
    try {
      await resolve.mutateAsync({ id: d.id, action: a });
      toast.success(`${d.id}: ${meta.label.toLowerCase()} done`);
    } catch (err) {
      setError((err as Error).message || 'Error');
      onRefused();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div data-drift-item={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <a className="text-accent underline-offset-2 hover:underline" href={instanceHref(d.id)}>
        <Mono>{d.id}</Mono>
      </a>{' '}
      <span className="flex-1">
        {d.message} · {d.running}/{d.total} running
      </span>
      {actions.map((a) => {
        const meta = DRIFT_ACTIONS[a];
        return (
          <Button
            key={a}
            write
            size="sm"
            variant={meta.variant}
            data-drift-id={d.id}
            data-drift-action={a}
            disabled={busy !== null}
            onClick={() => void run(a)}
          >
            {busy === a ? busyWords(a) : meta.label + (meta.confirm ? '…' : '')}
          </Button>
        );
      })}
      <p data-drift-error="" role="alert" hidden={!error} className="basis-full text-danger-text">
        {error}
      </p>
    </div>
  );
}

export function DriftAlert() {
  const { data: report } = useDrift();
  const recheck = useRecheckDrift();
  const items = (report && report.items) || [];
  if (!report || (!items.length && !report.error)) return null;

  return (
    <div id="drift" className="space-y-3 rounded border border-warn/40 bg-warn/10 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 font-medium">State drift</p>
        <Button
          write
          size="sm"
          variant="outline"
          data-drift-recheck=""
          disabled={recheck.isPending}
          onClick={() => recheck.mutate()}
        >
          Re-check
        </Button>
      </div>
      {recheck.error && (
        <p role="alert" className="text-danger-text">
          {recheck.error.message || 'Failed'}
        </p>
      )}
      {report.error && <p className="text-danger-text">Docker unreachable: {report.error}</p>}
      {items.map((d) => (
        <Item key={d.id} d={d} onRefused={() => recheck.mutate()} />
      ))}
    </div>
  );
}
