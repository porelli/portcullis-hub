/**
 * One instance's usage in words (the old web/usage.js instance view and
 * its Storage rows; contract §11.11): the CPU, Memory and Disk cards, the
 * container rows and the storage rows. Pure, so Plan 5's Usage page reuses
 * it. Rules kept from the old UI: null is "not measured", never 0; sizes
 * in binary units; a total with a member not measured is a lower bound
 * ("≥ "); a shared item (an image, a shared folder, a path other apps
 * use) is never in a total; figures older than 48 h are dimmed and say
 * their age in words.
 */
import type { InstanceUsage, UsageView } from '@portcullis/api';

// The parts of the wire types (no client.ts aliases of their own).
export type UsageSample = InstanceUsage['totals'];
export type UsageContainer = InstanceUsage['containers'][number];
export type StorageItem = NonNullable<InstanceUsage['storage']>['items'][number];
export type UsageHost = UsageView['hosts'][string];

/** The instance Usage tab's poll (the old POLL_MS; the 3e correction: 15 s). */
export const USAGE_POLL_MS = 15_000;
/** Figures older than this are dimmed (the old DIM_AFTER_S). */
export const STALE_AFTER_MS = 48 * 3600 * 1000;
export const NOT_MEASURED = 'not measured';

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

/** Binary units ("1.9 GiB", "201 GiB", "512 B"); null is "not measured". */
export function fmtBytes(n: number | null | undefined): string {
  if (!isNum(n)) return NOT_MEASURED;
  let v = n;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  return (i === 0 ? v.toFixed(0) : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + UNITS[i];
}

const ms = (iso: string | null | undefined): number => {
  if (!iso) return NaN;
  return new Date(iso).getTime();
};

/**
 * "36 s ago", "30 min ago", "3 h ago", "9 days ago"; "never" without a time.
 * Hours up to a week, so a figure just past 48 h reads "measured 50 h ago".
 */
export function ageText(iso: string | null | undefined, now: Date = new Date()): string {
  const t = ms(iso);
  if (isNaN(t)) return 'never';
  const s = Math.max(0, Math.round((now.getTime() - t) / 1000));
  if (s < 60) return s + ' s ago';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 7 * 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
}

/** The figure is more than 48 h old (no time, or an unreadable one: false). */
export function isStale(at: string | null | undefined, now: Date = new Date()): boolean {
  const t = ms(at);
  return !isNaN(t) && now.getTime() - t > STALE_AFTER_MS;
}

const ge = (partial: boolean, text: string) => (partial && text !== NOT_MEASURED ? '≥ ' + text : text);
const cores = (n: number) => n + (n === 1 ? ' core' : ' cores');

/** What a CPU share is of: the limit, else the host's CPUs. */
function cpuOf(s: UsageSample, host?: UsageHost | null): { of: number; limit: boolean } | null {
  if (isNum(s.cpu_limit_cores) && s.cpu_limit_cores > 0) return { of: s.cpu_limit_cores, limit: true };
  if (host && isNum(host.cpus) && host.cpus > 0) return { of: host.cpus, limit: false };
  return null;
}

export interface UsageCard {
  key: 'cpu' | 'memory' | 'disk';
  title: string;
  value: string;
  detail: string;
  /** The Disk card's oldest figure is more than 48 h old. */
  stale?: boolean;
}

/** The kind words of a storage item (the old KIND_WORDS). */
export const KIND_WORDS: Record<string, string> = {
  volume: 'volume',
  bind: 'host path',
  folder: 'shared folder',
  layer: 'writable layer',
  image: 'image',
  hub_files: 'Hub-managed files',
};

/** Why a capped measurement stopped (the old STOP_WORDS). */
export const STOP_WORDS: Record<string, string> = {
  time: 'stopped after 2 min',
  entries: 'stopped after 2,000,000 entries',
  hard_links: 'too many hard links',
  failed: "some entries couldn't be read",
  names: 'a directory with too many names',
  depth: 'too deep',
};

/** The sharing note: "shared, not in total" for an image or a shared folder, "shared with a, b, not in total". */
function sharedNote(it: StorageItem): string {
  if (it.kind === 'image') return 'shared, not in total';
  if (it.shared_with && it.shared_with.length) return 'shared with ' + it.shared_with.join(', ') + ', not in total';
  if (it.kind === 'folder') return 'shared, not in total';
  return '';
}

/** In the instance's total: the API says so and nothing else shares it (the Hub's own files never). */
function inTotal(it: StorageItem): boolean {
  return it.in_total && !sharedNote(it) && it.kind !== 'hub_files';
}

export interface StorageTotal {
  bytes: number | null;
  /** An item in the total isn't measured or is capped: the figure is a lower bound. */
  partial: boolean;
  /** The oldest measurement in the total. */
  oldest: string | null;
}

/** The instance's storage total, from the items in it only (a shared item never adds). */
export function storageTotal(g: InstanceUsage): StorageTotal {
  const items = (g.storage && g.storage.items) || [];
  let bytes: number | null = null;
  let partial = false;
  let oldest: string | null = null;
  for (const it of items) {
    if (!inTotal(it)) continue;
    if (!isNum(it.alloc_bytes)) {
      partial = true;
      continue;
    }
    bytes = (bytes ?? 0) + it.alloc_bytes;
    if (it.partial) partial = true;
    if (it.measured_at && (oldest === null || ms(it.measured_at) < ms(oldest))) oldest = it.measured_at;
  }
  return { bytes, partial, oldest };
}

/** The three cards: "7 %" of 4 cores; "1.9 GiB", limit 2.3 GiB · 82 % of it; "213 GiB" measured 3 h ago. */
export function usageCards(g: InstanceUsage, host?: UsageHost | null, now: Date = new Date()): UsageCard[] {
  const t = g.totals;
  const partial = !!g.partial;

  let cpu: UsageCard = { key: 'cpu', title: 'CPU', value: NOT_MEASURED, detail: '' };
  if (isNum(t.cpu_cores)) {
    const of = cpuOf(t, host);
    cpu = of
      ? {
          ...cpu,
          value: ge(partial, ((100 * t.cpu_cores) / of.of).toFixed(0) + ' %'),
          detail: of.limit ? 'of its limit, ' + cores(of.of) : 'of ' + cores(of.of),
        }
      : { ...cpu, value: ge(partial, t.cpu_cores.toFixed(2) + ' CPU') };
  }

  let mem: UsageCard = { key: 'memory', title: 'Memory', value: NOT_MEASURED, detail: '' };
  if (isNum(t.mem_bytes)) {
    let detail: string;
    if (isNum(t.mem_limit_bytes) && t.mem_limit_bytes > 0) {
      detail = 'limit ' + fmtBytes(t.mem_limit_bytes) + ' · ' + ((100 * t.mem_bytes) / t.mem_limit_bytes).toFixed(0) + ' % of it';
    } else if (t.mem_limit_bytes === 0) detail = 'no limit';
    else detail = 'partly unlimited';
    mem = { ...mem, value: ge(partial, fmtBytes(t.mem_bytes)), detail };
  }

  let disk: UsageCard = { key: 'disk', title: 'Disk', value: NOT_MEASURED, detail: 'not measured yet' };
  if (g.storage) {
    const tot = storageTotal(g);
    if (tot.bytes !== null) {
      disk = {
        ...disk,
        value: ge(tot.partial, fmtBytes(tot.bytes)),
        detail: tot.oldest ? 'measured ' + ageText(tot.oldest, now) : '',
        stale: isStale(tot.oldest, now),
      };
    }
  }
  return [cpu, mem, disk];
}

export interface StorageRow {
  kind: string;
  what: string;
  /** what is a path, a volume or an image ref (shown in <Mono>). */
  mono: boolean;
  /** "201 GiB", "≥ 1.2 TiB"; '' when not measured (the note says why). */
  size: string;
  note?: string;
  /** More than 48 h old. */
  dim: boolean;
  inTotal: boolean;
  /** A dimmed row's age in words ("measured 50 h ago"). */
  age?: string;
}

/** The instance's storage rows, in the API's order. */
export function storageRows(g: InstanceUsage, now: Date = new Date()): StorageRow[] {
  return ((g.storage && g.storage.items) || []).map((it): StorageRow => {
    const kind = KIND_WORDS[it.kind] || it.kind;
    const shared = sharedNote(it);
    const join = (parts: string[]) => parts.filter(Boolean).join(' · ') || undefined;
    if (it.kind === 'hub_files') {
      return { kind, what: 'Hub-managed files', mono: false, size: '', note: 'not measured (small, written by the Hub)', dim: false, inTotal: false };
    }
    const base = { kind, what: it.target, mono: true, inTotal: inTotal(it) };
    if (!isNum(it.alloc_bytes)) {
      // Plan 5 Task 9: read why directly (the server already stripped the prefix).
      const why = it.why || it.error || '';
      return { ...base, size: '', note: join([why ? NOT_MEASURED + ' (' + why + ')' : NOT_MEASURED, shared]), dim: false };
    }
    const stale = isStale(it.measured_at, now);
    const age = 'measured ' + ageText(it.measured_at, now);
    const parts: string[] = [];
    if (it.partial) parts.push(STOP_WORDS[it.partial_reason] || 'the figure is a lower bound');
    if ((!it.partial && it.kind !== 'image') || stale) parts.push(age);
    parts.push(shared);
    const row: StorageRow = { ...base, size: ge(it.partial, fmtBytes(it.alloc_bytes)), note: join(parts), dim: stale };
    if (stale) row.age = age;
    return row;
  });
}

/** A job container's state words (the old JOB_WORDS). */
const JOB_WORDS: Record<string, string> = {
  done: 'setup job done',
  failed: 'setup job failed',
  running: 'setup job running',
  pending: 'setup job pending',
};

export interface ContainerRow {
  key: string;
  /** "app", "app.2" when a service has several, "worker ×3" for a helper. */
  name: string;
  /** The state when it isn't simply running ("exited", "setup job done"); '' else. */
  state: string;
  cpu: string;
  memory: string;
  /** A finished setup job (it ran and finished, as it should). */
  dim: boolean;
  notes: string[];
}

function cpuText(s: UsageSample, host?: UsageHost | null): string {
  if (!isNum(s.cpu_cores)) return NOT_MEASURED;
  const of = cpuOf(s, host);
  return of ? ((100 * s.cpu_cores) / of.of).toFixed(1) + ' %' : s.cpu_cores.toFixed(2) + ' CPU';
}

/** The container rows: CPU as a share of its limit or of the host, memory; "—" while not running. */
export function containerRows(g: InstanceUsage, host?: UsageHost | null): ContainerRow[] {
  const cs = g.containers || [];
  const count: Record<string, number> = {};
  for (const c of cs) count[c.service] = (count[c.service] ?? 0) + 1;
  return cs.map((c: UsageContainer, i): ContainerRow => {
    const name = c.helper ? c.service + ' ×' + c.number : count[c.service]! > 1 ? c.service + '.' + c.number : c.service;
    const word = c.job && c.job_state && JOB_WORDS[c.job_state] ? JOB_WORDS[c.job_state]! : c.state === 'running' ? '' : c.state;
    const running = c.state === 'running';
    const notes: string[] = [];
    if (c.error) notes.push(c.error);
    if (c.oom_killed) notes.push('OOM killed');
    return {
      key: c.id12 + ':' + i,
      name,
      state: word,
      cpu: running ? cpuText(c.sample, host) : '—',
      memory: running ? fmtBytes(c.sample.mem_bytes) : '—',
      dim: !!c.job && c.job_state === 'done',
      notes,
    };
  });
}

/** The group's status words when it isn't running (the old STATUS_WORDS); '' while running. */
export function statusText(g: InstanceUsage): string {
  if (g.status === 'running') return '';
  const words: Record<string, string> = { job_failed: 'setup job failed', not_measured: 'not measured' };
  return (words[g.status] || g.status) + (g.why ? ': ' + g.why : '');
}
