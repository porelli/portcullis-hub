/**
 * The host care view model (contract §21.6, §21.16): one server's answer as
 * the lines the Doctor page shows.
 *
 * - Off is one line and nothing else; unreadable is one line, never a guess.
 * - Times are shown in the server's zone with its name.
 * - Ages, staleness and the 24 h limit are judged by the Hub's clock
 *   (read_at), never the browser's. The one exception: an offline
 *   worker's answer is the Hub's last good read (read_at is when it was),
 *   so how long ago that was can only be told by the page's clock; the
 *   line also gives the time itself.
 * - A "reboot now" request may run outside the window, so no line says it
 *   waits for one.
 * - A worker (any server but the primary; plan 05's cluster nodes are not
 *   shown yet) has its own words for off and for ops_file_stale.
 */
import type { components } from '@portcullis/api';
import { agoWords, type BadgeProps } from '@portcullis/ui';

export type HostCareView = components['schemas']['HostCareView'];
export type HostCareStatus = components['schemas']['HostCareStatus'];
export type HostCareSettingsInput = components['schemas']['HostCareSettingsInput'];
export type HostCareWhen = components['schemas']['HostCareRebootBody']['when'];

type Reboot = HostCareStatus['reboot'];
type Check = HostCareStatus['checks'][number];
type Group = HostCareStatus['kernel']['groups'][number];
export type Severity = Check['severity'];
export type SeverityTone = NonNullable<BadgeProps['variant']>;

const HOUR = 3_600_000;
/** written_at older than this is stale (§21.16). */
const STALE_AFTER = 2 * HOUR;
/** Host care reboots at most once in this long (§21.12). */
const REBOOT_EVERY = 24 * HOUR;

const TONES: Record<Severity, SeverityTone> = { ok: 'success', note: 'secondary', warning: 'warn', critical: 'danger' };
const RANK: Record<Severity, number> = { critical: 0, warning: 1, note: 2, ok: 3 };

const REASONS: Record<Reboot['reasons'][number], string> = {
  kernel: 'a newer kernel is installed',
  reboot_required_file: 'the system asks for a reboot',
  needs_restarting: 'needs-restarting asks for a reboot',
  services: 'services use old files',
  runtime_packages: 'held runtime packages are pending',
};

export interface CheckRow {
  id: Check['id'];
  severity: Severity;
  tone: SeverityTone;
  text: string;
}

export interface KernelRow {
  id: string;
  category: Group['category'];
  subject: string;
  severity: Severity;
  tone: SeverityTone;
  /** The first 12 characters of the container's id. */
  container: string | null;
  count: number;
  firstAt: string;
  lastAt: string;
  sample: string;
}

export interface HostCareModel {
  server: string;
  state: HostCareView['state'];
  stateLine: string;
  /** Only while stale (an offline worker's: offline and when last read). */
  staleText: string | null;
  /** A worker the server list says is offline, with a kept status (state stale). */
  offline: boolean;
  readAt: string;
  settings: NonNullable<HostCareStatus['settings']['effective']> | null;
  settingsSource: HostCareStatus['settings']['source'] | null;
  settingsRefused: HostCareStatus['settings']['refused'];
  /** What happens next with a reboot; null when there is nothing to say. */
  rebootLine: string | null;
  /** "Reboot pending since …", only when rebootLine says something else. */
  pendingLine: string | null;
  /** The request the host reports. */
  requestLine: string | null;
  updatesLine: string | null;
  /** The checks that aren't ok (the ok ones are not shown). */
  checks: CheckRow[];
  kernelGroups: KernelRow[];
  kernelDropped: number;
  /** The Hub's documents the host hasn't taken yet. */
  pendingSettings: HostCareView['pending_settings'];
  pendingRequest: HostCareView['pending_request'];
  /** When a requested reboot can run at the earliest, while the 24 h limit holds it. */
  earliestRun: string | null;
}

/** A worker's card: any server but the primary (cluster nodes have none until plan 05). */
export function isWorker(server: string): boolean {
  return server !== 'primary';
}

/**
 * The servers list's rows the section reads: the primary, and the workers
 * that are ready or offline (not enrolling, removing or revoked); no cluster
 * node (plan 05's).
 */
export function hasHostCare(s: { id: string; kind?: string; state?: string }): boolean {
  if (!isWorker(s.id)) return true;
  return s.kind !== 'cluster-node' && (s.state === 'ready' || s.state === 'offline');
}

const OLDER_AGENT = "This server's agent is older than the Hub: `./portcullis worker upgrade` on it";
/** ops_file_stale on a worker: nothing runs, the running-ops file is just not being pushed. */
const WORKER_OPS_STALE = "the primary's Hub hasn't reached this server for over 10 minutes";

export function severityTone(s: Severity): SeverityTone {
  return TONES[s];
}

/** 24 h after host care's own last reboot, while that is still ahead; else null. */
export function rebootEarliestRun(status: HostCareStatus | null, now: Date): Date | null {
  const last = status?.reboot.last;
  if (!last || last.by !== 'hostcare') return null;
  const at = new Date(Date.parse(last.at) + REBOOT_EVERY);
  return at.getTime() > now.getTime() ? at : null;
}

interface Clock {
  date(iso: string): string;
  time(iso: string): string;
}

function clockIn(tz: string): Clock {
  const day: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
  const full: Intl.DateTimeFormatOptions = { ...day, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' };
  let zone = tz;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
  } catch {
    zone = 'UTC';
  }
  // Assembled from the parts: engines join en-GB's date and time differently
  // (WebKit says "27 Dec 2026 at 03:00"), and the page reads the same everywhere.
  const format = (o: Intl.DateTimeFormatOptions) => {
    const f = new Intl.DateTimeFormat('en-GB', { ...o, timeZone: zone });
    return (iso: string) => {
      const p: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
      for (const x of f.formatToParts(new Date(iso))) p[x.type] = x.value;
      const date = `${p.day} ${p.month} ${p.year}`;
      return p.hour === undefined ? date : `${date}, ${p.hour}:${p.minute} ${p.timeZoneName}`;
    };
  };
  return { date: format(day), time: format(full) };
}

/** A time in the server's zone, as the model says them ("27 Dec 2026, 03:00 CET"). */
export function zonedTime(tz: string, iso: string): string {
  return clockIn(tz).time(iso);
}

/** agoWords without its "ago": the status is older than 2 h when this is used. */
const ageWords = (iso: string, now: number) => agoWords(iso, now).replace(/ ago$/, '');

function pendingText(r: Reboot, clock: Clock): string | null {
  if (!r.required) return null;
  const since = r.since ? ` since ${clock.date(r.since)}` : '';
  const why = r.reasons.map((x) => REASONS[x]).join(', ');
  return `Reboot pending${since}${why ? ` (${why})` : ''}`;
}

/** The most specific thing to say about the reboot: hold, postponed, scheduled, mode, then pending. */
function rebootText(s: HostCareStatus, clock: Clock, now: number, server: string, worker: boolean): string | null {
  const r = s.reboot;
  if (r.hold) return `Hold: ${r.hold.why}. Run \`sudo ./portcullis host clear-hold\` on ${server}`;
  if (r.postponed) {
    if (r.postponed.reason === 'rate_limited') {
      const when = r.last?.by === 'hostcare' ? agoWords(r.last.at, now) : 'recently';
      const lead = `Waiting: at most one reboot per 24 hours, and this server rebooted ${when}`;
      // An automatic reboot is limited too: only a waiting request is promised.
      if (r.request?.state === 'accepted') return `${lead}; the request runs after that, inside its validity`;
      return r.postponed.until ? `${lead}; next try ${clock.time(r.postponed.until)}` : lead;
    }
    const next = r.postponed.until ? `; next try ${clock.time(r.postponed.until)}` : '';
    const why = worker && r.postponed.reason === 'ops_file_stale' ? WORKER_OPS_STALE : r.postponed.text;
    return `Postponed: ${why}${next}`;
  }
  const modeB = s.settings.effective?.mode === 'B';
  // A requested reboot is shown in every mode (in mode B it is the only way); mode B never schedules one on its own.
  if (r.scheduled?.kind === 'requested') return `Requested reboot scheduled for ${clock.time(r.scheduled.at)}`;
  if (r.scheduled && !modeB) {
    const told = r.scheduled.announced_at ? ` — announced ${agoWords(r.scheduled.announced_at, now)}` : '';
    return `Scheduled for ${clock.time(r.scheduled.at)}${told}`;
  }
  if (s.settings.source === 'none') return 'Report only: no settings yet';
  // In mode B a request is the only way to reboot: with one waiting, "not scheduled" would mislead.
  if (modeB && r.required && !r.scheduled && r.request?.state !== 'accepted') return 'Not scheduled: mode B reminds only';
  return pendingText(r, clock);
}

function requestText(r: Reboot): string | null {
  if (!r.request) return null;
  const { kind, state, text } = r.request;
  const when = kind === 'reboot_now' ? 'now' : 'in the next window';
  return `Requested reboot (${when}): ${state}${text ? `: ${text}` : ''}`;
}

/** When held packages are installed: by a waiting request, else as the mode has it. */
function heldUntil(s: HostCareStatus): string {
  const { request } = s.reboot;
  if (request?.state === 'accepted') return 'held until the requested reboot';
  const mode = s.settings.effective?.mode;
  if (!mode) return 'held, not installed automatically';
  return mode === 'B' ? 'held until a reboot is requested' : 'held until the window';
}

function updatesText(s: HostCareStatus): string {
  const u = s.updates;
  const counts = `${u.security_pending} security, ${u.other_pending} other pending`;
  if (!u.held.length) return counts;
  return `${counts}; ${heldUntil(s)}: ${u.held.map((h) => h.name).join(', ')}`;
}

/**
 * serverName is the name the lines call the server by (the server list's).
 * offline is the server list's state for a worker (the view carries no
 * error class, R12): its kept status then reads as offline, not stale.
 */
export function toHostCareModel(
  v: HostCareView,
  now: Date,
  serverName: string = v.server,
  offline: boolean = false,
): HostCareModel {
  // The Hub's now at the time of its answer.
  const hubNow = Date.parse(v.read_at) || now.getTime();
  const status = v.state === 'on' || v.state === 'stale' ? v.status : null;
  const worker = isWorker(v.server);
  const m: HostCareModel = {
    server: v.server,
    state: v.state,
    stateLine: v.state,
    staleText: null,
    offline: false,
    readAt: v.read_at,
    settings: null,
    settingsSource: null,
    settingsRefused: null,
    rebootLine: null,
    pendingLine: null,
    requestLine: null,
    updatesLine: null,
    checks: [],
    kernelGroups: [],
    kernelDropped: 0,
    pendingSettings: null,
    pendingRequest: null,
    earliestRun: null,
  };
  if (v.state === 'off') {
    const enable = worker
      ? 'On that server: `./portcullis host enable`'
      : 'To turn it on, run `./portcullis host enable` on that server.';
    m.stateLine = `Host care is off on ${serverName}. ${enable}`;
    return m;
  }
  if (v.state === 'older_agent') {
    m.stateLine = OLDER_AGENT;
    return m;
  }
  if (!status) {
    m.state = 'unreadable';
    m.stateLine = "can't read host care's status";
    // The Hub's own documents are known whatever the host's status.
    m.pendingSettings = v.pending_settings;
    m.pendingRequest = v.pending_request;
    return m;
  }

  const clock = clockIn(status.tz);
  const written = Date.parse(status.written_at);
  if (offline && worker) {
    // The Hub's answer is its last good read, kept: read_at is when that was.
    // A page clock behind the Hub's never says "in …".
    const ago = agoWords(v.read_at, Math.max(now.getTime(), hubNow));
    m.state = 'stale';
    m.offline = true;
    m.stateLine = `offline (last read ${ago})`;
    m.staleText = `${serverName} is offline: its status was last read ${ago}, at ${clock.time(v.read_at)}`;
  } else if (v.state === 'stale' || hubNow - written > STALE_AFTER) {
    const age = ageWords(status.written_at, hubNow);
    m.state = 'stale';
    m.stateLine = `stale (${age})`;
    m.staleText = `status is ${age} old (by the Hub's clock)`;
  }

  m.settings = status.settings.effective;
  m.settingsSource = status.settings.source;
  m.settingsRefused = status.settings.refused;
  m.rebootLine = rebootText(status, clock, hubNow, serverName, worker);
  const pending = pendingText(status.reboot, clock);
  m.pendingLine = pending === m.rebootLine ? null : pending;
  m.requestLine = requestText(status.reboot);
  m.updatesLine = updatesText(status);

  const checks = status.checks.map((c) => ({ id: c.id, severity: c.severity, tone: TONES[c.severity], text: c.text }));
  m.checks = checks.filter((c) => c.severity !== 'ok');

  m.kernelGroups = [...status.kernel.groups]
    .sort((a, b) => RANK[a.severity] - RANK[b.severity] || Date.parse(b.last_at) - Date.parse(a.last_at))
    .map((g) => ({
      id: g.id,
      category: g.category,
      subject: g.subject,
      severity: g.severity,
      tone: TONES[g.severity],
      container: g.container_id?.slice(0, 12) ?? null,
      count: g.count,
      firstAt: clock.time(g.first_at),
      lastAt: clock.time(g.last_at),
      sample: g.sample,
    }));
  m.kernelDropped = status.kernel.dropped;

  m.pendingSettings = v.pending_settings;
  m.pendingRequest = v.pending_request && v.pending_request.id !== status.reboot.request?.id ? v.pending_request : null;
  const earliest = rebootEarliestRun(status, new Date(hubNow));
  m.earliestRun = earliest && clock.time(earliest.toISOString());
  return m;
}
