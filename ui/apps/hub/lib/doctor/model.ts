/**
 * The Doctor page's pure model (web/doctor.js, contract §14.5–14.6): the
 * severity groups and filter chips, the muted fold, a finding's facts and
 * link, and the scan and fix lines from their structured op records.
 */
import type { DoctorFinding, DoctorOpInProgress, DoctorReport, OpRecord, OpStep } from '@portcullis/api';
import { routeHref } from '../route-href';

export type Severity = DoctorFinding['severity'];

export const SEVERITIES: readonly Severity[] = ['problem', 'warning', 'info'];

/** The group headings (notes §2.5: "Notes", not the old "Info"). */
export const SEV_TITLE: Record<Severity, string> = { problem: 'Problems', warning: 'Warnings', info: 'Notes' };

/** The count words (the old COUNT_WORDS). */
export const COUNT_WORDS: Record<Severity, [string, string]> = {
  problem: ['problem', 'problems'],
  warning: ['warning', 'warnings'],
  info: ['note', 'notes'],
};

export type SevFilter = 'all' | Severity | 'muted';

/** "1 problem", "3 warnings". */
export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "<n> problem(s)" / "<n> warning(s)" / "<n> note(s)". */
export function countWords(sev: Severity, n: number): string {
  return plural(n, ...COUNT_WORDS[sev]);
}

export interface FindingGroup {
  sev: Severity;
  title: string;
  findings: DoctorFinding[];
}

/** The unmuted findings by severity, in order, for the filter ('muted': none); empty groups left out. */
export function groups(report: DoctorReport, filter: SevFilter): FindingGroup[] {
  if (filter === 'muted') return [];
  const live = (report.findings || []).filter((f) => !f.muted);
  const out: FindingGroup[] = [];
  for (const sev of SEVERITIES) {
    if (filter !== 'all' && filter !== sev) continue;
    const findings = live.filter((f) => f.severity === sev);
    if (findings.length) out.push({ sev, title: SEV_TITLE[sev], findings });
  }
  return out;
}

/** The muted findings (the "Muted (n)" fold). */
export function muted(report: DoctorReport): DoctorFinding[] {
  return (report.findings || []).filter((f) => !!f.muted);
}

export interface Chip {
  key: SevFilter;
  label: string;
  count: number;
}

/**
 * The filter chips: "All" with the unmuted total, one per severity
 * ("1 problem", "3 warnings", "2 notes", zero included) and "1 muted" when
 * any finding is muted. The counts are the report's own.
 */
export function chips(report: DoctorReport): Chip[] {
  const c = report.counts || {};
  const per = SEVERITIES.map((sev) => ({ sev, n: c[sev] || 0 }));
  const out: Chip[] = [{ key: 'all', label: 'All', count: per.reduce((s, x) => s + x.n, 0) }];
  for (const { sev, n } of per) out.push({ key: sev, label: countWords(sev, n), count: n });
  if (report.muted) out.push({ key: 'muted', label: `${report.muted} muted`, count: report.muted });
  return out;
}

export interface FactsPart {
  kind: 'apps' | 'folders' | 'paths';
  items: string[];
}

/** The facts line's parts (Apps, Folders by name, else id, Paths), the empty ones left out. */
export function factsParts(f: DoctorFinding, folderNames: Record<string, string>): FactsPart[] {
  const out: FactsPart[] = [];
  if (f.instances?.length) out.push({ kind: 'apps', items: [...f.instances] });
  if (f.folders?.length) out.push({ kind: 'folders', items: f.folders.map((id) => folderNames[id] || id) });
  if (f.paths?.length) out.push({ kind: 'paths', items: [...f.paths] });
  return out;
}

/** The newest disk scan's time, or undefined when none is cached. */
export function lastScan(report: DoctorReport): string | undefined {
  let t: string | undefined;
  for (const s of report.scans || []) if (!t || s.at > t) t = s.at;
  return t;
}

const at = (now: Date | number) => (typeof now === 'number' ? now : now.getTime());

/** Whole seconds since the record's start (its at while it runs), never below 0. */
function seconds(rec: OpRecord, now: Date | number): number {
  const start = Date.parse(rec.at);
  if (isNaN(start)) return 0;
  return Math.max(0, Math.round((at(now) - start) / 1000));
}

/** "Disk checks done: 11 of 12 scanned, 1 failed, 1 skipped (/mnt/usb isn't mounted)." from rec.scan. */
export function scanLine(rec: OpRecord): string {
  const s = rec.scan;
  let line = `Disk checks done: ${s?.scanned ?? 0} of ${s?.targets ?? 0} scanned`;
  if (s?.failed) line += `, ${s.failed} failed`;
  if (s?.skipped) {
    line += `, ${s.skipped} skipped`;
    const why = (s.skipped_paths || []).map((p) => `${p.path} ${p.why}`);
    if (why.length) line += ` (${why.join('; ')})`;
  }
  return line + '.';
}

/** "Scanning the shared folders and shared paths… 14 s · 5 of 12 done" (one step per target). */
export function scanProgress(rec: OpRecord, now: Date | number): string {
  const line = `Scanning the shared folders and shared paths… ${seconds(rec, now)} s`;
  const steps = rec.steps || [];
  if (!steps.length) return line;
  const done = steps.filter((s) => s.state === 'done' || s.state === 'failed').length;
  return `${line} · ${done} of ${steps.length} done`;
}

/** The step a running op is at: the running one, else the next waiting one. */
function currentStep(steps: OpStep[]): number {
  const running = steps.findIndex((s) => s.state === 'running');
  if (running >= 0) return running;
  return steps.findIndex((s) => s.state === 'waiting');
}

/** "Applying… 9 s · step 2 of 3: restarting immich". */
export function fixProgress(rec: OpRecord, now: Date | number): string {
  const line = `Applying… ${seconds(rec, now)} s`;
  const steps = rec.steps || [];
  const i = currentStep(steps);
  if (i < 0) return line;
  return `${line} · step ${i + 1} of ${steps.length}: ${steps[i]!.label}`;
}

/** The Doctor page at one finding (and that fix's panel): "/doctor/?fp=<fp>[&fix=<kind>]". */
export function doctorFindingHref(fp: string, fix?: string): string {
  return `/doctor/?fp=${encodeURIComponent(fp)}` + (fix ? `&fix=${encodeURIComponent(fix)}` : '');
}

/**
 * The finding's link (contract §14.5 "Links"): link.open's route with its
 * params as the query, and its label. Only a route the Hub UI has
 * (ROUTE_PATHS.hub); anything else gives no link, as LINK_RE did.
 */
export function linkOf(f: DoctorFinding): { href: string; label: string } | null {
  const open = f.link?.open;
  const href = routeHref(open);
  return href && open ? { href, label: open.label } : null;
}

/**
 * An op kind's words for the op note: a noun with its article ("An
 * update" → "An update is in progress for <target>") or a verb phrase
 * ("Turning on" → "Turning on <target> is in progress"). A kind not
 * listed: "A <kind> operation".
 */
type OpPhrase = { a: string } | { ing: string };

const OP_PHRASE: Record<string, OpPhrase> = {
  update: { a: 'An update' },
  update_batch: { a: 'An update batch' },
  db_upgrade: { a: 'A database upgrade' },
  db_upgrade_batch: { a: 'A database upgrade batch' },
  backup: { a: 'A backup' },
  restore: { a: 'A restore' },
  create: { a: 'An install' },
  enable: { ing: 'Turning on' },
  disable: { ing: 'Turning off' },
  delete: { a: 'A delete' },
  restart: { a: 'A restart' },
  start: { a: 'A start' },
  stop: { a: 'A stop' },
  apply: { a: 'A settings change' },
  hosts: { a: 'A hostname change' },
  move: { a: 'A move' },
  move_undo: { a: 'An undo of a move' },
  ai: { a: 'An AI support change' },
  hook: { a: 'A settings hook' },
  reload: { a: 'A settings reload' },
  credentials: { ing: 'Revoking AI credentials of' },
  revoke_leaver: { ing: "Removing a leaver's file-sharing access to" },
  person_tree_owner: { ing: 'Fixing the owner of a personal folder of' },
  folder_assign: { a: 'A shared folder change' },
  folder_undo: { a: 'An undo of a shared folder change' },
  dns_apply: { a: 'A DNS change' },
  dnssec_sign: { a: 'A DNSSEC change' },
  rebind: { a: 'A port change' },
  mail_restart: { a: 'A mail server restart' },
  mail_wire: { a: 'A mail server change' },
  mail_unwire: { a: 'A mail server change' },
  mail_rewire: { a: 'A mail server change' },
  mail_switch: { a: 'A mail server switch' },
};

/** "<op> is in progress for <target>" in kind's words. */
function inProgress(kind: string, target: string): string {
  const p: OpPhrase | undefined = Object.prototype.hasOwnProperty.call(OP_PHRASE, kind) ? OP_PHRASE[kind] : undefined;
  if (p && 'ing' in p) return `${p.ing} ${target} is in progress`;
  if (p) return `${p.a} is in progress for ${target}`;
  const words = kind.replace(/_/g, ' ').trim() || 'an';
  return `${/^[aeiou]/i.test(words) ? 'An' : 'A'} ${words} operation is in progress for ${target}`;
}

/** Where an op note points: an instance op's progress sheet, else the op's page (null: none known). */
export type OpNoteAction = { kind: 'progress'; key: string; opId: string } | { kind: 'open'; href: string } | null;

/**
 * A finding's op note (op_in_progress): "An update is in progress for
 * Nextcloud; this may clear when it finishes.", with "(and N more
 * operations)" when it matches more ("when they finish"); a finding from
 * the disk scans (rescan) instead says "An update is in progress for
 * Nextcloud. Run the disk checks again after it finishes."; and where it
 * points. The finding itself is unchanged.
 */
export function opNote(op: DoctorOpInProgress | undefined | null): { text: string; action: OpNoteAction } | null {
  if (!op) return null;
  const more = op.others && op.others > 0 ? op.others : 0;
  const it = more ? 'they finish' : 'it finishes';
  let text = inProgress(op.kind, op.target || op.key);
  if (more) text += ` (and ${plural(more, 'more operation', 'more operations')})`;
  // A finding from the disk scans doesn't clear when the op ends: it asks for a new scan instead.
  text += op.rescan ? `. Run the disk checks again after ${it}.` : `; this may clear when ${it}.`;
  let action: OpNoteAction = null;
  if (op.instance) action = { kind: 'progress', key: op.instance, opId: op.id };
  else {
    const href = routeHref(op.open);
    if (href) action = { kind: 'open', href };
  }
  return { text, action };
}

/** The page's "N operations running" (null: none run). */
export function opsRunningLine(n: number | undefined): string | null {
  return n && n > 0 ? plural(n, 'operation running', 'operations running') : null;
}
