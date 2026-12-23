'use client';

/**
 * <DriftAlert>: enabled apps vs. running containers (GET /api/drift, the
 * old renderDrift). Each item has its actions; one that changes what runs
 * asks first (the old DRIFT_ACTIONS' confirm words). While one runs, the
 * pressed button says what it does and the item's others wait. A refusal
 * (also an item resolved elsewhere: 404 or 409) shows under the item, the
 * buttons come back and a re-check runs. The alert keeps the refusal: when
 * the re-check drops the item, it stays as an "<id>: <message>" line (and
 * keeps the box) until dismissed or the next action.
 */
import * as React from 'react';
import Link from 'next/link';
import { RefreshCw, X } from 'lucide-react';
import type { DriftItem } from '@portcullis/api';
import { Button, Mono, confirm, toast } from '@portcullis/ui';
import { hasOpError, showOpError } from '../op/op-error-dialog';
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

function Item({
  d,
  error,
  setError,
  onRefused,
}: {
  d: DriftItem;
  error: string | undefined;
  setError: (id: string, message: string | null) => void;
  onRefused: () => void;
}) {
  const resolve = useResolveDrift();
  const [busy, setBusy] = React.useState<DriftAction | null>(null);
  const actions = (d.actions || []).filter(isAction);

  const run = async (a: DriftAction, from: HTMLElement | null) => {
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
    setError(d.id, null);
    try {
      await resolve.mutateAsync({ id: d.id, action: a });
      toast.success(`${d.id}: ${meta.label.toLowerCase()} done`);
    } catch (err) {
      // An OpError (it names its op): the op error dialog, not the inline line.
      if (hasOpError(err)) showOpError(err, d.id, from);
      else setError(d.id, (err as Error).message || 'Error');
      onRefused();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div data-drift-item={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Link className="text-accent underline-offset-2 hover:underline" href={instanceHref(d.id)}>
        <Mono>{d.id}</Mono>
      </Link>{' '}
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
            onClick={(e) => void run(a, e.currentTarget)}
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

/** A refusal whose item the report no longer lists. */
function GoneError({ id, message, onDismiss }: { id: string; message: string; onDismiss: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p data-drift-error={id} role="alert" className="flex-1 text-danger-text">
        <Mono>{id}</Mono>: {message}
      </p>
      <Button
        variant="ghost"
        size="sm"
        style={{ minWidth: 'var(--pc-touch)' }}
        aria-label={'Dismiss the message about ' + id}
        onClick={onDismiss}
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

export function DriftAlert() {
  const { data: report } = useDrift();
  const recheck = useRecheckDrift();
  // The last refusal per item, kept here so a re-check that drops the item keeps it.
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const items = (report && report.items) || [];
  const live = new Set(items.map((d) => d.id));
  const gone = Object.keys(errors).filter((id) => !live.has(id));
  if (!report || (!items.length && !report.error && !gone.length)) return null;

  const keep = (pred: (id: string) => boolean) =>
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => pred(k))));
  /** An item's refusal; its next action clears it and the gone items' messages. */
  const setError = (id: string, message: string | null) => {
    if (message !== null) setErrors((prev) => ({ ...prev, [id]: message }));
    else keep((k) => k !== id && live.has(k));
  };
  const dismiss = (id: string) => keep((k) => k !== id);
  const onRecheck = () => {
    keep((k) => live.has(k));
    recheck.mutate();
  };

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
          onClick={onRecheck}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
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
        <Item key={d.id} d={d} error={errors[d.id]} setError={setError} onRefused={() => recheck.mutate()} />
      ))}
      {gone.map((id) => (
        <GoneError key={id} id={id} message={errors[id]!} onDismiss={() => dismiss(id)} />
      ))}
    </div>
  );
}
