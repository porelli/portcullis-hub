import type { OpRecord, OpStep, UpdatesList, UpdateView, UpdateNow } from '@portcullis/api';
import { elapsed } from './model';

export type Outcome = 'updated' | 'failed' | 'skipped' | 'not_started' | 'stopped' | 'queued' | 'running' | 'checking';

/**
 * stepOutcome: determines the outcome for an OpStep.
 * Takes s.outcome when set; otherwise 'running' with an op_id,
 * 'checking' when running without one, and 'queued' when there is no state.
 */
export function stepOutcome(s: OpStep): Outcome {
  // If outcome is explicitly set, use it
  if (s.outcome) {
    return s.outcome;
  }

  // If state is running, check for op_id
  if (s.state === 'running') {
    return s.op_id ? 'running' : 'checking';
  }

  // If state is waiting, it's queued
  if (s.state === 'waiting') {
    return 'queued';
  }

  // Otherwise return 'queued' as the fallback
  return 'queued';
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
  updating?: UpdateNow;
  label: string;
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

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const outcome = stepOutcome(step);

    // Extract instance name from key (format: "instance:name")
    const keyParts = step.key.split(':');
    const instanceName = keyParts[1] || step.key;

    // Check if this is a database upgrade (key contains "db")
    const isDB = step.key.includes('db') || b.op === 'db_upgrade_batch';

    // Find the UpdateView for this instance
    const updateView = instanceMap.get(instanceName);

    // Calculate "before" count for queued or running rows
    let before: number | undefined;
    if (outcome === 'queued' || (outcome === 'running' && !step.op_id)) {
      // Count queued and running steps before this one
      before = 0;
      for (let j = i - 1; j >= 0; j--) {
        const prevStep = steps[j]!;
        const prevOutcome = stepOutcome(prevStep);
        if (prevOutcome === 'queued' || prevOutcome === 'running' || prevOutcome === 'checking') {
          before++;
        }
      }
    }

    // Calculate change text
    let change: string | undefined;
    if (updateView && updateView.changes && updateView.changes.length > 0) {
      const firstChange = updateView.changes[0]!;
      const shortFrom = (firstChange.from || '').split(':').pop()?.split('@')[0] || '';
      const shortTo = (firstChange.to || '').split(':').pop()?.split('@')[0] || '';
      change = `${firstChange.service} ${shortFrom} → ${shortTo}`;
      if (updateView.changes.length > 1) {
        change += ` +${updateView.changes.length - 1}`;
      }
    }

    // Calculate took time
    let took: string | undefined;
    if (step.started_at && step.ended_at) {
      took = elapsed(step.started_at, new Date(step.ended_at));
    }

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
      updating: updateView?.updating,
      label: step.label,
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

  for (const step of steps) {
    if (step.outcome) {
      if (step.outcome in counts) {
        counts[step.outcome as keyof typeof counts]++;
      }
    }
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
  stopped: 'stopped with the batch',
  queued: 'queued',
  running: 'running',
  checking: 'checking',
};
