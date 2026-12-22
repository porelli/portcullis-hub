import type { OpRecord, OpStep, UpdatesList, UpdateView, UpdateNow } from '@portcullis/api';
import { elapsed, changeText } from './format';

export type Outcome =
  | 'updated'
  | 'failed'
  | 'skipped'
  | 'not_started'
  | 'stopped'
  | 'queued'
  | 'running'
  | 'checking'
  | 'unknown';

/** The outcomes the contract defines (OpStep.outcome); any other value is unknown. */
const KNOWN_OUTCOMES: ReadonlySet<string> = new Set(['updated', 'failed', 'skipped', 'not_started', 'stopped']);

/**
 * stepOutcome: determines the outcome for an OpStep of a batch record
 * (`live`: the record's `running`), failing closed. Takes s.outcome when
 * it is a known one; otherwise, on a running batch, 'running' with an
 * op_id, 'checking' when running without one, 'queued' while waiting.
 * Anything else (an outcome or a state this UI doesn't know, a step that
 * ended without an outcome, or a batch that is over without having given
 * the step one) is 'unknown': never success, never done, never queued.
 */
export function stepOutcome(s: OpStep, live: boolean): Outcome {
  if (s.outcome) return KNOWN_OUTCOMES.has(s.outcome) ? s.outcome : 'unknown';
  if (!live) return 'unknown';
  if (s.state === 'running') return s.op_id ? 'running' : 'checking';
  if (s.state === 'waiting') return 'queued';
  return 'unknown';
}

/** The outcomes of a row whose app may still be on its turn of the batch. */
export const LIVE_OUTCOMES: ReadonlySet<Outcome> = new Set(['running', 'checking', 'queued']);

/** The raw value behind an 'unknown' outcome: the step's outcome, else its state. */
export function unknownRaw(s: OpStep): string {
  return String(s.outcome || s.state || '');
}

export type BatchRow = {
  index: number;
  key: string;
  instance: string;
  db: boolean;
  outcome: Outcome;
  change?: string;
  took?: string;
  before?: number;
  detail?: string;
  opId?: string;
  /** The app's running operation when it is this row's: the row is live
   * (running, checking or queued) on a running batch, or the operation is
   * the step's own (op_id). Never an unrelated later operation. */
  updating?: UpdateNow;
  label: string;
  /** The raw outcome or state behind an 'unknown' outcome. */
  raw?: string;
};

/**
 * batchRows: transforms batch steps into UI rows.
 * The rows follow the steps' order; `before` is the number of queued or running apps ahead.
 */
export function batchRows(b: OpRecord, l: UpdatesList): BatchRow[] {
  const rows: BatchRow[] = [];
  const steps = b.steps || [];

  // Build a map of instances for quick lookup
  const instanceMap = new Map<string, UpdateView>();
  for (const inst of l.instances || []) {
    instanceMap.set(inst.instance, inst);
  }

  const live = !!b.running;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const outcome = stepOutcome(step, live);

    // Parse key: "instance:<id>" or "database:<id>"
    // Go: batchStepKey(id) = "instance:" + id, dbBatchStepKey(id) = "database:" + id
    const isDB = step.key.startsWith('database:');
    const instanceName = step.key.startsWith('instance:')
      ? step.key.slice('instance:'.length)
      : step.key.startsWith('database:')
      ? step.key.slice('database:'.length)
      : step.key;

    // Find the UpdateView for this instance
    const updateView = instanceMap.get(instanceName);

    // Calculate "before" count for queued or checking rows
    let before: number | undefined;
    if (outcome === 'queued' || outcome === 'checking') {
      // Count queued and running steps before this one
      before = 0;
      for (let j = i - 1; j >= 0; j--) {
        const prevStep = steps[j]!;
        const prevOutcome = stepOutcome(prevStep, live);
        if (prevOutcome === 'queued' || prevOutcome === 'running' || prevOutcome === 'checking') {
          before++;
        }
      }
    }

    // Calculate change text using model helpers
    // An updated step: what the step says it changed (R30: the preview's
    // changes, or the database batch's one `database` change per service),
    // never a later pending update of the app. Otherwise the app's pending
    // changes; a database step's are its database majors, never the app's
    // update.
    let change: string | undefined;
    const done = outcome === 'updated' && step.changes?.length ? step.changes : undefined;
    const texts = done
      ? done.map(changeText)
      : isDB
      ? (updateView?.databases ?? []).map((d) => `${d.service} ${d.from} → ${d.to}`)
      : (updateView?.changes?.length ? updateView.changes : (step.changes ?? [])).map(changeText);
    if (texts.length > 0) {
      change = texts[0]!;
      if (texts.length > 1) {
        change += ` +${texts.length - 1}`;
      }
    }

    // Calculate took time
    let took: string | undefined;
    if (step.started_at && step.ended_at) {
      took = elapsed(step.started_at, new Date(step.ended_at));
    }

    const now = updateView?.updating;
    const own = !!now && ((live && LIVE_OUTCOMES.has(outcome)) || (!!step.op_id && now.op_id === step.op_id));

    rows.push({
      index: i + 1,
      key: step.key,
      instance: instanceName,
      db: isDB,
      outcome,
      change,
      took,
      before,
      detail: step.detail,
      opId: step.op_id,
      updating: own ? now : undefined,
      label: step.label,
      raw: outcome === 'unknown' ? unknownRaw(step) : undefined,
    });
  }

  return rows;
}

export type BatchSummary = {
  title: string;
  who: string;
  start: string;
  end?: string;
  running: boolean;
  done: number;
  total: number;
  counts: Record<'updated' | 'failed' | 'skipped' | 'not_started' | 'stopped', number>;
  stoppedBy?: string;
  stoppedAt?: string;
};

/**
 * batchSummary: computes the batch summary from an OpRecord.
 * Titles: "Update all", "Maintenance window updates" (no actor), "Upgrade all databases" (db_upgrade_batch).
 * Start is the earliest step start once ended, and b.at while running.
 */
export function batchSummary(b: OpRecord, now: Date): BatchSummary {
  const steps = b.steps || [];
  const running = b.running || false;

  // Determine title
  let title = 'Update all';
  if (b.op === 'db_upgrade_batch') {
    title = 'Upgrade all databases';
  } else if (!b.actor) {
    title = 'Maintenance window updates';
  }

  // Count outcomes
  const counts = {
    updated: 0,
    failed: 0,
    skipped: 0,
    not_started: 0,
    stopped: 0,
  };

  // Only known outcomes count (an unknown one is never updated or done).
  for (const step of steps) {
    const o = stepOutcome(step, running);
    if (Object.prototype.hasOwnProperty.call(counts, o)) counts[o as keyof typeof counts]++;
  }

  // Calculate done (updated + failed) and total
  const done = counts.updated + counts.failed;
  const total = steps.length;

  // Determine start time
  let start = b.at;
  if (!running && steps.length > 0) {
    // For ended batches, use the earliest step start
    const startTimes = steps
      .map(s => s.started_at)
      .filter((t): t is string => !!t);
    if (startTimes.length > 0) {
      start = startTimes.sort()[0]!;
    }
  }

  // Determine end time
  let end: string | undefined;
  if (!running) {
    end = b.at;
  }

  return {
    title,
    who: b.actor || '',
    start,
    end,
    running,
    done,
    total,
    counts,
    stoppedBy: b.stopped_by,
    stoppedAt: b.stopped_at,
  };
}

/**
 * OUTCOME_WORDS: maps outcome to its display text.
 * "updated" becomes "upgraded" for database batches.
 */
export const OUTCOME_WORDS: Record<Outcome, string> = {
  updated: 'updated',
  failed: 'failed',
  skipped: 'skipped',
  not_started: 'not started',
  // A Stop of the batch, or of the app's own update (contract §11.7).
  stopped: 'stopped',
  queued: 'queued',
  running: 'running',
  checking: 'checking',
  unknown: 'outcome unknown',
};
