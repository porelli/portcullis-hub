/**
 * Plan 5 Task 9: Usage row helpers (ported from web/usage.js).
 * Memory bars, CPU cells, sorting, container filtering, state text.
 */
import type { UsageView } from '@portcullis/api';
import type { UsageSample, UsageHost, UsageContainer } from './instance';
import { fmtBytes, fmtCores, fmtPct, ge, JOB_WORDS, type FormattedValue } from './format';

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

export interface MemBarResult {
  pct: number;
  tone: 'ok' | 'warn' | 'bad' | 'none';
  tail: string;
}

/** Memory bar: amber at 80 %, red at 90 %; without a limit, grey (tone: 'none'). */
export function memBar(sample: UsageSample, host?: UsageHost | null): MemBarResult {
  if (!isNum(sample.mem_bytes)) return { pct: 0, tone: 'none', tail: '' };
  const limited = isNum(sample.mem_limit_bytes) && sample.mem_limit_bytes > 0;
  const of = limited ? sample.mem_limit_bytes : host && isNum(host.memory_bytes) ? host.memory_bytes : null;
  const pct = of ? Math.min(100, (100 * sample.mem_bytes) / of) : 0;
  const tone = !limited ? 'none' : pct >= 90 ? 'bad' : pct >= 80 ? 'warn' : 'ok';
  let tail = '';
  if (limited) tail = ' / ' + fmtBytes(sample.mem_limit_bytes).text + ' ' + fmtPct(pct).text;
  else if (sample.mem_limit_bytes === 0) tail = ' no limit';
  else tail = ' partly unlimited';
  return { pct, tone, tail };
}

export interface CpuCellResult {
  value: FormattedValue;
  share?: string;
}

/** CPU cell: cores, with the share of the limit or the host's CPUs. */
export function cpuCell(sample: UsageSample, host?: UsageHost | null, partial = false): CpuCellResult {
  if (!isNum(sample.cpu_cores)) return { value: { text: 'not measured', nm: true } };
  const of = isNum(sample.cpu_limit_cores) && sample.cpu_limit_cores > 0 ? sample.cpu_limit_cores : host && isNum(host.cpus) ? host.cpus : null;
  if (of) {
    const pct = fmtPct((100 * sample.cpu_cores) / of);
    return { value: ge(partial, fmtCores(sample.cpu_cores)), share: pct.text };
  }
  return { value: ge(partial, fmtCores(sample.cpu_cores)) };
}

/** A group's row in the app table. */
export interface AppRow {
  key: string;
  /** An app instance, a compose project Portcullis doesn't manage, or core. */
  kind: 'app' | 'unknown' | 'core';
  /** Finished setup jobs ("3 setup jobs done"). */
  jobsDone: number;
  instance: string;
  name: string;
  template?: string;
  status: string;
  why?: string;
  totals: UsageSample;
  partial: boolean;
  containers: UsageContainer[];
  server: string;
}

type UsageGroup = UsageView['apps'][number] | NonNullable<UsageView['core']>;

function sortKey(g: UsageGroup, k: string): number | string {
  const t = g.totals;
  switch (k) {
    case 'cpu':
      return isNum(t.cpu_cores) ? t.cpu_cores : -1;
    case 'mem':
      return isNum(t.mem_bytes) ? t.mem_bytes : -1;
    case 'net':
      return (isNum(t.net_rx_bps) ? t.net_rx_bps : 0) + (isNum(t.net_tx_bps) ? t.net_tx_bps : 0);
    case 'blk':
      return (isNum(t.blk_read_bps) ? t.blk_read_bps : 0) + (isNum(t.blk_write_bps) ? t.blk_write_bps : 0);
    case 'pids':
      return isNum(t.pids) ? t.pids : -1;
  }
  return (g.name || g.instance || '').toLowerCase();
}

/** App rows, sorted: apps, then unknown projects, then core. */
export function appRows(view: UsageView, sort: string, dir: 'asc' | 'desc'): AppRow[] {
  const apps = (view.apps || []).slice();
  apps.sort((a, b) => {
    const x = sortKey(a, sort);
    const y = sortKey(b, sort);
    const r = x < y ? -1 : x > y ? 1 : 0;
    return dir === 'desc' ? -r : r;
  });
  const rows: AppRow[] = apps.map((g) => ({
    key: 'app:' + g.instance,
    kind: 'app',
    jobsDone: g.jobs_done || 0,
    instance: g.instance,
    name: g.name || g.instance,
    template: g.template,
    status: g.status,
    why: g.why,
    totals: g.totals,
    partial: g.partial,
    containers: g.containers || [],
    server: g.server || 'primary',
  }));
  (view.unknown_projects || []).forEach((g) => {
    rows.push({
      key: 'unknown:' + g.name,
      kind: 'unknown',
      jobsDone: g.jobs_done || 0,
      instance: g.instance || g.name,
      name: g.name,
      status: g.status,
      why: g.why,
      totals: g.totals,
      partial: g.partial,
      containers: g.containers || [],
      server: g.server || 'primary',
    });
  });
  if (view.core) {
    rows.push({
      key: 'core',
      kind: 'core',
      jobsDone: view.core.jobs_done || 0,
      instance: 'core',
      name: 'Portcullis core',
      status: view.core.status,
      why: view.core.why,
      totals: view.core.totals,
      partial: view.core.partial,
      containers: view.core.containers || [],
      server: view.core.server || 'primary',
    });
  }
  return rows;
}

export interface ContainerRowsResult {
  n: number;
  total: number;
}

/** Container rows filter: "4 of 27 containers" (n of total). */
export function containerRows(view: UsageView, filter: string): ContainerRowsResult {
  const { rows, total } = containerList(view, filter);
  return { n: rows.length, total };
}

/** One container of the By container view, with its group's app name and server. */
export interface ContainerItem {
  key: string;
  app: string;
  server: string;
  c: UsageContainer;
}

/**
 * The By container view's rows: apps, unknown projects, then core, each
 * group's containers in order; `filter` (case-insensitive) matches the
 * app's name, its instance id or the service. `total` counts them all.
 */
export function containerList(view: UsageView, filter: string): { rows: ContainerItem[]; total: number } {
  const f = filter.toLowerCase();
  const groups = (view.apps || []).concat(view.unknown_projects || [], view.core ? [view.core] : []);
  const rows: ContainerItem[] = [];
  let total = 0;
  groups.forEach((g, gi) => {
    const app = g.name || g.instance || '';
    (g.containers || []).forEach((c, ci) => {
      total++;
      if (f && !(app.toLowerCase().includes(f) || (g.instance || '').includes(f) || (c.service || '').toLowerCase().includes(f))) return;
      rows.push({ key: gi + ':' + (g.instance || g.name) + ':' + ci + ':' + c.service + '.' + c.number, app, server: g.server || 'primary', c });
    });
  });
  return { rows, total };
}

/** A container's state word: a job's in JOB_WORDS, else its state. */
export function stateText(c: UsageContainer): string {
  return c.job && c.job_state && JOB_WORDS[c.job_state] ? (JOB_WORDS[c.job_state] as string) : c.state;
}

/** A finished setup job (it ran and finished, as it should). */
export function doneJob(c: UsageContainer): boolean {
  return !!c.job && c.job_state === 'done';
}
