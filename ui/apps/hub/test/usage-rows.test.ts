/**
 * Plan 5 Task 9: Usage row helpers (ported from web/usage.js).
 * Memory bars, CPU cells, sorting, container filtering.
 */
import { describe, it, expect } from 'vitest';
import type { UsageView } from '@portcullis/api';
import { memBar, cpuCell, appRows, containerRows, stateText, doneJob } from '../lib/usage/rows';
import { USAGE_NOW, familyHost, familyUsage, sample, ctr } from './fixtures/usage';

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

describe('lib/usage/rows', () => {
  it('memory bars amber at 80, red at 90, grey with no limit', () => {
    // ~49 % of limit: ok (500 MiB is ~48.8% of 1 GiB)
    const ok = memBar(sample({ mem_bytes: 500 * MiB, mem_limit_bytes: 1 * GiB }), familyHost);
    expect(ok.tone).toBe('ok');
    expect(ok.pct).toBeGreaterThan(48);
    expect(ok.pct).toBeLessThan(50);
    // ~83 % of limit: warn
    const warn = memBar(sample({ mem_bytes: 850 * MiB, mem_limit_bytes: 1 * GiB }), familyHost);
    expect(warn.tone).toBe('warn');
    expect(warn.pct).toBeGreaterThan(80);
    expect(warn.pct).toBeLessThan(90);
    // ~93 % of limit: bad
    const bad = memBar(sample({ mem_bytes: 950 * MiB, mem_limit_bytes: 1 * GiB }), familyHost);
    expect(bad.tone).toBe('bad');
    expect(bad.pct).toBeGreaterThan(90);
    // No limit: grey (none)
    const none = memBar(sample({ mem_bytes: 500 * MiB, mem_limit_bytes: 0 }), familyHost);
    expect(none).toMatchObject({ tone: 'none' });
    expect(none.tail).toContain('no limit');
    // Partly unlimited
    const partly = memBar(sample({ mem_bytes: 500 * MiB, mem_limit_bytes: null }), familyHost);
    expect(partly.tail).toContain('partly unlimited');
  });

  it('cpu cell', () => {
    const c = cpuCell(sample({ cpu_cores: 0.28 }), familyHost, false);
    expect(c).toHaveProperty('value');
    expect(c.value).toMatchObject({ text: '0.28 CPU', nm: false });
  });

  it('sort keys and container filter', () => {
    const view: Partial<UsageView> = {
      hosts: { primary: familyHost },
      apps: [
        { instance: 'app1', name: 'App 1', template: 't1', status: 'running', server: 'primary', jobs_done: 0, jobs_failed: 0, totals: sample({ cpu_cores: 2, mem_bytes: 2 * GiB }), containers: [], partial: false },
        { instance: 'app2', name: 'App 2', template: 't2', status: 'running', server: 'primary', jobs_done: 0, jobs_failed: 0, totals: sample({ cpu_cores: 1, mem_bytes: 1 * GiB }), containers: [], partial: false },
      ],
      unknown_projects: [],
      core: { instance: 'core', template: 'core', name: 'Core', status: 'running', server: 'primary', jobs_done: 0, jobs_failed: 0, totals: sample({ cpu_cores: 0.5, mem_bytes: 512 * MiB }), containers: [], partial: false },
      not_shown: 0,
      over_limit: 0,
      sampled_at: USAGE_NOW.toISOString(),
      stale: false,
    };
    const rows = appRows(view as UsageView, 'mem', 'desc');
    expect(rows.map((r) => r.name)).toEqual(['App 1', 'App 2', 'Portcullis core']);
    const asc = appRows(view as UsageView, 'name', 'asc');
    expect(asc.map((r) => r.name)).toEqual(['App 1', 'App 2', 'Portcullis core']);
  });

  it('container rows filter', () => {
    const view: Partial<UsageView> = {
      hosts: { primary: familyHost },
      apps: [
        {
          instance: 'app1',
          name: 'App 1',
          template: 't1',
          status: 'running',
          server: 'primary',
          jobs_done: 0,
          jobs_failed: 0,
          totals: sample(),
          containers: [
            ctr('web', 0.1, 100 * MiB),
            ctr('worker', 0.2, 200 * MiB),
            ctr('db', 0.3, 300 * MiB),
          ],
          partial: false,
        },
      ],
      unknown_projects: [],
      not_shown: 0,
      over_limit: 0,
      sampled_at: USAGE_NOW.toISOString(),
      stale: false,
    };
    const all = containerRows(view as UsageView, '');
    expect(all).toMatchObject({ n: 3, total: 3 });
    const filtered = containerRows(view as UsageView, 'web');
    expect(filtered).toMatchObject({ n: 1, total: 3 });
    const none = containerRows(view as UsageView, 'xyz');
    expect(none).toMatchObject({ n: 0, total: 3 });
  });

  it('state text and done job', () => {
    const job = ctr('cron', 0, 0, { job: true, job_state: 'done', state: 'exited' });
    expect(stateText(job)).toBe('setup job done');
    expect(doneJob(job)).toBe(true);
    const running = ctr('app', 0.1, 100 * MiB);
    expect(stateText(running)).toBe('running');
    expect(doneJob(running)).toBe(false);
  });
});
