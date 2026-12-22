import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { UpdatesList, UpdateView, UpdateChange, UpdateWindow } from '@portcullis/api';
import { tagOf, shortTag, changeText, elapsed, plural, clockOf, opClock, instanceHref, isPending } from '../lib/updates/format';
import {
  isUpToDate,
  MODES,
  MODE_SHORT,
  modeLabel,
  kindVariant,
  statusText,
  rowAction,
  batchCandidates,
  headerStatus,
  engineLabel,
  statusNoteParts,
  cardMetaParts,
} from '../lib/updates/model';

describe('tagOf', () => {
  it('removes the digest from an image ref', () => {
    expect(tagOf('fireflyiii/core:version-6.7.15@sha256:ab...')).toBe('fireflyiii/core:version-6.7.15');
  });

  it('returns the ref when there is no digest', () => {
    expect(tagOf('fireflyiii/core:version-6.7.15')).toBe('fireflyiii/core:version-6.7.15');
  });
});

describe('shortTag', () => {
  it('returns the part after the last colon', () => {
    expect(shortTag('fireflyiii/core:version-6.7.15')).toBe('version-6.7.15');
  });

  it('returns — when there is no colon', () => {
    expect(shortTag('fireflyiii-core')).toBe('—');
  });
});

describe('changeText', () => {
  it('formats a change with the service name and version tags', () => {
    const change: UpdateChange = {
      service: 'core',
      from: 'fireflyiii/core:version-6.7.15@sha256:ab...',
      to: 'fireflyiii/core:version-6.7.18',
      change: 'patch',
    };
    expect(changeText(change)).toBe('core version-6.7.15 → version-6.7.18');
  });
});

describe('isUpToDate', () => {
  it('returns true when status is current and not updating', () => {
    expect(isUpToDate({ status: 'current', updating: undefined } as UpdateView)).toBe(true);
  });

  it('returns false when status is available', () => {
    expect(isUpToDate({ status: 'available', updating: undefined } as UpdateView)).toBe(false);
  });

  it('returns true for a not-held mail provider', () => {
    expect(isUpToDate({ status: 'mail', mail_held: false, updating: undefined } as UpdateView)).toBe(true);
  });

  it('returns false for a held mail provider', () => {
    expect(isUpToDate({ status: 'mail', mail_held: true, updating: undefined } as UpdateView)).toBe(false);
  });

  it('returns false when updating even if status is current', () => {
    const updating = {
      op_id: '123',
      step: '',
      index: 1,
      total: 3,
      started_at: '',
      steps: [],
      stoppable: true,
    };
    expect(isUpToDate({ status: 'current', updating, instance: 'test', template: 't', enabled: true, mode: 'auto_minor', automatic: false, current: { images: {} }, shared_files_mixed: false, changes: [] } as UpdateView)).toBe(false);
  });
});

describe('MODES, MODE_SHORT, modeLabel', () => {
  it('has the correct MODES values', () => {
    expect(MODES).toEqual([
      ['auto_minor', 'Automatic: patch and minor updates (the default)'],
      ['auto_all', 'Automatic: majors too'],
      ['manual', 'Manual: only when I click Update'],
    ]);
  });

  it('has the correct MODE_SHORT values', () => {
    expect(MODE_SHORT).toEqual({
      auto_minor: 'automatic: patch + minor',
      auto_all: 'automatic: every update',
      manual: 'manual',
    });
  });

  it('returns the full label with note', () => {
    expect(modeLabel('auto_minor')).toBe(
      'Automatic: patch and minor updates (the default) — change it on the app\'s page'
    );
  });

  it('returns the mode itself when not found', () => {
    expect(modeLabel('unknown' as any)).toBe('unknown — change it on the app\'s page');
  });
});

describe('kindVariant', () => {
  it('returns secondary for patch', () => {
    expect(kindVariant('patch')).toBe('secondary');
  });

  it('returns info for minor', () => {
    expect(kindVariant('minor')).toBe('info');
  });

  it('returns danger for major', () => {
    expect(kindVariant('major')).toBe('danger');
  });
});

describe('statusText', () => {
  const window: UpdateWindow = {
    start: '03:00',
    end: '05:00',
  };
  const securityDays = 7;

  it('a status it does not know is "Unknown status: <raw>", never "Up to date"', () => {
    const u = { instance: 'test', status: 'exploded' } as unknown as UpdateView;
    expect(statusText(u, window, securityDays)).toEqual({ text: 'Unknown status: exploded', tone: 'muted' });
    expect(statusText({ instance: 'test', status: 'current' } as UpdateView, window, securityDays).text).toBe('Up to date');
  });

  it('returns "Update available" with window note for automatic mode', () => {
    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'available',
      kind: 'minor',
      mode: 'auto_minor',
      automatic: true,
    };
    const result = statusText(u as UpdateView, window, securityDays);
    expect(result.text).toBe('Update available');
    expect(result.note).toBe('applied in the next window 03:00–05:00');
    expect(result.tone).toBe('muted');
  });

  it('returns "Held: major update" for a held major on auto_minor mode', () => {
    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'available',
      kind: 'major',
      mode: 'auto_minor',
      automatic: false,
    };
    const result = statusText(u as UpdateView, window, securityDays);
    expect(result.text).toBe('Held: major update');
    expect(result.note).toBe('waits for you: its mode applies patch + minor only');
    expect(result.tone).toBe('warn');
  });

  it('returns note about overdue security update', () => {
    // 9 days ago
    const sinceDaysAgo = new Date();
    sinceDaysAgo.setDate(sinceDaysAgo.getDate() - 9);

    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'available',
      kind: 'patch',
      mode: 'manual',
      security: {
        advisories: ['CVE-2024-1234'],
        overdue: true,
        since: sinceDaysAgo.toISOString(),
      },
    };
    const result = statusText(u as UpdateView, window, securityDays);
    expect(result.text).toBe('Update available');
    expect(result.note).toContain('held 9 days, past the 7-day security delay');
    expect(result.tone).toBe('danger');
  });

  it('returns "Paused: the last update failed" for failed status', () => {
    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'failed',
      kind: 'minor',
      mode: 'auto_minor',
    };
    const result = statusText(u as UpdateView, window, securityDays);
    expect(result.text).toBe('Paused: the last update failed');
    expect(result.tone).toBe('danger');
  });

  it('returns "Database upgrade first" for database status', () => {
    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'database',
      kind: 'major',
      mode: 'auto_minor',
    };
    const result = statusText(u as UpdateView, window, securityDays);
    expect(result.text).toBe('Database upgrade first');
    expect(result.tone).toBe('warn');
  });

  it('returns note for held mail provider', () => {
    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'mail',
      kind: 'minor',
      mode: 'manual',
      mail_held: true,
    };
    const result = statusText(u as UpdateView, window, securityDays);
    expect(result.text).toBe('Update available');
    expect(result.note).toBe('confirmed on its Mail tab, with a fresh sign-in');
    expect(result.tone).toBe('accent');
  });
});

describe('rowAction', () => {
  it('returns progress when updating', () => {
    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'available',
      updating: {
        op_id: '123',
        step: '',
        index: 1,
        total: 3,
        started_at: '',
        steps: [],
        stoppable: true,
      },
    };
    expect(rowAction(u as UpdateView, false)).toEqual({ kind: 'progress' });
  });

  it('returns wait when batch is running and status is available', () => {
    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'available',
      kind: 'minor',
    };
    expect(rowAction(u as UpdateView, true)).toEqual({ kind: 'wait' });
  });

  it('returns mail for a held mail provider', () => {
    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'mail',
      mail_held: true,
    };
    expect(rowAction(u as UpdateView, false)).toEqual({ kind: 'mail' });
    // While a batch runs it waits too (batch.html's Other apps).
    expect(rowAction(u as UpdateView, true)).toEqual({ kind: 'wait' });
  });

  it('returns review for failed status', () => {
    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'failed',
    };
    expect(rowAction(u as UpdateView, false)).toEqual({ kind: 'review' });
  });

  it('returns database for database status', () => {
    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'database',
    };
    expect(rowAction(u as UpdateView, false)).toEqual({ kind: 'database' });
  });

  it('returns update for available status', () => {
    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'available',
      kind: 'minor',
    };
    expect(rowAction(u as UpdateView, false)).toEqual({ kind: 'update' });
  });

  it('returns none for current status', () => {
    const u: Partial<UpdateView> = {
      instance: 'test',
      status: 'current',
    };
    expect(rowAction(u as UpdateView, false)).toEqual({ kind: 'none' });
  });
});

describe('batchCandidates', () => {
  const instances: Partial<UpdateView>[] = [
    { instance: 'patch-available', status: 'available', kind: 'patch' },
    { instance: 'minor-available', status: 'available', kind: 'minor' },
    { instance: 'major-available', status: 'available', kind: 'major' },
    { instance: 'failed-minor', status: 'failed', kind: 'minor' },
    {
      instance: 'updating-patch',
      status: 'available',
      kind: 'patch',
      updating: {
        op_id: '1',
        step: '',
        index: 1,
        total: 3,
        started_at: '',
        steps: [],
        stoppable: true,
      },
    },
    { instance: 'database', status: 'database', kind: 'major' },
    { instance: 'mail', status: 'mail', kind: 'minor', mail_held: true },
    { instance: 'current', status: 'current', kind: 'patch' },
  ];

  const list: Partial<UpdatesList> = {
    instances: instances as UpdateView[],
  };

  it('includes patch and minor, excludes majors for "minor"', () => {
    const result = batchCandidates(list as UpdatesList, 'minor');
    expect(result.map((u) => u.instance)).toEqual(['patch-available', 'minor-available']);
  });

  it('includes patch, minor and major for "major"', () => {
    const result = batchCandidates(list as UpdatesList, 'major');
    expect(result.map((u) => u.instance)).toEqual(['patch-available', 'minor-available', 'major-available']);
  });

  it('excludes failed, updating, database and mail statuses', () => {
    const result = batchCandidates(list as UpdatesList, 'major');
    expect(result.map((u) => u.instance)).not.toContain('failed-minor');
    expect(result.map((u) => u.instance)).not.toContain('updating-patch');
    expect(result.map((u) => u.instance)).not.toContain('database');
    expect(result.map((u) => u.instance)).not.toContain('mail');
  });

  it('an available row without a kind ranks 0, as on the server (Change("").Rank())', () => {
    const l = { instances: [{ instance: 'no-kind', status: 'available' }] } as UpdatesList;
    expect(batchCandidates(l, 'minor').map((u) => u.instance)).toEqual(['no-kind']);
    expect(batchCandidates(l, 'major').map((u) => u.instance)).toEqual(['no-kind']);
  });
});

describe('headerStatus', () => {
  // Set TZ for consistent time formatting
  const originalTZ = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'UTC';
  });
  afterAll(() => {
    process.env.TZ = originalTZ;
  });

  const list: Partial<UpdatesList> = {
    instances: [
      { instance: 'app1', status: 'available', kind: 'patch' },
      { instance: 'app2', status: 'available', kind: 'minor' },
      { instance: 'app3', status: 'available', kind: 'minor' },
      { instance: 'app4', status: 'available', kind: 'minor' },
      { instance: 'app5', status: 'available', kind: 'major' },
      { instance: 'app6', status: 'available', kind: 'major' },
      { instance: 'app7', status: 'failed', kind: 'minor' },
    ] as UpdateView[],
    databases: [{ instance: 'wikijs', service: 'db', state: 'pending' } as any],
    last_sync: {
      trigger: 'startup',
      running: false,
      started_at: '2026-12-21T14:02:00Z',
      finished_at: '2026-12-21T14:02:05Z',
      started_unix: 0,
      ok: true,
      sources: [],
    },
    window: { start: '03:00', end: '05:00' },
  };

  it('returns desktop status line', () => {
    const now = new Date('2026-12-21T14:30:00Z');
    const result = headerStatus(list as UpdatesList, now, false);
    expect(result).toBe(
      '7 apps wait for an update (2 major) · 1 database upgrade · templates checked today 14:02 · maintenance window 03:00–05:00 server time'
    );
  });

  it('returns phone status line', () => {
    const now = new Date('2026-12-21T14:30:00Z');
    const result = headerStatus(list as UpdatesList, now, true);
    expect(result).toBe('7 apps wait (2 major) · 1 database upgrade · checked 14:02 · window 03:00–05:00');
  });

  it('shows date when not today (phone line)', () => {
    const notTodayList = {
      ...list,
      last_sync: {
        ...list.last_sync,
        finished_at: '2026-12-18T10:30:00Z', // Different day
      },
    };
    const now = new Date('2026-12-21T14:30:00Z');
    const result = headerStatus(notTodayList as UpdatesList, now, true);
    expect(result).toContain('checked Dec 18 10:30');
  });

  it('returns running status when batch is running', () => {
    const runningList = {
      ...list,
      batch: {
        op: 'update_batch',
        at: '2026-12-21T14:00:00Z',
        ok: false,
        running: true,
        actor: 'admin@example.org',
        steps: [
          { key: 'app1', label: 'app1', state: 'done', outcome: 'updated' },
          { key: 'app2', label: 'app2', state: 'done', outcome: 'failed' },
          { key: 'app3', label: 'app3', state: 'done', outcome: 'updated' },
          { key: 'app4', label: 'app4', state: 'running' },
          { key: 'app5', label: 'app5', state: 'waiting' },
          { key: 'app6', label: 'app6', state: 'waiting' },
          { key: 'app7', label: 'app7', state: 'waiting' },
        ],
      } as any,
    };
    const now = new Date('2026-12-21T14:30:00Z');
    const result = headerStatus(runningList as UpdatesList, now, false);
    expect(result).toBe('Update all is running · 3 of 7 apps done · templates checked today 14:02');
  });

  it('returns "Maintenance window updates is running" when no actor', () => {
    const runningList = {
      ...list,
      batch: {
        op: 'update_batch',
        at: '2026-12-21T03:00:00Z',
        ok: false,
        running: true,
        steps: [
          { key: 'app1', label: 'app1', state: 'done' },
          { key: 'app2', label: 'app2', state: 'running' },
        ],
      } as any,
    };
    const now = new Date('2026-12-21T03:30:00Z');
    const result = headerStatus(runningList as UpdatesList, now, false);
    expect(result).toContain('Maintenance window updates is running');
  });

  it('returns "Upgrade all databases is running" for db_upgrade_batch', () => {
    const runningList = {
      ...list,
      batch: {
        op: 'db_upgrade_batch',
        at: '2026-12-21T14:00:00Z',
        ok: false,
        running: true,
        actor: 'admin@example.org',
        steps: [
          { key: 'db1', label: 'db1', state: 'done' },
          { key: 'db2', label: 'db2', state: 'running' },
        ],
      } as any,
    };
    const now = new Date('2026-12-21T14:30:00Z');
    const result = headerStatus(runningList as UpdatesList, now, false);
    expect(result).toContain('Upgrade all databases is running');
  });

  it('running batch with null last_sync has no trailing separator', () => {
    const runningList = {
      ...list,
      batch: {
        op: 'update_batch',
        at: '2026-12-21T14:00:00Z',
        ok: false,
        running: true,
        actor: 'admin@example.org',
        steps: [
          { key: 'app1', label: 'app1', state: 'done', outcome: 'updated' },
          { key: 'app2', label: 'app2', state: 'pending' },
        ],
      } as any,
      last_sync: null,
    };
    const now = new Date('2026-12-21T14:30:00Z');
    const result = headerStatus(runningList as UpdatesList, now, false);
    expect(result).toBe('Update all is running · 1 of 2 apps done');
    expect(result).not.toMatch(/ · $/);
  });

  it('handles null last_sync without empty parts', () => {
    const listNoSync = {
      ...list,
      last_sync: null,
    };
    const now = new Date('2026-12-21T14:30:00Z');
    const result = headerStatus(listNoSync as UpdatesList, now, false);
    expect(result).toBe('7 apps wait for an update (2 major) · 1 database upgrade · maintenance window 03:00–05:00 server time');
    expect(result).not.toContain('· ·');
    expect(result).not.toMatch(/ · $/);
  });

  it('shows date when last_sync is not today', () => {
    const listOldSync = {
      ...list,
      last_sync: {
        ...list.last_sync!,
        finished_at: '2026-12-19T10:30:00Z',
      },
    };
    const now = new Date('2026-12-21T14:30:00Z');
    const result = headerStatus(listOldSync as UpdatesList, now, false);
    expect(result).toContain('templates checked Dec 19 10:30');
  });
});

describe('elapsed', () => {
  it('returns seconds when less than a minute', () => {
    const from = new Date('2026-12-21T14:00:00Z').toISOString();
    const now = new Date('2026-12-21T14:00:45Z');
    expect(elapsed(from, now)).toBe('45s');
  });

  it('returns minutes and seconds when less than an hour', () => {
    const from = new Date('2026-12-21T14:00:00Z').toISOString();
    const now = new Date('2026-12-21T14:03:05Z');
    expect(elapsed(from, now)).toBe('3m 05s');
  });

  it('returns hours and minutes when an hour or more', () => {
    const from = new Date('2026-12-21T14:00:00Z').toISOString();
    const now = new Date('2026-12-21T15:02:00Z');
    expect(elapsed(from, now)).toBe('1h 02m');
  });
});

describe('plural', () => {
  it('returns singular form', () => {
    expect(plural(1, 'app')).toBe('1 app');
  });

  it('returns plural form', () => {
    expect(plural(2, 'app')).toBe('2 apps');
  });

  it('returns plural form for zero', () => {
    expect(plural(0, 'app')).toBe('0 apps');
  });
});

describe('format: the shared clock, hrefs and pending rule', () => {
  it('opClock is clockOf in words', () => {
    const now = new Date(2026, 11, 22, 9, 0);
    const today = new Date(2026, 11, 22, 14, 5).toISOString();
    const other = new Date(2026, 11, 21, 3, 2).toISOString();
    expect(clockOf(today, now)).toEqual({ time: '14:05', today: true, date: 'Dec 22' });
    expect(opClock(today, now)).toBe('14:05');
    expect(opClock(other, now)).toBe('Dec 21 03:02');
    expect(opClock(undefined, now)).toBe('');
  });

  it('instanceHref encodes the id and names the tab', () => {
    expect(instanceHref('a b')).toBe('/apps/instance/?id=a%20b');
    expect(instanceHref('immich', 'database')).toBe('/apps/instance/?id=immich&tab=database');
  });

  it('isPending: available, database, failed, or a held mail provider', () => {
    const u = (status: string, mail_held?: boolean) => ({ instance: 'x', status, mail_held }) as unknown as UpdateView;
    expect(['available', 'database', 'failed'].map((s) => isPending(u(s)))).toEqual([true, true, true]);
    expect(isPending(u('mail', true))).toBe(true);
    expect(isPending(u('mail', false))).toBe(false);
    expect(isPending(u('current'))).toBe(false);
  });
});

describe('engineLabel', () => {
  it('names the engines as the old UI did, and passes others through', () => {
    expect(engineLabel('postgres')).toBe('PostgreSQL');
    expect(engineLabel('mariadb')).toBe('MariaDB');
    expect(engineLabel('mongo')).toBe('MongoDB');
    expect(engineLabel('cockroach')).toBe('cockroach');
  });
});

describe('statusNoteParts and cardMetaParts', () => {
  const now = new Date(2026, 11, 22, 14, 0);
  const list = (over: Partial<UpdatesList> = {}): UpdatesList => ({
    window: { start: '03:00', end: '05:00' },
    security_days: 7,
    last_sync: null,
    instances: [],
    counts: {},
    databases: [{ instance: 'wikijs', service: 'db', engine: 'postgres', from: '16', to: '18', state: 'kept' }],
    ...over,
  });
  const failed = (at: Date, opId?: string) =>
    ({
      instance: 'gitea',
      status: 'failed',
      failed: { at: at.toISOString(), error: 'not healthy', op_id: opId },
    }) as UpdateView;
  const database = (dbs: UpdateView['databases']) => ({ instance: 'wikijs', status: 'database', databases: dbs }) as UpdateView;

  it('a failed row: rolled back today HH:MM · why (the failed op), on the browser clock', () => {
    const u = failed(new Date(2026, 11, 22, 3, 12), 'f00d');
    expect(statusNoteParts(u, list(), now)).toEqual(['rolled back today ', { mono: '03:12' }, ' · ', { why: 'f00d' }]);
    expect(cardMetaParts(u, list(), now)).toEqual([
      'Paused: the last update failed and was rolled back (',
      { mono: '03:12' },
      ')',
    ]);
  });

  it('a failed row on another day: the short date; no op id: no why', () => {
    const u = failed(new Date(2026, 11, 20, 23, 5));
    expect(statusNoteParts(u, list(), now)).toEqual(['rolled back Dec 20 ', { mono: '23:05' }]);
    expect(cardMetaParts(u, list(), now)).toEqual([
      'Paused: the last update failed and was rolled back (Dec 20 ',
      { mono: '23:05' },
      ')',
    ]);
  });

  it('a database row: the app update waits for <db> <engine> from → to', () => {
    const u = database([{ service: 'db', from: '16', to: '18' }]);
    expect(statusNoteParts(u, list(), now)).toEqual(['the app update waits for ', { mono: 'db' }, ' PostgreSQL 16 → 18']);
    expect(cardMetaParts(u, list(), now)).toEqual(['Database upgrade first: ', { mono: 'db' }, ' PostgreSQL 16 → 18']);
  });

  it('several databases are joined; an unlisted engine is left out', () => {
    const u = database([
      { service: 'db', from: '16', to: '18' },
      { service: 'cache', from: '10', to: '11' },
    ]);
    expect(statusNoteParts(u, list(), now)).toEqual([
      'the app update waits for ',
      { mono: 'db' },
      ' PostgreSQL 16 → 18',
      ', ',
      { mono: 'cache' },
      ' 10 → 11',
    ]);
  });

  it('other rows, or no structured data: undefined (statusText applies)', () => {
    expect(statusNoteParts(database([]), list(), now)).toBeUndefined();
    expect(cardMetaParts({ instance: 'gitea', status: 'failed' } as UpdateView, list(), now)).toBeUndefined();
    expect(statusNoteParts({ instance: 'x', status: 'available' } as UpdateView, list(), now)).toBeUndefined();
  });
});
