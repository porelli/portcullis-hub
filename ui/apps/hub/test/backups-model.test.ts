import { describe, it, expect } from 'vitest';
import type { BackupEntry, CoreBackupStatus } from '@portcullis/api';
import {
  REASONS,
  REASON_WORDS,
  reasonWord,
  IN_CORE,
  PAGE_SIZE,
  binarySize,
  fmtSize,
  fmtDur,
  schedText,
  filtered,
  totals,
  totalLine,
  headerStatus,
  instanceOptions,
  filterSummary,
  lastSize,
  expectWords,
  type Filters,
} from '../lib/backups/model';

const GiB = 1024 ** 3;

function entry(over: Partial<BackupEntry>): BackupEntry {
  return {
    archive: 'a/20261222T013000Z.tar',
    instance: 'a',
    template: 'nextcloud',
    created_at: '2026-12-22T01:30:00Z',
    reason: 'manual',
    size: 0,
    instance_exists: true,
    in_core: 'local',
    ...over,
  };
}

const f = (over: Partial<Filters> = {}): Filters => ({ instance: '', reasons: new Set(), deleted: false, ...over });

describe('backups model', () => {
  it('filtered by instance, reasons and deleted', () => {
    // TestBackupsFilters (internal/httpapi/webui_backups_test.go), case for case.
    const L = [
      entry({ archive: 'a/1.tar', instance: 'a', reason: 'manual', instance_exists: true }),
      entry({ archive: 'a/2.tar', instance: 'a', reason: 'update', instance_exists: true }),
      entry({ archive: 'b/1.tar', instance: 'b', reason: 'delete', instance_exists: false }),
      entry({ archive: 'c/1.tar', instance: 'c', reason: 'scheduled', instance_exists: true }),
    ];
    const ids = (l: BackupEntry[]) => l.map((b) => b.archive).join(' ');
    expect(ids(filtered(L, f()))).toBe('a/1.tar a/2.tar b/1.tar c/1.tar');
    expect(ids(filtered(L, f({ instance: 'a' })))).toBe('a/1.tar a/2.tar');
    expect(ids(filtered(L, f({ reasons: new Set(['update', 'delete']) })))).toBe('a/2.tar b/1.tar');
    expect(ids(filtered(L, f({ deleted: true })))).toBe('b/1.tar');
    expect(ids(filtered(L, f({ instance: 'a', reasons: new Set(['delete']) })))).toBe('');
  });

  it('reason words and schedText', () => {
    expect(REASONS).toEqual(['manual', 'scheduled', 'update', 'db_upgrade', 'delete', 'restore', 'move', 'core']);
    expect(REASONS.map((r) => REASON_WORDS[r])).toEqual([
      'manual',
      'scheduled',
      'before update',
      'before DB upgrade',
      'before delete',
      'before restore',
      'move',
      'core',
    ]);
    expect(reasonWord('update')).toBe('before update');
    expect(reasonWord('something_new')).toBe('something_new');
    expect(schedText({ mode: 'daily', hour: 3, weekday: 0 })).toBe('daily at 03:00');
    expect(schedText({ mode: 'weekly', hour: 4, weekday: 0 })).toBe('weekly on Sunday at 04:00');
    expect(schedText({ mode: 'weekly', hour: 23, weekday: 6 })).toBe('weekly on Saturday at 23:00');
    expect(schedText({ mode: 'off', hour: 3, weekday: 0 })).toBe('off');
  });

  it('in-core badges carry their word', () => {
    expect(IN_CORE).toEqual({
      offsite: { word: 'offsite', variant: 'success' },
      local: { word: 'local', variant: 'info' },
      not_yet: { word: 'not yet', variant: 'warn' },
      unknown: { word: 'unknown', variant: 'secondary' },
    });
    expect(PAGE_SIZE).toBe(8);
  });

  it('sizes and durations as the old helpers', () => {
    expect(fmtSize).toBe(binarySize);
    expect(fmtSize(512)).toBe('512 B');
    expect(fmtSize(1536)).toBe('1.5 KiB');
    expect(fmtSize(38.2 * GiB)).toBe('38.2 GiB');
    expect(fmtSize(2 * 1024 ** 4)).toBe('2.0 TiB');
    expect(fmtSize(-1)).toBe('');
    expect(fmtDur(45)).toBe('45 s');
    expect(fmtDur(300)).toBe('5 min');
    expect(fmtDur(7200)).toBe('2.0 h');
    expect(fmtDur(-1)).toBe('');
    expect(fmtDur(null)).toBe('');
  });

  it('totals and the total line', () => {
    const rows = [
      entry({ archive: 'a/1.tar', instance: 'a', size: GiB }),
      entry({ archive: 'a/2.tar', instance: 'a', size: GiB }),
      entry({ archive: 'b/1.tar', instance: 'b', size: -1 }),
    ];
    const t = totals(rows);
    expect(t).toEqual({ archives: 3, bytes: 2 * GiB, instances: 2 });
    expect(totalLine(t)).toBe('3 archives · 2.0 GiB · 2 instances');
    expect(totalLine({ archives: 1, bytes: 512, instances: 1 })).toBe('1 archive · 512 B · 1 instance');
  });

  it('header status desktop and phone', () => {
    const now = Date.UTC(2026, 11, 22, 12, 0, 0);
    const ago = (h: number) => new Date(now - h * 3600000).toISOString();
    const core: CoreBackupStatus = {
      source: 'textfile',
      local: { last_success: ago(9), duration_s: 60, size: 2048, stale: false },
      offsite: { last_success: ago(48), duration_s: 300, size: 99, stale: true },
      destination: true,
      config_reported: true,
      next_run: ago(-15),
      config_at: ago(1),
      error: '',
      stale: true,
      overdue: false,
    };
    const t = { archives: 14, bytes: 38.2 * GiB, instances: 6 };
    expect(headerStatus(t, core, now, false)).toBe(
      '14 archives · 38.2 GiB · 6 instances · core: local 9 hours ago, offsite 2 days ago'
    );
    expect(headerStatus(t, core, now, true)).toBe('14 archives · 38.2 GiB · core: local 9 hours ago, offsite 2 days ago');
    // A core it can't read.
    expect(headerStatus(t, null, now, false)).toBe("14 archives · 38.2 GiB · 6 instances · core: can't be read");
    expect(headerStatus(t, { ...core, error: 'permission denied' }, now, true)).toBe(
      "14 archives · 38.2 GiB · core: can't be read"
    );
    expect(headerStatus(t, { ...core, source: 'none', local: null, offsite: null }, now, true)).toBe(
      "14 archives · 38.2 GiB · core: can't be read"
    );
    // Kubernetes records no local run.
    expect(headerStatus(t, { ...core, source: 'kubernetes', local: null }, now, true)).toBe(
      '14 archives · 38.2 GiB · core: offsite 2 days ago'
    );
    expect(headerStatus(t, { ...core, local: null, offsite: null }, now, true)).toBe(
      '14 archives · 38.2 GiB · core: no backup recorded'
    );
    // Still loading: no core words yet.
    expect(headerStatus(t, undefined, now, false)).toBe('14 archives · 38.2 GiB · 6 instances');
  });

  it('unknown instance filter is listed first', () => {
    const L = [
      entry({ archive: 'c/1.tar', instance: 'c' }),
      entry({ archive: 'b/1.tar', instance: 'b', instance_exists: false }),
      entry({ archive: 'a/1.tar', instance: 'a' }),
      entry({ archive: 'b/2.tar', instance: 'b', instance_exists: false }),
    ];
    expect(instanceOptions(L, 'zzz')).toEqual([
      { value: 'zzz', label: 'zzz' },
      { value: 'a', label: 'a' },
      { value: 'b', label: 'b (deleted)' },
      { value: 'c', label: 'c' },
    ]);
    expect(instanceOptions(L, 'b').map((o) => o.value)).toEqual(['a', 'b', 'c']);
    expect(instanceOptions(L, '').map((o) => o.value)).toEqual(['a', 'b', 'c']);
  });

  it('filter summary', () => {
    expect(filterSummary(f({ reasons: new Set(['restore']), deleted: true }))).toBe(
      'Reason: before restore · Deleted instances only'
    );
    expect(filterSummary(f({ instance: 'a', reasons: new Set(['delete', 'update']) }))).toBe(
      'Instance: a · Reason: before update, before delete'
    );
    expect(filterSummary(f())).toBe('');
  });

  it("lastSize is the newest archive's", () => {
    const L = [
      entry({ archive: 'a/1.tar', instance: 'a', created_at: '2026-12-20T01:00:00Z', size: 1 }),
      entry({ archive: 'a/3.tar', instance: 'a', created_at: '2026-12-22T01:00:00Z', size: 3 }),
      entry({ archive: 'a/2.tar', instance: 'a', created_at: '2026-12-21T01:00:00Z', size: 2 }),
      entry({ archive: 'b/1.tar', instance: 'b', created_at: '2026-12-23T01:00:00Z', size: 9 }),
    ];
    expect(lastSize(L, 'a')).toBe(3);
    expect(lastSize(L, 'nope')).toBeUndefined();
  });

  it('expectWords thresholds', () => {
    expect(expectWords(2.4 * GiB)).toBe('expect a minute or two');
    expect(expectWords(GiB - 1)).toBe('expect under a minute');
    expect(expectWords(GiB)).toBe('expect a minute or two');
    expect(expectWords(10 * GiB - 1)).toBe('expect a minute or two');
    expect(expectWords(10 * GiB)).toBe('expect several minutes');
  });
});
