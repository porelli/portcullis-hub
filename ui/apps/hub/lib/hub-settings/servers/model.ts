/**
 * Settings → Servers, the pure model (contract §17.3, §20.1, §11.6): the
 * old web/servers.js's bytes, scheduleText, addBody, readDetail, the
 * revoke and remove texts and stepsHtml, ported rule for rule, plus the
 * table's words.
 *
 * The problem line is worded from problem.code (closed list), never from
 * the error text: the error is only shown, as given. A zero or unreadable
 * problem.since is unknown and never printed as a date (ruling R9). Times
 * are the Hub's zone through the caller's short / date (useHubTime).
 */
import type { BackupSchedule, OpRecord, ServerSettingsBody, ServerView, ServersPage } from '@portcullis/api';

/** A badge tone (the Badge variants this area uses). */
export type Tone = 'success' | 'warn' | 'danger' | 'info' | 'secondary';
export interface Word {
  word: string;
  tone: Tone;
}

/** Sunday first, as the Hub's weekday 0. */
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** The cluster-admin sentence (contract §20.1, spec §6.2), verbatim. */
export const SERVER_NOTICE = 'Joining as a server gives this machine full control of the cluster (cluster-admin).';

/** Remove refused while a worker still has instances (the mockup's dialog, Close only). */
export const REMOVE_REFUSED = 'Only a server without instances can be removed. Move or delete its instances first.';

/** The old bytes(): decimal units, one decimal ("500.0 GB", "1.0 TB", "999 B"). */
export function bytes(n: unknown): string {
  let v = Number(n) || 0;
  if (v < 1000) return v + ' B';
  const u = 'kMGTPE';
  let i = -1;
  while (v >= 1000 && i < u.length - 1) {
    v /= 1000;
    i++;
  }
  return v.toFixed(1) + ' ' + u[i] + 'B';
}

/** The old scheduleText: "off", "daily at 03:00", "weekly on Sunday at 04:00" (the Hub's hour). */
export function scheduleText(b?: BackupSchedule | null): string {
  if (!b || b.mode === 'off' || !b.mode) return 'off';
  const hh = String(b.hour).padStart(2, '0') + ':00';
  return b.mode === 'daily' ? 'daily at ' + hh : 'weekly on ' + (WEEKDAYS[b.weekday] || '?') + ' at ' + hh;
}

/** The state badges (Global Constraints). */
export const STATE_BADGE: Readonly<Record<ServerView['state'], Word>> = {
  ready: { word: 'ready', tone: 'success' },
  offline: { word: 'offline', tone: 'warn' },
  enrolling: { word: 'enrolling', tone: 'info' },
  removing: { word: 'removing', tone: 'info' },
  revoked: { word: 'revoked', tone: 'secondary' },
};

/** A state's badge; an unknown state shows its own text, secondary. */
export function stateBadge(state: string): Word {
  return Object.prototype.hasOwnProperty.call(STATE_BADGE, state)
    ? STATE_BADGE[state as ServerView['state']]
    : { word: String(state ?? ''), tone: 'secondary' };
}

export const isPrimary = (s: Pick<ServerView, 'id'>) => s.id === 'primary';
export const isClusterNode = (s: Pick<ServerView, 'kind'>) => s.kind === 'cluster-node';

/** The old listHtml's actions: none on the primary; Stop enrolment while enrolling; no Revoke once revoked. */
export function serverActions(s: ServerView): {
  stopEnrol: boolean;
  revoke: boolean;
  remove: boolean;
} {
  if (isPrimary(s)) return { stopEnrol: false, revoke: false, remove: false };
  return {
    stopEnrol: s.state === 'enrolling',
    revoke: s.state !== 'revoked',
    remove: true,
  };
}

/** Servers manages cluster nodes (a Kubernetes primary). */
export function clusterMode(p?: Pick<ServersPage, 'add_kind'> | null): boolean {
  return !!(p && p.add_kind === 'cluster-node');
}

/** The listed cluster nodes' sites, main first, then sorted (the add form's Site list). */
export function siteNames(p?: Pick<ServersPage, 'servers'> | null): string[] {
  const set = new Set(['main']);
  for (const s of (p && p.servers) || []) if (s.kind === 'cluster-node' && s.site) set.add(String(s.site));
  return ['main'].concat([...set].filter((n) => n !== 'main').sort());
}

/** The engine line: "podman (rootless) · amd64", or a node's "server · home · main · ingress · storage". */
export function engineText(s: ServerView): string {
  if (isClusterNode(s)) {
    return (
      (s.role || '—') +
      ' · ' +
      (s.class || '—') +
      ' · ' +
      (s.site || 'main') +
      (s.ingress ? ' · ingress' : '') +
      (s.storage ? ' · storage' : '')
    );
  }
  return (s.runtime || '—') + (s.rootless ? ' (rootless)' : '') + (s.arch ? ' · ' + s.arch : '');
}

/** The "CPUs · memory · free space" lines ("8 · 32.0 GB", "disk … of … free", "data … of … free"); none known = []. */
export function freeText(s: ServerView): string[] {
  const out: string[] = [];
  if (s.cpus) out.push(s.cpus + ' · ' + bytes(s.mem_bytes));
  if (s.disk_total) out.push('disk ' + bytes(s.disk_free) + ' of ' + bytes(s.disk_total) + ' free');
  if (s.data_total) out.push('data ' + bytes(s.data_free) + ' of ' + bytes(s.data_total) + ' free');
  return out;
}

/** A readable instant, or null: none, unreadable, or Go's zero time (before 2000). */
export function knownTime(iso?: string | null): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) || d.getUTCFullYear() < 2000 ? null : d;
}

/**
 * How long since iso, in the old ago()'s steps without "ago" ("17 hours",
 * "3 days", "a moment"): agoWords' wording, as a duration.
 */
export function forWords(iso: string, nowMs: number): string {
  const a = Math.abs(Math.round((nowMs - new Date(iso).getTime()) / 1000));
  if (a < 90) return a <= 1 ? 'a moment' : a + ' seconds';
  if (a < 5400) return Math.round(a / 60) + ' minutes';
  if (a < 129600) return Math.round(a / 3600) + ' hours';
  return Math.round(a / 86400) + ' days';
}

const OFFLINE_TAIL = ': the agent may be stopped (systemctl status portcullis-agent).';

function unknownProblem(s: ServerView, short: (iso: string) => string): string {
  const since = s.problem && knownTime(s.problem.since) ? s.problem.since : '';
  return (since ? 'Problem since ' + short(since) + '.' : 'Problem.') + (s.error ? ' ' + s.error : '');
}

/**
 * The problem line under a server's name, from problem.code only ('' when
 * none). The error text is shown as given, never matched. A zero or
 * unreadable since prints no date.
 */
export function problemWords(s: ServerView, short: (iso: string) => string, nowMs: number = Date.now()): string {
  const p = s.problem;
  if (!p) return '';
  const known = knownTime(p.since);
  switch (p.code) {
    case 'offline':
      return 'No contact' + (known ? ' for ' + forWords(p.since, nowMs) : '') + OFFLINE_TAIL;
    case 'agent_error':
      return s.error ? 'The agent reports a problem: ' + s.error : 'The agent reports a problem.';
    case 'revoking':
      return 'Revoking: waiting for the node to confirm.';
    case 'revoke_parked':
    case 'join_voided':
      return s.error || unknownProblem(s, short);
    default:
      return unknownProblem(s, short);
  }
}

/**
 * The Last contact cell: "this server" for the primary; "waiting for the
 * join" while enrolling with no contact; else the contact's time ("22
 * Dec, 12:03") with "agent 0.9.4 · cert until 30 Jan 2027" under it.
 */
export function lastContactText(
  s: ServerView,
  short: (iso: string) => string,
  date: (iso: string) => string,
): { main: string; sub: string } {
  if (isPrimary(s)) return { main: 'this server', sub: '' };
  const contact = knownTime(s.last_contact);
  if (s.state === 'enrolling' && !contact) return { main: 'waiting for the join', sub: '' };
  const sub: string[] = [];
  if (s.agent_version) sub.push('agent ' + s.agent_version);
  if (knownTime(s.cert_not_after)) sub.push('cert until ' + date(s.cert_not_after!));
  return { main: contact ? short(s.last_contact!) : '—', sub: sub.join(' · ') };
}

/** The Add form's values, as typed (selects: '' = the Hub's suggestion / default). */
export interface AddForm {
  id?: string;
  name?: string;
  role?: string;
  class?: string;
  site?: string;
  /** '' | 'true' | 'false' */
  ingress?: string;
  /** '' | 'true' | 'false' */
  storage?: string;
  public_endpoint?: string;
}

export interface AddRequest {
  id: string;
  name: string;
  kind?: 'cluster-node';
  role?: string;
  class?: string;
  site?: string;
  public_endpoint?: string;
  ingress?: boolean;
  storage?: boolean;
}

/** The old addBody: the add request (without the proof). An empty choice is left out; ingress / storage become booleans. */
export function addBody(f: AddForm, kind: 'worker' | 'cluster-node'): AddRequest {
  const v = (k: keyof AddForm) => (f[k] == null ? '' : String(f[k]).trim());
  const body: AddRequest = { id: v('id'), name: v('name') };
  if (kind !== 'cluster-node') return body;
  body.kind = 'cluster-node';
  for (const k of ['role', 'class', 'site', 'public_endpoint'] as const) {
    if (v(k)) body[k] = v(k);
  }
  for (const k of ['ingress', 'storage'] as const) {
    if (v(k)) body[k] = v(k) === 'true';
  }
  return body;
}

/** The Settings sheet's draft. */
export interface SettingsDraft {
  name: string;
  /** The Local networks box, one CIDR per line. */
  nets: string;
  /** "Use the default list" ticked. */
  netsDefault: boolean;
  mode: BackupSchedule['mode'];
  hour: number | string;
  weekday: number | string;
}

/**
 * The old readDetail: a cluster node sends {name} only; else the schedule
 * (weekday 0 unless weekly), and a worker also its name and Local
 * networks (null when the default list is ticked, else the trimmed
 * non-empty lines). The primary sends backup_schedule only.
 */
export function readSettings(draft: SettingsDraft, prim: boolean, cluster: boolean): Partial<ServerSettingsBody> {
  if (cluster) return { name: draft.name };
  const mode = draft.mode;
  const body: Partial<ServerSettingsBody> = {
    backup_schedule: {
      mode,
      hour: parseInt(String(draft.hour), 10),
      weekday: mode === 'weekly' ? parseInt(String(draft.weekday), 10) : 0,
    },
  };
  if (!prim) {
    body.name = draft.name;
    body.local_networks = draft.netsDefault
      ? null
      : String(draft.nets)
          .split(/\n/)
          .map((x) => x.trim())
          .filter(Boolean);
  }
  return body;
}

const nameOf = (s: Pick<ServerView, 'id' | 'name'>) => s.name || s.id;

/** The revoke dialog's text (the old one, without "Type its id to confirm:"). */
export function revokeText(p: Pick<ServersPage, 'add_kind'> | null | undefined, s: ServerView): string {
  return clusterMode(p)
    ? 'Revoke node ' +
        nameOf(s) +
        " now (lost or stolen)? It is deleted from the cluster at once, its certificate and mesh peer revoked and the cluster's tokens rotated; nothing on the machine is cleaned up."
    : 'Revoke server ' +
        nameOf(s) +
        "? It can't reach the Hub any more, its certificate is revoked and its instances are orphaned: restore each from a backup (it lands on this server; move it afterwards) or Forget it.";
}

/** The remove dialog's text (the old one, without "Type its id to confirm:"). */
export function removeText(p: Pick<ServersPage, 'add_kind'> | null | undefined, s: ServerView): string {
  return clusterMode(p)
    ? 'Remove node ' +
        nameOf(s) +
        '? It is cordoned and drained (disruption budgets respected; refused if a quorum would drop below its minimum), removed from the cluster, and k3s is uninstalled on it.'
    : 'Remove server ' + nameOf(s) + '? Only a server without instances can be removed.';
}

/** A worker that still has instances can't be removed (the dialog says REMOVE_REFUSED, Close only). */
export function removeRefused(s: ServerView): boolean {
  return !isPrimary(s) && !isClusterNode(s) && (s.instances || []).length > 0;
}

const count = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many);

/** "N cluster nodes[ on M sites]" for the listed cluster nodes (a node without a site is at main). */
export function clusterCount(servers: Pick<ServerView, 'kind' | 'site'>[]): string {
  const nodes = servers.filter((s) => s.kind === 'cluster-node');
  const sites = new Set(nodes.map((s) => s.site || 'main')).size;
  return count(nodes.length, 'cluster node', 'cluster nodes') + (sites > 1 ? ' on ' + sites + ' sites' : '');
}

/**
 * The section's header line: "The primary and 3 workers · 1 offline ·
 * scheduled backups on 3 of 4", "Only this server · scheduled backups
 * off", or on Kubernetes "4 cluster nodes on 2 sites[ · HA is on|off]"
 * (haOn when the HA view is known).
 */
export function serversStatus(p: ServersPage, haOn?: boolean): string {
  const list = p.servers || [];
  if (clusterMode(p)) return clusterCount(list) + (haOn === undefined ? '' : haOn ? ' · HA is on' : ' · HA is off');
  const workers = list.filter((s) => !isPrimary(s) && !isClusterNode(s));
  const offline = workers.filter((s) => s.state === 'offline').length;
  const scheduled = list.filter((s) => s.backup_schedule);
  const on = scheduled.filter((s) => scheduleText(s.backup_schedule) !== 'off').length;
  if (!workers.length) return 'Only this server · scheduled backups ' + (on ? 'on' : 'off');
  return (
    'The primary and ' +
    count(workers.length, 'worker', 'workers') +
    (offline ? ' · ' + offline + ' offline' : '') +
    ' · scheduled backups ' +
    (on ? 'on ' + on + ' of ' + scheduled.length : 'off')
  );
}

export interface StepRow {
  key: string;
  state: string;
  label: string;
  detail: string;
  /** The old mark: ✓ done, … running, ✗ failed, – stopped / undone, · otherwise. */
  mark: string;
}

const MARK = (st: string) =>
  st === 'done' ? '✓' : st === 'running' ? '…' : st === 'failed' ? '✗' : st === 'stopped' || st === 'undone' ? '–' : '·';

/** The old stepsHtml: the enrolment's steps, and once it ends, "done" or its error ("stopped" without one). */
export function stepsRows(rec?: OpRecord | null): {
  rows: StepRow[];
  end: { ok: boolean; text: string } | null;
} {
  if (!rec || !rec.steps) return { rows: [], end: null };
  const rows = rec.steps.map((s) => ({
    key: s.key,
    state: s.state,
    label: s.label,
    detail: s.detail || '',
    mark: MARK(s.state),
  }));
  const end = !rec.running ? (rec.ok ? { ok: true, text: 'done' } : { ok: false, text: rec.error || 'stopped' }) : null;
  return { rows, end };
}
