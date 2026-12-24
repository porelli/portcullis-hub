/**
 * Plan 5 Task 9: Usage formats (ported from web/usage.js, web/donut.js).
 * Binary units, job/status/stop/kind words, reclaim tips. Every result is
 * {text, nm} (nm: "not measured", so the caller can mark it differently).
 */

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

export interface FormattedValue {
  text: string;
  /** "not measured": the caller may want to mark it differently. */
  nm: boolean;
}

/** Binary units ("1.9 GiB", "201 GiB", "512 B"); null is "not measured". */
export function fmtBytes(n: number | null | undefined): FormattedValue {
  if (!isNum(n)) return { text: 'not measured', nm: true };
  let v = n;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  return { text: (i === 0 ? v.toFixed(0) : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + UNITS[i], nm: false };
}

/** Rate in bytes per second ("1.9 KiB/s"). */
export function fmtRate(n: number | null | undefined): FormattedValue {
  if (!isNum(n)) return { text: 'not measured', nm: true };
  const bytes = fmtBytes(n);
  return { text: bytes.text + '/s', nm: false };
}

/** Cores ("2.50 CPU"). */
export function fmtCores(n: number | null | undefined): FormattedValue {
  if (!isNum(n)) return { text: 'not measured', nm: true };
  return { text: n.toFixed(2) + ' CPU', nm: false };
}

/** Percent ("86 %"); null is '', never "not measured" (a share that isn't there). */
export function fmtPct(p: number | null | undefined): FormattedValue {
  return isNum(p) ? { text: p.toFixed(0) + ' %', nm: false } : { text: '', nm: false };
}

/** A plain number ("42"). */
export function fmtNum(n: number | null | undefined): FormattedValue {
  return isNum(n) ? { text: n.toFixed(0), nm: false } : { text: 'not measured', nm: true };
}

/** Add "≥ " for a partial total (a lower bound); never on "not measured". */
export function ge(partial: boolean, v: FormattedValue): FormattedValue {
  if (partial && !v.nm) return { text: '≥ ' + v.text, nm: false };
  return v;
}

/** A group's status words when it isn't running (the old STATUS_WORDS). */
export const STATUS_WORDS: Record<string, string> = {
  job_failed: 'setup job failed',
  not_measured: 'not measured',
};

/** A job container's state words (the old JOB_WORDS). */
export const JOB_WORDS: Record<string, string> = {
  done: 'setup job done',
  failed: 'setup job failed',
  running: 'setup job running',
  pending: 'setup job pending',
};

/** "setup job done" / "3 setup jobs done" ('' for none). */
export function jobsDoneText(n: number): string {
  return !n ? '' : n === 1 ? (JOB_WORDS.done || 'setup job done') : n + ' setup jobs done';
}

/** Why a capped measurement stopped (the old STOP_WORDS). */
export const STOP_WORDS: Record<string, string> = {
  time: 'stopped after 2 min',
  entries: 'stopped after 2,000,000 entries',
  hard_links: 'too many hard links',
  failed: "some entries couldn't be read",
  names: 'a directory with too many names',
  depth: 'too deep',
};

/** Storage item kinds (the old KIND_WORDS). */
export const KIND_WORDS: Record<string, string> = {
  volume: 'volume',
  bind: 'host path',
  folder: 'shared folder',
  layer: 'writable layer',
  image: 'image',
  hub_files: 'Hub-managed files',
};

/**
 * What "Other used" holds, keyed by DiskView.other_includes (the server's
 * enum: system | container_logs | writable_layers | build_cache |
 * core_backups). core_backups is followed by " (<path>)" (DiskView.core_backups).
 */
export const OTHER_WORDS: Record<string, string> = {
  system: 'the system and files outside Portcullis',
  container_logs: 'container logs',
  writable_layers: "the writable layers of containers Portcullis doesn't list",
  build_cache: "the engine's build cache",
  core_backups: 'Portcullis core\'s own backups',
};

/** How to reclaim space (the old RECLAIM_WORDS). */
export const RECLAIM_WORDS: Record<string, string> = {
  unused_images: 'Unused images. An app you turn on again pulls its own back.',
  build_cache: 'The build cache (part of "Other used").',
};
