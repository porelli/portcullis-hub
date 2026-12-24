'use client';

/**
 * <FixPanel> (data-dr-fixkind; the old doctor.js openFix / previewFix /
 * applyFix, the Plan 5 mockup's fix panel): the fix's title (its label
 * without "…"), one input per param (data-dr-param, its label,
 * placeholder and hint) with Preview (data-dr-preview), else a preview on
 * open; data-dr-plan: "Loading the preview…", then the lines
 * (data-dr-lines, mdNodes), the warnings, the downtime callout and the
 * partial-scan note; data-dr-op: the apply's progress, result or error;
 * then Cancel / Close (data-dr-cancel) and Apply (data-dr-apply), off
 * until a preview loads and again after any param edit.
 *
 * Apply POSTs {plan_hash, params} and follows the 202's poll URL
 * (useOpRecordAt); <FixOpWatch> (on the page, one per busy panel) ends it,
 * so a card that is redrawn, moved or kept after its finding left the
 * report never loses its op. Everything lives in the page's panel store.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import type { DoctorFinding, FixPlan, FixSpec, OpRecord } from '@portcullis/api';
import { Button, Input, Mono, useCanWrite } from '@portcullis/ui';
import { mdNodes } from '../../lib/doctor/md';
import { fixProgress } from '../../lib/doctor/model';
import { invalidateDoctor, useApplyFix, usePreviewFix } from '../../lib/doctor/queries';
import { fmtDur } from '../../lib/backups/model';
import { OP_WATCH_GIVE_UP_ERRORS, useOpRecordAt } from '../../lib/updates/queries';
import { useNow } from '../../lib/time/hub-time';
import { OpResult } from '../op/op-result';
import { opPhase } from '../op/op-words';
import { GONE_NOTE } from './doctor-focus';
import { WARN_NOTE } from './finding-card';
import type { DoctorPanels, FixPanelState, PanelError } from './panel-store';

export const ERROR_BOX = 'rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm [overflow-wrap:anywhere]';
export const PANEL = 'mt-2 space-y-3 rounded-md border border-border bg-surface-2 p-3';
const DOWNTIME = 'rounded-md border-l-4 border-l-warn bg-warn/10 px-3 py-2 text-sm';

export const CONFLICT_NOTE =
  'The setup changed since the preview. Nothing was changed. Preview again to see what the fix would do now.';

/** A failure's message and HTTP status. */
export function errorOf(err: unknown, during: PanelError['during']): PanelError {
  const e = err as { message?: string; status?: number };
  return { message: (e?.message || 'Failed').trim(), status: e?.status, during };
}

/** What the preview and apply send: params.fix and the non-empty params, trimmed. */
function sendParams(kind: string, typed: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = { fix: kind };
  for (const [k, v] of Object.entries(typed)) if (v.trim()) out[k] = v.trim();
  return out;
}

/** The apply's record, once it is this op's (a poll URL without op_id answers the last op). */
function useFixRecord(s: FixPanelState) {
  const q = useOpRecordAt(s.op?.poll, s.op?.opId);
  const rec: OpRecord | undefined = q.data && (!q.data.op_id || q.data.op_id === s.op?.opId) ? q.data : undefined;
  return { q, rec };
}

/**
 * <FixOpWatch>: follows one busy panel's op from the page, whether or not
 * its card is drawn. When it ends: not busy any more, a failure drops the
 * plan (Apply needs a new preview), and the report is read again. After
 * OP_WATCH_GIVE_UP_ERRORS failed reads it stops with the read's error.
 */
export function FixOpWatch({ fp, state, panels }: { fp: string; state: FixPanelState; panels: DoctorPanels }) {
  const qc = useQueryClient();
  const { q, rec } = useFixRecord(state);
  const ended = !!rec && !rec.running;
  const lost = !rec && q.isError && q.errorUpdateCount >= OP_WATCH_GIVE_UP_ERRORS;
  React.useEffect(() => {
    if (!state.busy) return;
    if (ended) {
      const ok = opPhase(rec!) === 'ok';
      panels.update(fp, state.fix, ok ? { busy: false } : { busy: false, plan: undefined });
      void invalidateDoctor(qc);
    } else if (lost) {
      panels.update(fp, state.fix, { busy: false, plan: undefined, error: errorOf(q.error, 'apply') });
    }
  }, [ended, lost, rec, q.error, state.busy, state.fix, fp, panels, qc]);
  return null;
}

export interface FixPanelProps {
  fp: string;
  fix: FixSpec;
  /** The finding as the card shows it (remembered when Apply starts). */
  finding: DoctorFinding;
  state: FixPanelState;
  panels: DoctorPanels;
  /** The report no longer has this finding (a kept card). */
  gone?: boolean;
}

export function FixPanel({ fp, fix, finding, state, panels, gone }: FixPanelProps) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const preview = usePreviewFix();
  const applyFix = useApplyFix();
  const { rec } = useFixRecord(state);
  const titleId = React.useId();
  const idBase = React.useId();
  const firstInput = React.useRef<HTMLInputElement>(null);
  const params = fix.params || [];
  const kind = fix.kind;
  const busy = state.busy;
  const ended = !busy && rec && !rec.running ? rec : undefined;
  const doneOk = !!ended && opPhase(ended) === 'ok';

  const runPreview = React.useCallback(() => {
    const cur = panels.get(fp);
    if (!canWrite || !cur || cur.kind !== 'fix' || cur.fix !== kind || cur.busy) return;
    const seq = cur.seq + 1;
    panels.update(fp, kind, { plan: undefined, loading: true, error: undefined, op: undefined, seq });
    preview.mutateAsync({ fp, params: sendParams(kind, cur.params) }).then(
      (plan: FixPlan) => panels.update(fp, kind, (s) => (s.seq === seq ? { plan, loading: false } : {})),
      (err: unknown) =>
        panels.update(fp, kind, (s) => (s.seq === seq ? { loading: false, error: errorOf(err, 'preview') } : {}))
    );
  }, [canWrite, fp, kind, panels, preview]);

  // Without params it previews on open (once: a redrawn card keeps its preview).
  React.useEffect(() => {
    if (!params.length && state.seq === 0 && !state.op) runPreview();
    // Only on open: runPreview changes with the mutation's state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // With params the first input takes the focus on open.
  React.useEffect(() => {
    if (params.length && state.seq === 0 && !state.op) firstInput.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const apply = () => {
    const cur = panels.get(fp);
    if (!canWrite || !cur || cur.kind !== 'fix' || cur.fix !== kind || cur.busy || !cur.plan) return;
    const plan = cur.plan;
    panels.update(fp, kind, { busy: true, error: undefined, op: undefined, startedAt: Date.now(), finding });
    applyFix.mutateAsync({ fp, plan_hash: plan.plan_hash, params: sendParams(kind, cur.params) }).then(
      (acc) => panels.update(fp, kind, { op: { poll: acc.poll, opId: acc.op_id } }),
      (err: unknown) => {
        const e = errorOf(err, 'apply');
        panels.update(fp, kind, e.status === 409 ? { busy: false, plan: undefined, error: e } : { busy: false, error: e });
      }
    );
  };

  const edit = (name: string, value: string) =>
    // A new seq: a preview still in flight (of the old params) is dropped when it lands.
    panels.update(fp, kind, (s) => ({
      params: { ...s.params, [name]: value },
      plan: undefined,
      loading: false,
      seq: s.seq + 1,
    }));

  const reload = () => {
    panels.close(fp);
    void invalidateDoctor(qc);
  };

  // A failed op's record speaks like a failed apply (a 409 the same way).
  const failed: PanelError | undefined =
    ended && !doneOk
      ? { message: ended.error || 'The fix failed.', status: ended.status, during: 'apply' }
      : undefined;
  const applyError = failed || (state.error?.during === 'apply' ? state.error : undefined);
  const conflict = applyError?.status === 409;

  return (
    <section data-dr-fixkind={kind} aria-labelledby={titleId} className={PANEL}>
      <h3 id={titleId} className="font-semibold">
        {fix.label.replace('…', '')}
      </h3>
      {params.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          {params.map((p, i) => {
            const id = `${idBase}-${p.name}`;
            return (
              <div key={p.name} className="min-w-0 flex-1 space-y-1 sm:max-w-sm">
                <label htmlFor={id} className="block text-sm">
                  {p.label}
                </label>
                <Input
                  ref={i === 0 ? firstInput : undefined}
                  id={id}
                  type="text"
                  data-dr-param={p.name}
                  placeholder={p.placeholder}
                  spellCheck={false}
                  value={state.params[p.name] ?? ''}
                  disabled={busy}
                  aria-describedby={p.hint ? `${id}-hint` : undefined}
                  onChange={(e) => edit(p.name, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    runPreview();
                  }}
                />
                {p.hint && (
                  <p id={`${id}-hint`} className="text-xs text-text-muted">
                    {p.hint}
                  </p>
                )}
              </div>
            );
          })}
          <Button write type="button" size="sm" variant="outline" data-dr-preview="" disabled={busy} onClick={runPreview}>
            Preview
          </Button>
        </div>
      )}
      <div data-dr-plan="" aria-live="polite" className="space-y-2">
        {state.loading && <p className="text-sm text-text-muted">Loading the preview…</p>}
        {state.plan && <Plan plan={state.plan} />}
        {state.error?.during === 'preview' && (
          <div role="alert" className={ERROR_BOX}>
            {state.error.message}
          </div>
        )}
      </div>
      <div data-dr-op="" className="space-y-2">
        {busy && (
          <p data-dr-progress="" role="status" className="flex items-center gap-2 text-sm">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            <Progress rec={rec} />
          </p>
        )}
        {doneOk && ended && (
          <>
            <p className="text-sm font-medium text-success-text">Done in {doneIn(ended, state.startedAt)}.</p>
            <OpResult record={ended} />
          </>
        )}
        {!busy && applyError && (
          <>
            <div role="alert" className={ERROR_BOX}>
              {applyError.message}
              {ended?.hint && <p className="mt-1 text-text-muted">{ended.hint}</p>}
            </div>
            {conflict && <p className="text-sm text-text-muted">{CONFLICT_NOTE}</p>}
          </>
        )}
        {gone && ended && <div className={WARN_NOTE}>{GONE_NOTE}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {doneOk && (
          <Button type="button" size="sm" variant="outline" data-dr-reload="" className="max-sm:w-full" onClick={reload}>
            Run the doctor again
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-dr-cancel=""
          disabled={busy}
          className="max-sm:w-full"
          onClick={() => panels.close(fp)}
        >
          {doneOk ? 'Close' : 'Cancel'}
        </Button>
        {conflict && !busy && (
          <Button write type="button" size="sm" variant="outline" className="max-sm:w-full" onClick={runPreview}>
            Preview again
          </Button>
        )}
        {!doneOk && (
          <Button
            write
            type="button"
            size="sm"
            data-dr-apply=""
            disabled={busy || state.loading || !state.plan}
            className="max-sm:w-full"
            onClick={apply}
          >
            Apply
          </Button>
        )}
      </div>
    </section>
  );
}

/** "Applying… 9 s · step 2 of 3: restarting immich" (ticking), "Applying…" before the first read. */
function Progress({ rec }: { rec?: OpRecord }) {
  const now = useNow(1000);
  return <>{rec && rec.running ? fixProgress(rec, now) : 'Applying…'}</>;
}

/** From the first step's start (else Apply's click) to the record's end. */
function doneIn(rec: OpRecord, startedAt?: number): string {
  const first = rec.steps?.find((s) => s.started_at)?.started_at;
  const start = first ? Date.parse(first) : startedAt;
  const end = Date.parse(rec.at);
  if (start === undefined || isNaN(start) || isNaN(end)) return fmtDur(0);
  return fmtDur(Math.max(0, (end - start) / 1000));
}

/** The preview: its lines, warnings, the downtime callout and the partial-scan note. */
function Plan({ plan }: { plan: FixPlan }) {
  const a = plan.assign;
  const restarts = a?.restarts || [];
  return (
    <>
      <ul data-dr-lines="" className="list-disc space-y-1 pl-5 text-sm [overflow-wrap:anywhere]">
        {(plan.lines || []).map((l, i) => (
          <li key={i}>{mdNodes(l)}</li>
        ))}
      </ul>
      {(plan.warnings || []).length > 0 && (
        <ul className="space-y-1">
          {plan.warnings!.map((w, i) => (
            <li key={i} className={WARN_NOTE}>
              {mdNodes(w)}
            </li>
          ))}
        </ul>
      )}
      {restarts.length > 0 && (
        <p data-dr-downtime="" className={DOWNTIME}>
          Downtime:{' '}
          {restarts.map((x, i) => (
            <React.Fragment key={x}>
              {i > 0 && ', '}
              <Mono>{x}</Mono>
            </React.Fragment>
          ))}{' '}
          stopped for {a!.downtime || 'a moment'}, then started.
        </p>
      )}
      {a?.disk?.partial && <div className={WARN_NOTE}>The scan was partial: the counts are at least these.</div>}
    </>
  );
}
