import { describe, it, expect } from 'vitest';
import type { OpRecord, OpStep, UpdatesList, UpdateView } from '@portcullis/api';
import { stepOutcome, batchRows, batchSummary, OUTCOME_WORDS } from '../lib/updates/batch';

describe('stepOutcome', () => {
  it('returns the outcome when explicitly set', () => {
    const step: OpStep = {
      key: 'instance:test',
      label: 'Test',
      state: 'done',
      outcome: 'updated',
    };
    expect(stepOutcome(step, true)).toBe('updated');
  });

  it('returns "running" when state is running and op_id is set', () => {
    const step: OpStep = {
      key: 'instance:test',
      label: 'Test',
      state: 'running',
      op_id: 'abc123',
    };
    expect(stepOutcome(step, true)).toBe('running');
  });

  it('returns "checking" when state is running but no op_id', () => {
    const step: OpStep = {
      key: 'instance:test',
      label: 'Test',
      state: 'running',
    };
    expect(stepOutcome(step, true)).toBe('checking');
  });

  it('returns "queued" when state is waiting', () => {
    const step: OpStep = {
      key: 'instance:test',
      label: 'Test',
      state: 'waiting',
    };
    expect(stepOutcome(step, true)).toBe('queued');
  });

  it('fails closed on an outcome it does not know (R32)', () => {
    const step = { key: 'instance:test', label: 'Test', state: 'done', outcome: 'exploded' } as unknown as OpStep;
    expect(stepOutcome(step, true)).toBe('unknown');
    // Not an own-property trap either.
    expect(stepOutcome({ ...step, outcome: 'constructor' } as unknown as OpStep, true)).toBe('unknown');
  });

  it('fails closed on a state it does not know, or an ended step without an outcome (R32)', () => {
    expect(stepOutcome({ key: 'instance:t', label: 'T', state: 'melting' } as unknown as OpStep, true)).toBe('unknown');
    expect(stepOutcome({ key: 'instance:t', label: 'T', state: 'done' }, true)).toBe('unknown');
  });

  it('on an ended batch, a step without an outcome is unknown, never queued or running', () => {
    expect(stepOutcome({ key: 'instance:t', label: 'T', state: 'waiting' }, false)).toBe('unknown');
    expect(stepOutcome({ key: 'instance:t', label: 'T', state: 'running', op_id: 'abc' }, false)).toBe('unknown');
    expect(stepOutcome({ key: 'instance:t', label: 'T', state: 'running' }, false)).toBe('unknown');
    // Its own outcome still wins.
    expect(stepOutcome({ key: 'instance:t', label: 'T', state: 'waiting', outcome: 'not_started' }, false)).toBe('not_started');
  });
});

describe('an ended batch (an interrupted one)', () => {
  const list = { instances: [], window: { start: '03:00', end: '05:00' }, security_days: 7, counts: {} } as unknown as UpdatesList;
  const ended = (steps: OpStep[]): OpRecord => ({
    op: 'update_batch',
    at: '2026-12-22T14:20:00Z',
    ok: false,
    running: false,
    interrupted: true,
    steps,
  });

  it('never reads a waiting step as queued', () => {
    const b = ended([
      { key: 'instance:a', label: 'Updating a', state: 'done', outcome: 'updated' },
      { key: 'instance:b', label: 'Updating b', state: 'stopped' },
      { key: 'instance:c', label: 'Updating c', state: 'waiting' },
    ]);
    const rows = batchRows(b, list);
    expect(rows.map((r) => [r.outcome, r.raw, r.before])).toEqual([
      ['updated', undefined, undefined],
      ['unknown', 'stopped', undefined],
      ['unknown', 'waiting', undefined],
    ]);
    const s = batchSummary(b, new Date('2026-12-22T14:30:00Z'));
    expect(s.done).toBe(1);
    expect(s.counts).toEqual({ updated: 1, failed: 0, skipped: 0, not_started: 0, stopped: 0 });
  });

  it("reads the Hub's outcomes for it (contract: stopped, not started)", () => {
    const b = ended([
      { key: 'instance:b', label: 'Updating b', state: 'stopped', outcome: 'stopped' },
      { key: 'instance:c', label: 'Updating c', state: 'waiting', outcome: 'not_started', detail: 'not started: the Hub stopped' },
    ]);
    expect(batchRows(b, list).map((r) => r.outcome)).toEqual(['stopped', 'not_started']);
  });
});

describe("a row's running operation", () => {
  const n = (op_id: string) => ({ op_id, started_at: '2026-12-22T14:30:00Z', steps: [] }) as unknown as NonNullable<UpdateView['updating']>;
  const view = (op_id: string) => ({ instance: 'immich', status: 'available', changes: [], updating: n(op_id) }) as unknown as UpdateView;
  const list = (u: UpdateView) =>
    ({ instances: [u], window: { start: '03:00', end: '05:00' }, security_days: 7, counts: {} }) as unknown as UpdatesList;
  const rec = (running: boolean, step: OpStep): OpRecord => ({ op: 'update_batch', at: '2026-12-22T14:00:00Z', ok: false, running, steps: [step] });

  it('is the live row’s on a running batch', () => {
    const r = batchRows(rec(true, { key: 'instance:immich', label: 'U', state: 'running', op_id: 'aaaa' }), list(view('aaaa')))[0]!;
    expect(r.updating?.op_id).toBe('aaaa');
  });

  it('is the step’s own operation once its turn ended (a stopped app still finishing)', () => {
    const r = batchRows(rec(false, { key: 'instance:immich', label: 'U', state: 'stopped', outcome: 'stopped', op_id: 'aaaa' }), list(view('aaaa')))[0]!;
    expect(r.updating?.op_id).toBe('aaaa');
  });

  it('is never an unrelated later operation of the app', () => {
    const ended = rec(false, { key: 'instance:immich', label: 'U', state: 'done', outcome: 'updated', op_id: 'aaaa' });
    expect(batchRows(ended, list(view('bbbb')))[0]!.updating).toBeUndefined();
    const skipped = rec(true, { key: 'instance:immich', label: 'U', state: 'done', outcome: 'skipped' });
    expect(batchRows(skipped, list(view('bbbb')))[0]!.updating).toBeUndefined();
  });
});

describe('unknown outcomes (R32)', () => {
  const batch: OpRecord = {
    op: 'update_batch',
    at: '2026-12-22T14:00:00Z',
    ok: false,
    running: true,
    actor: 'admin@example.org',
    steps: [
      { key: 'instance:immich', label: 'Updating immich', state: 'done', outcome: 'exploded' } as unknown as OpStep,
      { key: 'instance:gitea', label: 'Updating gitea', state: 'melting' } as unknown as OpStep,
      { key: 'instance:jellyfin', label: 'Updating jellyfin', state: 'done', outcome: 'updated' },
    ],
  };
  const list = { instances: [], window: { start: '03:00', end: '05:00' }, security_days: 7, counts: {} } as unknown as UpdatesList;

  it('rows carry the raw value', () => {
    const rows = batchRows(batch, list);
    expect(rows.map((r) => [r.outcome, r.raw])).toEqual([
      ['unknown', 'exploded'],
      ['unknown', 'melting'],
      ['updated', undefined],
    ]);
  });

  it('never count as updated or done', () => {
    const s = batchSummary(batch, new Date('2026-12-22T14:10:00Z'));
    expect(s.counts.updated).toBe(1);
    expect(s.done).toBe(1);
    expect(s.total).toBe(3);
  });
});

describe('batchRows changes (R30)', () => {
  const list = (instances: UpdateView[]) =>
    ({ instances, window: { start: '03:00', end: '05:00' }, security_days: 7, counts: {} }) as unknown as UpdatesList;

  it("an updated app's change comes from its step, with +N", () => {
    const b: OpRecord = {
      op: 'update_batch',
      at: '2026-12-22T14:00:00Z',
      ok: false,
      running: true,
      steps: [
        {
          key: 'instance:immich',
          label: 'Updating immich',
          state: 'done',
          outcome: 'updated',
          changes: [
            { service: 'server', change: 'minor', from: 'ghcr.io/immich-app/immich-server:v2.3.1', to: 'ghcr.io/immich-app/immich-server:v2.4.0' },
            { service: 'machine-learning', change: 'minor', from: 'ml:v2.3.1', to: 'ml:v2.4.0' },
          ],
        },
      ],
    };
    // Up to date now: no changes on its UpdateView.
    const view = { instance: 'immich', status: 'current', changes: [] } as unknown as UpdateView;
    expect(batchRows(b, list([view]))[0]!.change).toBe('server v2.3.1 → v2.4.0 +1');
    // A step of an app no longer listed still shows it.
    expect(batchRows(b, list([]))[0]!.change).toBe('server v2.3.1 → v2.4.0 +1');
    // A later pending update of the app never replaces what the batch did.
    const later = {
      instance: 'immich',
      status: 'available',
      changes: [{ service: 'server', change: 'patch', from: 'immich-server:v2.4.0', to: 'immich-server:v2.4.1' }],
    } as unknown as UpdateView;
    expect(batchRows(b, list([later]))[0]!.change).toBe('server v2.3.1 → v2.4.0 +1');
  });

  it("the database batch's change reads its image tags", () => {
    const b: OpRecord = {
      op: 'db_upgrade_batch',
      at: '2026-12-22T14:00:00Z',
      ok: false,
      running: false,
      steps: [
        {
          key: 'database:mealie',
          label: 'Upgrading the database of mealie',
          state: 'done',
          outcome: 'updated',
          changes: [{ service: 'postgres', change: 'database', from: 'docker.io/library/postgres:17.5', to: 'docker.io/library/postgres:18.1' }],
        },
      ],
    };
    expect(batchRows(b, list([]))[0]!.change).toBe('postgres 17.5 → 18.1');
  });
});

describe('batchRows', () => {
  it('preserves the order of steps', () => {
    const batch: OpRecord = {
      op: 'update_batch',
      at: '2026-12-22T14:00:00Z',
      ok: false,
      running: true,
      op_id: 'batch123',
      steps: [
        { key: 'instance:immich', label: 'Updating immich', state: 'done', outcome: 'updated' },
        { key: 'instance:gitea', label: 'Updating gitea', state: 'done', outcome: 'failed' },
        { key: 'instance:jellyfin', label: 'Updating jellyfin', state: 'done', outcome: 'updated' },
      ],
    };
    const list: UpdatesList = {
      instances: [
        { instance: 'immich', template: 'immich', enabled: true, mode: 'auto_minor', status: 'current', automatic: false, current: { images: {} }, changes: [], shared_files_mixed: false } as UpdateView,
        { instance: 'gitea', template: 'gitea', enabled: true, mode: 'auto_minor', status: 'failed', automatic: false, current: { images: {} }, changes: [], shared_files_mixed: false } as UpdateView,
        { instance: 'jellyfin', template: 'jellyfin', enabled: true, mode: 'auto_minor', status: 'current', automatic: false, current: { images: {} }, changes: [], shared_files_mixed: false } as UpdateView,
      ],
      window: { start: '03:00', end: '05:00' },
      security_days: 7,
      last_sync: null,
      counts: {},
      databases: [],
    };

    const rows = batchRows(batch, list);
    expect(rows).toHaveLength(3);
    expect(rows[0]?.instance).toBe('immich');
    expect(rows[1]?.instance).toBe('gitea');
    expect(rows[2]?.instance).toBe('jellyfin');
  });

  it('calculates "before" count for queued rows', () => {
    const batch: OpRecord = {
      op: 'update_batch',
      at: '2026-12-22T14:00:00Z',
      ok: false,
      running: true,
      op_id: 'batch123',
      steps: [
        { key: 'instance:immich', label: 'Updating immich', state: 'done', outcome: 'updated' },
        { key: 'instance:gitea', label: 'Updating gitea', state: 'done', outcome: 'failed' },
        { key: 'instance:jellyfin', label: 'Updating jellyfin', state: 'done', outcome: 'updated' },
        { key: 'instance:firefly-iii', label: 'Updating firefly-iii', state: 'running', op_id: 'op1' },
        { key: 'instance:vaultwarden', label: 'Updating vaultwarden', state: 'waiting' },
        { key: 'instance:mealie', label: 'Updating mealie', state: 'waiting' },
      ],
    };
    const list: UpdatesList = {
      instances: [],
      window: { start: '03:00', end: '05:00' },
      security_days: 7,
      last_sync: null,
      counts: {},
      databases: [],
    };

    const rows = batchRows(batch, list);
    expect(rows[4]?.before).toBe(1); // vaultwarden: 1 app before it (firefly-iii running)
    expect(rows[5]?.before).toBe(2); // mealie: 2 apps before it (firefly-iii + vaultwarden)
  });

  it('calculates "before" count for checking rows (running without op_id)', () => {
    const batch: OpRecord = {
      op: 'update_batch',
      at: '2026-12-22T14:00:00Z',
      ok: false,
      running: true,
      op_id: 'batch123',
      steps: [
        { key: 'instance:immich', label: 'Updating immich', state: 'done', outcome: 'updated' },
        { key: 'instance:gitea', label: 'Updating gitea', state: 'running' }, // checking (no op_id)
        { key: 'instance:jellyfin', label: 'Updating jellyfin', state: 'waiting' },
      ],
    };
    const list: UpdatesList = {
      instances: [],
      window: { start: '03:00', end: '05:00' },
      security_days: 7,
      last_sync: null,
      counts: {},
      databases: [],
    };

    const rows = batchRows(batch, list);
    expect(rows[1]?.outcome).toBe('checking'); // gitea is checking
    expect(rows[1]?.before).toBe(0); // checking row gets before count (0 ahead)
    expect(rows[2]?.before).toBe(1); // jellyfin: 1 before it (gitea checking)
  });

  it('keeps row when UpdateView is not found', () => {
    const batch: OpRecord = {
      op: 'update_batch',
      at: '2026-12-22T14:00:00Z',
      ok: true,
      running: false,
      steps: [
        { key: 'instance:removed', label: 'Updating removed', state: 'done', outcome: 'updated' },
      ],
    };
    const list: UpdatesList = {
      instances: [], // No matching instance
      window: { start: '03:00', end: '05:00' },
      security_days: 7,
      last_sync: null,
      counts: {},
      databases: [],
    };

    const rows = batchRows(batch, list);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.instance).toBe('removed');
    expect(rows[0]?.change).toBeUndefined();
  });

  it('correctly identifies database vs instance keys', () => {
    const batch: OpRecord = {
      op: 'update_batch',
      at: '2026-12-22T14:00:00Z',
      ok: true,
      running: false,
      steps: [
        { key: 'instance:influxdb', label: 'Updating influxdb', state: 'done', outcome: 'updated' },
        { key: 'instance:mariadb', label: 'Updating mariadb', state: 'done', outcome: 'updated' },
        { key: 'database:wikijs', label: 'Upgrading database of wikijs', state: 'done', outcome: 'updated' },
      ],
    };
    const list: UpdatesList = {
      instances: [],
      window: { start: '03:00', end: '05:00' },
      security_days: 7,
      last_sync: null,
      counts: {},
      databases: [],
    };

    const rows = batchRows(batch, list);
    expect(rows[0]?.instance).toBe('influxdb');
    expect(rows[0]?.db).toBe(false); // instance:influxdb is not a DB
    expect(rows[1]?.instance).toBe('mariadb');
    expect(rows[1]?.db).toBe(false); // instance:mariadb is not a DB
    expect(rows[2]?.instance).toBe('wikijs');
    expect(rows[2]?.db).toBe(true); // database:wikijs is a DB
  });
});

describe('batchSummary', () => {
  it('returns "Update all" as the default title', () => {
    const batch: OpRecord = {
      op: 'update_batch',
      at: '2026-12-22T14:00:00Z',
      ok: true,
      running: false,
      actor: 'admin@example.org',
      steps: [],
    };
    const summary = batchSummary(batch, new Date());
    expect(summary.title).toBe('Update all');
  });

  it('returns "Maintenance window updates" when no actor', () => {
    const batch: OpRecord = {
      op: 'update_batch',
      at: '2026-12-22T03:00:00Z',
      ok: true,
      running: false,
      steps: [],
    };
    const summary = batchSummary(batch, new Date());
    expect(summary.title).toBe('Maintenance window updates');
  });

  it('returns "Upgrade all databases" for db_upgrade_batch', () => {
    const batch: OpRecord = {
      op: 'db_upgrade_batch',
      at: '2026-12-22T14:00:00Z',
      ok: true,
      running: false,
      actor: 'admin@example.org',
      steps: [],
    };
    const summary = batchSummary(batch, new Date());
    expect(summary.title).toBe('Upgrade all databases');
  });

  it('counts outcomes correctly from ended batch fixture', () => {
    const batch: OpRecord = {
      op: 'update_batch',
      at: '2026-12-22T14:31:00Z',
      ok: false,
      running: false,
      actor: 'admin@example.org',
      stopped_by: 'admin@example.org',
      stopped_at: '2026-12-22T14:25:00Z',
      steps: [
        { key: 'instance:immich', label: 'Updating immich', state: 'done', outcome: 'updated', started_at: '2026-12-22T14:00:00Z', ended_at: '2026-12-22T14:03:40Z' },
        { key: 'instance:gitea', label: 'Updating gitea', state: 'failed', outcome: 'failed', started_at: '2026-12-22T14:04:00Z', ended_at: '2026-12-22T14:14:02Z' },
        { key: 'instance:jellyfin', label: 'Updating jellyfin', state: 'done', outcome: 'updated', started_at: '2026-12-22T14:15:00Z', ended_at: '2026-12-22T14:17:15Z' },
        { key: 'instance:firefly-iii', label: 'Updating firefly-iii', state: 'done', outcome: 'updated', started_at: '2026-12-22T14:18:00Z', ended_at: '2026-12-22T14:25:00Z' },
        { key: 'instance:wikijs', label: 'Updating wikijs', state: 'stopped', outcome: 'skipped' },
        { key: 'instance:vaultwarden', label: 'Updating vaultwarden', state: 'stopped', outcome: 'stopped' },
        { key: 'instance:mealie', label: 'Updating mealie', state: 'stopped', outcome: 'stopped' },
      ],
    };

    const summary = batchSummary(batch, new Date());
    expect(summary.counts).toEqual({
      updated: 3,
      failed: 1,
      skipped: 1,
      not_started: 0,
      stopped: 2,
    });
    expect(summary.stoppedBy).toBe('admin@example.org');
    expect(summary.done).toBe(4); // updated + failed
    expect(summary.total).toBe(7);
  });

  it('uses batch.at for start while running', () => {
    const batch: OpRecord = {
      op: 'update_batch',
      at: '2026-12-22T14:00:00Z',
      ok: false,
      running: true,
      actor: 'admin@example.org',
      steps: [
        { key: 'instance:immich', label: 'Updating immich', state: 'running', op_id: 'op1' },
      ],
    };

    const summary = batchSummary(batch, new Date());
    expect(summary.start).toBe('2026-12-22T14:00:00Z');
    expect(summary.running).toBe(true);
  });

  it('uses earliest step start for ended batch', () => {
    const batch: OpRecord = {
      op: 'update_batch',
      at: '2026-12-22T14:31:00Z',
      ok: true,
      running: false,
      actor: 'admin@example.org',
      steps: [
        { key: 'instance:immich', label: 'Updating immich', state: 'done', outcome: 'updated', started_at: '2026-12-22T14:00:00Z', ended_at: '2026-12-22T14:03:40Z' },
        { key: 'instance:gitea', label: 'Updating gitea', state: 'done', outcome: 'updated', started_at: '2026-12-22T14:04:00Z', ended_at: '2026-12-22T14:10:00Z' },
      ],
    };

    const summary = batchSummary(batch, new Date());
    expect(summary.start).toBe('2026-12-22T14:00:00Z');
    expect(summary.end).toBe('2026-12-22T14:31:00Z');
  });
});

describe('OUTCOME_WORDS', () => {
  it('has the correct outcome words', () => {
    expect(OUTCOME_WORDS.updated).toBe('updated');
    expect(OUTCOME_WORDS.failed).toBe('failed');
    expect(OUTCOME_WORDS.skipped).toBe('skipped');
    expect(OUTCOME_WORDS.not_started).toBe('not started');
    expect(OUTCOME_WORDS.stopped).toBe('stopped');
  });
});
