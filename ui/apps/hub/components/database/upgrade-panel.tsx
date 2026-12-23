'use client';

/**
 * <UpgradePanel inst onClose> (data-dbup-dialog, drawn inline in the tab's
 * data-dbup-box as today): the upgrade's preview, read when it opens — the
 * plan line per service, the downtime and backup sentence, why it can't
 * run now (data-dbup-refusals), the backup choice (data-dbup-backup, only
 * when the template offers a database-only one), the data-check skip
 * (data-dbup-skip, only when the databases are big enough), the steps
 * (data-check on the check steps) and the typed phrase (#dbup-typed, an
 * exact match, spaces included).
 *
 * *Upgrade now* starts the fresh sign-in inside the click (no await before
 * freshAuth()), then POSTs the proof with the choices and opens the
 * progress sheet on the new op. A sign-in that ends without a proof
 * (cancelled, blocked, closed…) or a refused start says so in
 * data-dbup-result, sends nothing more and keeps the phrase. Cancel stops a
 * sign-in in progress (the panel stays, saying it was cancelled); with
 * none, it closes the panel.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { InstanceView, ServicePlan } from '@portcullis/api';
import { Button, FreshAuthError, Mono, cancelFreshAuth, freshAuth } from '@portcullis/ui';
import { engineLabel } from '../../lib/updates/model';
import {
  backupChoices,
  isCheckStep,
  planMethod,
  showSkip,
  skipTools,
  upgradeSteps,
  type BackupScope,
} from '../../lib/database/model';
import { startDBUpgrade, useDBUpgradePreview } from '../../lib/database/queries';
import { useOpProgress } from '../op/op-progress-context';

export const CANCELLED = 'The sign-in was cancelled: nothing changed.';
export const BLOCKED = 'Your browser blocked the sign-in window. Allow pop-ups for this page, then click again.';
const NO_PROOF = "Fresh sign-in isn't available: try again in a moment.";
const DOWNTIME_A = 'The app is ';
const DOWNTIME_B =
  " for the whole upgrade. First a backup is taken and verified (its checksums and a trial start of the old database on a copy): it can't be skipped and is kept afterwards. Any failure, or Stop, puts the database back as it was and starts the app on its old database.";

/** The text a failed start shows. */
function failure(err: unknown): string {
  if (err instanceof FreshAuthError) {
    if (err.reason === 'cancelled') return CANCELLED;
    if (err.reason === 'blocked') return BLOCKED;
    return err.message || CANCELLED;
  }
  return (err instanceof Error && err.message) || 'Failed';
}

function PlanLine({ s }: { s: ServicePlan }) {
  const m = planMethod(s);
  return (
    <li className="break-words">
      <Mono>{s.service}</Mono>: {engineLabel(s.engine)} {String(s.from)} → {String(s.to)}{' '}
      <small className="text-text-muted">
        {m.kind === 'helper' ? (
          <>
            (pg_upgrade in <Mono className="break-all">{m.image}</Mono>)
          </>
        ) : (
          <>
            (the server&apos;s own upgrade
            {m.via.length > 0 && (
              <>
                , via <Mono>{m.via.join(', ')}</Mono>
              </>
            )}
            )
          </>
        )}
      </small>
    </li>
  );
}

type Phase = 'idle' | 'signing' | 'posting';

export function UpgradePanel({ inst, onClose }: { inst: InstanceView; onClose: () => void }) {
  const id = inst.id;
  const { data: p, error, isLoading } = useDBUpgradePreview(id);
  const queryClient = useQueryClient();
  const progress = useOpProgress();
  const [typed, setTyped] = React.useState('');
  const [scope, setScope] = React.useState<BackupScope>('instance');
  const [skip, setSkip] = React.useState(false);
  const [phase, setPhase] = React.useState<Phase>('idle');
  const [status, setStatus] = React.useState('');
  const [result, setResult] = React.useState('');
  const phaseRef = React.useRef<Phase>('idle');
  const typedId = React.useId();
  const skipHintId = React.useId();
  const titleId = React.useId();

  const setPhaseBoth = (v: Phase) => {
    phaseRef.current = v;
    setPhase(v);
  };

  // A sign-in still waiting when the panel goes away is stopped.
  React.useEffect(
    () => () => {
      if (phaseRef.current === 'signing') cancelFreshAuth();
    },
    []
  );

  if (isLoading) return <p className="text-sm text-text-muted">Checking…</p>;
  if (error || !p) {
    return (
      <div role="alert" className="text-sm text-danger-text">
        {(error && error.message) || 'The upgrade could not be read.'}
      </div>
    );
  }

  const refusals = p.refusals || [];
  const choices = backupChoices(p);
  const skippable = showSkip(p);
  const tools = skipTools(p);
  const steps = upgradeSteps(p);
  const ready = refusals.length === 0 && typed === p.typed && phase === 'idle';

  const onGo = () => {
    if (!ready) return;
    const body = {
      plan_hash: p.plan_hash,
      typed,
      backup: choices.length ? scope : ('instance' as const),
      skip_data_check: skippable && skip,
    };
    setResult('');
    setPhaseBoth('signing');
    // The fresh sign-in starts from the click itself: no await before it.
    freshAuth(p.fresh_auth, { onStatus: setStatus })
      .then(async (r) => {
        if (r.kind !== 'proof') throw new Error(NO_PROOF);
        setStatus('');
        setPhaseBoth('posting');
        const op = await startDBUpgrade(id, { ...body, ...r.proof });
        void queryClient.invalidateQueries({ queryKey: ['instances'] });
        progress.open(id, op.op_id);
        onClose();
      })
      .catch((err: unknown) => {
        setResult(failure(err));
        // A stale plan needs a new preview; the phrase is kept.
        if (!(err instanceof FreshAuthError)) void queryClient.invalidateQueries({ queryKey: ['db-upgrade', id] });
      })
      .finally(() => {
        setStatus('');
        setPhaseBoth('idle');
      });
  };

  const onCancel = () => {
    const signing = phaseRef.current === 'signing';
    cancelFreshAuth();
    if (!signing) onClose();
  };

  return (
    <section
      data-dbup-dialog=""
      aria-labelledby={titleId}
      className="space-y-3 rounded-lg border border-border bg-surface p-4 text-sm"
    >
      <h3 id={titleId} className="text-base font-semibold">
        Upgrade the database
      </h3>
      {refusals.length > 0 && (
        <div data-dbup-refusals="" role="alert" className="space-y-1 text-danger-text">
          {refusals.map((r, i) => (
            <p key={i}>{r}</p>
          ))}
        </div>
      )}
      <ul className="space-y-1">
        {(p.services || []).map((s) => (
          <PlanLine key={s.service} s={s} />
        ))}
      </ul>
      <p className="text-warn-text">
        {DOWNTIME_A}
        <strong>down</strong>
        {DOWNTIME_B}
      </p>
      {choices.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="font-medium">Backup</legend>
          {choices.map((c) => (
            <label key={c.value} className="flex items-start gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
              <input
                type="radio"
                name={`dbup-backup-${id}`}
                value={c.value}
                checked={scope === c.value}
                onChange={() => setScope(c.value)}
                data-dbup-backup=""
                className="mt-1"
              />
              <span>{c.label}</span>
            </label>
          ))}
        </fieldset>
      )}
      {skippable && (
        <label className="flex items-start gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
          <input
            type="checkbox"
            checked={skip}
            onChange={(e) => setSkip(e.target.checked)}
            data-dbup-skip=""
            aria-describedby={skipHintId}
            className="mt-1"
          />
          <span>
            Skip the data check{tools ? ` (${tools})` : ''} before and after{' '}
            <span id={skipHintId} className="block text-warn-text">
              Only for very big databases — a corruption would then go unnoticed.
            </span>
          </span>
        </label>
      )}
      <ol data-dbup-steps="" className="list-decimal space-y-1 pl-5">
        {steps.map((s) =>
          isCheckStep(s) ? (
            <li key={s} data-check="" className={skip ? 'text-text-muted line-through' : undefined}>
              {s}
              {skip && <span className="no-underline"> (skipped)</span>}
            </li>
          ) : (
            <li key={s}>{s}</li>
          )
        )}
      </ol>
      <div className="space-y-1">
        <label htmlFor="dbup-typed" className="block">
          Type <Mono data-dbup-typed-want="">{p.typed}</Mono> to confirm
        </label>
        <input
          id="dbup-typed"
          data-dbup-typed=""
          aria-describedby={typedId}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          className="w-full rounded border border-border bg-surface px-3 font-mono"
          style={{ minHeight: 'var(--pc-touch)' }}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {/* Disabled while the start is posted: closing would lose its refusal or the started op. */}
        <Button variant="outline" size="sm" data-dbup-cancel="" disabled={phase === 'posting'} onClick={onCancel}>
          Cancel
        </Button>
        <Button write variant="danger" size="sm" data-dbup-go="" disabled={!ready} onClick={onGo}>
          Upgrade now
        </Button>
      </div>
      <p id={typedId} className="text-text-muted">
        A fresh sign-in with your security key follows.
      </p>
      <div data-dbup-result="" aria-live="polite">
        {status && <p className="text-text-muted">{status}</p>}
        {result && (
          <p role="alert" className="text-danger-text">
            {result}
          </p>
        )}
      </div>
    </section>
  );
}
