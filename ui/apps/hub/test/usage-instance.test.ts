import { describe, it, expect } from 'vitest';
import {
  ageText,
  containerRows,
  fmtBytes,
  isStale,
  storageRows,
  storageTotal,
  usageCards,
} from '../lib/usage/instance';
import { USAGE_NOW, familyHost, familyUsage, hoursAgo, item, sample } from './fixtures/usage';

const GiB = 1024 ** 3;

describe('lib/usage/instance', () => {
  it('cards words', () => {
    const [cpu, mem, disk] = usageCards(familyUsage, familyHost, USAGE_NOW);
    expect(cpu).toMatchObject({ key: 'cpu', title: 'CPU', value: '7 %', detail: 'of 4 cores' });
    expect(mem).toMatchObject({ key: 'memory', title: 'Memory', value: '1.9 GiB', detail: 'limit 2.3 GiB · 82 % of it' });
    expect(disk).toMatchObject({ key: 'disk', title: 'Disk', value: '213 GiB', detail: 'measured 3 h ago', stale: false });

    // No host: the cores themselves; a CPU limit is what the share is of.
    const noHost = usageCards(familyUsage, undefined, USAGE_NOW)[0]!;
    expect(noHost).toMatchObject({ value: '0.28 CPU', detail: '' });
    const limited = { ...familyUsage, totals: sample({ cpu_cores: 1, cpu_limit_cores: 2, mem_bytes: GiB, mem_limit_bytes: 0 }) };
    const [lc, lm] = usageCards(limited, familyHost, USAGE_NOW);
    expect(lc).toMatchObject({ value: '50 %', detail: 'of its limit, 2 cores' });
    expect(lm).toMatchObject({ value: '1.0 GiB', detail: 'no limit' });
    // A total with a member not measured is a lower bound; a null figure is "not measured".
    const partial = { ...familyUsage, partial: true, totals: sample({ mem_bytes: GiB, mem_limit_bytes: null }) };
    const [pc, pm] = usageCards(partial, familyHost, USAGE_NOW);
    expect(pc).toMatchObject({ value: 'not measured' });
    expect(pm).toMatchObject({ value: '≥ 1.0 GiB', detail: 'partly unlimited' });
    // No storage yet.
    const none = usageCards({ ...familyUsage, storage: undefined }, familyHost, USAGE_NOW)[2]!;
    expect(none).toMatchObject({ value: 'not measured', detail: 'not measured yet' });
  });

  it('storage rows: shared not in total, not measured, stale dimmed with words', () => {
    const items = [
      ...familyUsage.storage!.items,
      item('volume', 'pc-nextcloud-family_old', 2 * GiB, { measured_at: hoursAgo(50) }),
      item('volume', 'pc-nextcloud-family_cache', null, { error: 'not measured: permission denied' }),
      item('bind', '/srv/media', 3 * GiB, { shared_with: ['jellyfin', 'immich'], in_total: false }),
    ];
    const rows = storageRows({ ...familyUsage, storage: { ...familyUsage.storage!, items } }, USAGE_NOW);
    const by = (what: string) => rows.find((r) => r.what === what)!;

    expect(by('pc-nextcloud-family_data')).toEqual({
      kind: 'volume',
      what: 'pc-nextcloud-family_data',
      mono: true,
      size: '201 GiB',
      note: 'measured 3 h ago',
      dim: false,
      inTotal: true,
    });
    expect(by('pc-nextcloud-family_db')).toMatchObject({ size: '11.8 GiB', note: 'measured 3 h ago', inTotal: true });
    expect(by('/srv/photos')).toMatchObject({
      kind: 'shared folder',
      size: '≥ 1.2 TiB',
      note: 'stopped after 2 min · shared, not in total',
      inTotal: false,
    });
    expect(by('app')).toMatchObject({ kind: 'writable layer', size: '412 MiB', note: 'measured 3 h ago' });
    expect(by('nextcloud:30-apache')).toMatchObject({ kind: 'image', size: '1.3 GiB', note: 'shared, not in total', inTotal: false });
    expect(by('Hub-managed files')).toMatchObject({
      kind: 'Hub-managed files',
      mono: false,
      size: '',
      note: 'not measured (small, written by the Hub)',
      dim: false,
      inTotal: false,
    });
    // More than 48 h old: dimmed, and its age in words.
    expect(by('pc-nextcloud-family_old')).toMatchObject({ dim: true, age: 'measured 50 h ago', note: 'measured 50 h ago' });
    expect(by('pc-nextcloud-family_data').age).toBeUndefined();
    // Unmeasured: the reason in words.
    expect(by('pc-nextcloud-family_cache')).toMatchObject({ size: '', note: 'not measured (permission denied)', dim: false });
    // Shared with other apps: named, never in the total (even when the API says it is).
    expect(by('/srv/media')).toMatchObject({ kind: 'host path', note: 'measured 3 h ago · shared with jellyfin, immich, not in total', inTotal: false });
    const leaky = storageRows(
      { ...familyUsage, storage: { ...familyUsage.storage!, items: [item('folder', '/srv/x', GiB, { in_total: true })] } },
      USAGE_NOW
    );
    expect(leaky[0]!.inTotal).toBe(false);
  });

  it('totals skip shared items', () => {
    const t = storageTotal(familyUsage);
    // data + db + layer; never the folder, the image or the Hub's files.
    expect(t.bytes).toBe(201 * GiB + 11.8 * GiB + 412 * 1024 ** 2);
    expect(t.partial).toBe(false);
    // Items the API marks in_total that are shared still stay out.
    const st = {
      ...familyUsage.storage!,
      items: [
        item('volume', 'v', GiB),
        item('folder', '/srv/f', 5 * GiB, { in_total: true }),
        item('bind', '/srv/b', 7 * GiB, { in_total: true, shared_with: ['other'] }),
        item('image', 'img', 9 * GiB, { in_total: true }),
      ],
    };
    expect(storageTotal({ ...familyUsage, storage: st }).bytes).toBe(GiB);
    // An item in the total not measured: a lower bound.
    const missing = { ...st, items: [item('volume', 'v', GiB), item('volume', 'w', null)] };
    const m = storageTotal({ ...familyUsage, storage: missing });
    expect(m).toMatchObject({ bytes: GiB, partial: true });
    expect(usageCards({ ...familyUsage, storage: missing }, familyHost, USAGE_NOW)[2]!.value).toBe('≥ 1.0 GiB');
    // The oldest figure in the total dims the Disk card.
    const old = { ...st, items: [item('volume', 'v', GiB, { measured_at: hoursAgo(60) }), item('volume', 'w', GiB)] };
    expect(usageCards({ ...familyUsage, storage: old }, familyHost, USAGE_NOW)[2]).toMatchObject({
      detail: 'measured 60 h ago',
      stale: true,
    });
  });

  it('containers: share of the host, stopped and done jobs', () => {
    const rows = containerRows(
      {
        ...familyUsage,
        containers: [
          ...familyUsage.containers,
          { ...familyUsage.containers[0]!, service: 'cron', state: 'exited', job: true, job_state: 'done' },
          { ...familyUsage.containers[0]!, service: 'app', number: 2, oom_killed: true, error: 'stats unreadable' },
        ],
      },
      familyHost
    );
    expect(rows.slice(0, 4).map((r) => [r.name, r.cpu, r.memory])).toEqual([
      ['app.1', '4.1 %', '820 MiB'],
      ['db', '1.8 %', '610 MiB'],
      ['office', '0.9 %', '402 MiB'],
      ['redis', '0.2 %', '41.0 MiB'],
    ]);
    expect(rows[4]).toMatchObject({ name: 'cron', state: 'setup job done', cpu: '—', memory: '—', dim: true });
    expect(rows[5]).toMatchObject({ name: 'app.2', state: '', notes: ['stats unreadable', 'OOM killed'] });
  });

  it('formats: binary sizes, ages, 48 h', () => {
    expect(fmtBytes(null)).toBe('not measured');
    expect(fmtBytes(512)).toBe('512 B');
    expect(fmtBytes(1536)).toBe('1.5 KiB');
    expect(fmtBytes(201 * GiB)).toBe('201 GiB');
    expect(ageText(hoursAgo(3), USAGE_NOW)).toBe('3 h ago');
    expect(ageText(hoursAgo(0.01), USAGE_NOW)).toBe('36 s ago');
    expect(ageText(hoursAgo(0.5), USAGE_NOW)).toBe('30 min ago');
    expect(ageText(hoursAgo(24 * 9), USAGE_NOW)).toBe('9 days ago');
    expect(ageText(null, USAGE_NOW)).toBe('never');
    expect(isStale(hoursAgo(48), USAGE_NOW)).toBe(false);
    expect(isStale(hoursAgo(48.1), USAGE_NOW)).toBe(true);
    expect(isStale(null, USAGE_NOW)).toBe(false);
  });

  it('not measured reads once from why (TestUsageJSNotMeasuredOnce)', () => {
    // The old code stripped "not measured: " from error; the new code reads why directly.
    const items = [
      item('volume', 'v1', null, { error: 'not measured: permission denied', why: 'permission denied' }),
      item('volume', 'v2', null, { error: 'not measured: not measured: timeout', why: 'timeout' }),
    ];
    const rows = storageRows({ ...familyUsage, storage: { ...familyUsage.storage!, items } }, USAGE_NOW);
    expect(rows[0]!.note).toBe('not measured (permission denied)');
    expect(rows[1]!.note).toBe('not measured (timeout)');
    // No duplication of "not measured" prefix.
    expect(rows[0]!.note).not.toContain('not measured: not measured');
    expect(rows[1]!.note).not.toContain('not measured: not measured');
  });
});
