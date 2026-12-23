/**
 * The setup form's model (contract §11.9; the old web/index.html setup
 * form, 4560–4990): the id derived from the label (CheckIDShape's rules),
 * the checks made before sending (the Hub checks everything again), the
 * POST /api/instances body (the old setupRequestBody, byte for byte), the
 * small rules (an id already taken, an optional size left empty) and the
 * "New groups from the label" wording. Plain strings only: React escapes
 * them, the model never builds HTML.
 */
import type { InstanceCreateBody, ManifestOption, ServerView } from '@portcullis/api';
import { hostProblem, normHost, type HostDomain, type HostRow } from '../instance/hosts';

/** What the form holds. */
export interface SetupValues {
  label: string;
  id: string;
  /** The admin typed an id: the label no longer derives it. */
  idEdited: boolean;
  domain: string;
  /** host router → the subdomain typed ("" = the domain itself). */
  subs: Record<string, string>;
  /** '' = the primary. */
  server: string;
  /** Kubernetes only: critical | high | normal | low. */
  priority: string;
  mode: 'new' | 'existing';
  users: string;
  admins: string;
  /** setup option key → its canonical value. */
  setup: Record<string, unknown>;
  /** setup option key → its editor's own error ("enter a size"). */
  bad?: Record<string, string>;
  /** setup option key → its size / duration number is empty and "unlimited" isn't ticked. */
  blank?: Record<string, boolean>;
}

/** What the form is about. */
export interface SetupCtx {
  tid: string;
  /** Opened as "Add instance" (another instance). */
  another: boolean;
  /** The first instance: it keeps the template id. */
  first: boolean;
  /** The template has a users / an admins group. */
  access: boolean;
  admin: boolean;
  /** The manifest's group names (a first instance uses them). */
  accessName: string;
  adminName: string;
  setupOptions: ManifestOption[];
  /** The address rows (from GET /api/instances/defaults' routers). */
  hostRows: HostRow[];
  domains: HostDomain[];
  kube: boolean;
  /** The usable servers (servers.js usable(): the primary and the ready workers). */
  servers: ServerView[];
  /** The ids the Apps list already has. */
  taken: Set<string>;
}

const SLUG_FOLD: Record<string, string> = { ß: 'ss', ø: 'o', æ: 'ae', ł: 'l', œ: 'oe', đ: 'd', þ: 'th', ð: 'd' };

/**
 * The id a further instance of template tid gets from its label (the old
 * deriveInstanceId): "<tid>-<words of the label>", lowercase ASCII letters
 * and digits joined by single "-", no "portcullis" segment, at most 31
 * characters; a label starting with the app's own words doesn't repeat
 * them. "" when the label gives nothing to add.
 */
export function deriveId(label: string, tid: string): string {
  const words = String(label || '')
    .toLowerCase()
    .replace(/[ßøæłœđþð]/g, (c) => SLUG_FOLD[c]!)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && w !== 'portcullis');
  const base = String(tid).split('-');
  let k = 0;
  while (k < base.length && words[k] === base[k]) k++;
  const rest = words.slice(k === base.length ? k : 0);
  if (!rest.length) return '';
  let id = [tid].concat(rest).join('-');
  if (id.length > 31) id = id.slice(0, 31).replace(/-+$/, '');
  return id === tid ? '' : id;
}

/** Why the Hub would refuse instance id ("" = none; the template id itself is the first instance's). */
export function idShapeProblem(id: string, tid: string): string {
  if (!id) return 'give the instance an id';
  if (id === tid) return '';
  if (!/^[a-z]/.test(id)) return 'the id starts with a lowercase letter';
  if (id.length > 31) return 'the id has at most 31 characters';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) return 'lowercase letters and digits joined by single “-” (no “_”, “--” or “-” at the end)';
  if (id.split('-').includes('portcullis')) return '“portcullis” can\'t be a part of the id';
  return '';
}

/** The hostname of a subdomain on domain ("" = the domain itself, added domains only). */
export function setupHost(sub: string | undefined, domain: string): string {
  const s = normHost(sub);
  return s ? s + '.' + domain : normHost(domain);
}

/** POST /api/instances' body (§11.9 "Create body"): the old setupRequestBody, plus the server its select sent. */
export function requestBody(ctx: SetupCtx, v: SetupValues): InstanceCreateBody {
  const body: InstanceCreateBody = { template: ctx.tid, id: v.id, label: v.label };
  const routers = Object.keys(v.subs).sort();
  if (routers.length) {
    body.hosts = {};
    for (const r of routers) body.hosts[r] = setupHost(v.subs[r], v.domain);
  }
  if (ctx.access || ctx.admin) {
    body.groups = { mode: v.mode === 'existing' ? 'existing' : 'new' };
    if (body.groups.mode === 'existing') {
      if (ctx.access) body.groups.users = v.users;
      if (ctx.admin) body.groups.admins = v.admins;
    }
  }
  if (Object.keys(v.setup).length) body.setup = { ...v.setup };
  if (v.server) body.server = v.server;
  return body;
}

/** The old setupEmptyAllowed: an optional size / duration with no default may be left empty. */
function emptyAllowed(o: ManifestOption): boolean {
  return (o.type === 'size' || o.type === 'duration') && !o.required && (o.default === undefined || o.default === null);
}

export interface SmallRules {
  /** data-setup-warn="id": an instance already has this id (said early; the Hub's 409 stays the authority). */
  idTaken?: string;
  /** The setup options left empty that are sent as nothing. */
  dropEmpty: string[];
}

export function smallRules(ctx: SetupCtx, v: SetupValues): SmallRules {
  const out: SmallRules = { dropEmpty: [] };
  const id = v.id.trim();
  if (!ctx.first && id && ctx.taken.has(id)) out.idTaken = 'instance ' + id + ' already exists: pick another id.';
  for (const o of ctx.setupOptions) {
    if (v.bad && v.bad[o.key] && v.blank && v.blank[o.key] && emptyAllowed(o)) out.dropEmpty.push(o.key);
  }
  return out;
}

/**
 * What the Hub would refuse, said before sending (the old setupProblems):
 * slot → message (label, id, hosts, users, admins, setup:<key>).
 */
export function setupProblems(ctx: SetupCtx, v: SetupValues): Record<string, string> {
  const p: Record<string, string> = {};
  const dropped = new Set(smallRules(ctx, v).dropEmpty);
  for (const [k, msg] of Object.entries(v.bad || {})) if (!dropped.has(k)) p['setup:' + k] = msg;
  if (!v.label) p.label = 'give the instance a label';
  else if ([...v.label].length > 64) p.label = 'the label has at most 64 characters';
  const idp = ctx.first ? '' : idShapeProblem(v.id, ctx.tid);
  if (idp) p.id = idp;
  const hp = ctx.hostRows.map((r) => hostProblem(r.router, setupHost(v.subs[r.router], v.domain), ctx.domains, false)).filter(Boolean);
  if (hp.length) p.hosts = hp.join('; ');
  if (v.mode === 'existing') {
    if (ctx.access && !v.users) p.users = 'choose the group whose people can use it';
    if (ctx.admin && !v.admins) p.admins = 'choose the group whose people administer it';
  }
  return p;
}

/** A piece of the groups wording; mono = a group name (shown in <Mono>). */
export interface WordPart {
  text: string;
  mono?: boolean;
}

export interface GroupsWording {
  /** The plain text of parts. */
  derived: string;
  parts: WordPart[];
  /** The "Chosen once…" note. */
  note: string;
}

const CHOSEN_ONCE = "Chosen once: it can't change later, and deleting the instance never deletes these groups.";

/**
 * The "New groups from the label" line (the old setupGroupNames and
 * setupDerivedText): a further instance's users_<id> / admin_<id>,
 * created empty; a first instance uses the manifest's groups, and the Hub
 * creates only users_<template> / admin_<template> (§11.9 "First
 * instance"): any other manifest group is only a warning.
 */
export function groupsWording(ctx: SetupCtx, v: SetupValues): GroupsWording {
  const id = v.id.trim();
  const users = ctx.first ? ctx.accessName : ctx.access ? 'users_' + (id || '<id>') : '';
  const admins = ctx.first ? ctx.adminName : ctx.admin ? 'admin_' + (id || '<id>') : '';
  const parts: WordPart[] = [];
  const names: Array<[string, string]> = [];
  if (users) names.push(['users: ', users]);
  if (admins) names.push(['admins: ', admins]);
  names.forEach(([k, n], i) => {
    if (i) parts.push({ text: ' · ' });
    parts.push({ text: k }, { text: n, mono: true });
  });
  if (!ctx.first) {
    parts.push({ text: ' — created empty; add people on People.' });
  } else {
    const tid = ctx.tid;
    const other = [users && users !== 'users_' + tid ? users : '', admins && admins !== 'admin_' + tid ? admins : ''].filter(Boolean);
    const count = [users, admins].filter(Boolean).length;
    parts.push({ text: ' — ' });
    if (other.length < count) parts.push({ text: 'users_' + tid + ' / admin_' + tid + ' are created empty if missing; ' });
    if (other.length) {
      parts.push({ text: "the Hub doesn't create " });
      other.forEach((n, i) => {
        if (i) parts.push({ text: ' or ' });
        parts.push({ text: n, mono: true });
      });
      parts.push({ text: ' (only a warning): make sure ' + (other.length > 1 ? 'they exist' : 'it exists') + ' on People.' });
    } else parts.push({ text: 'add people on People.' });
  }
  return { derived: parts.map((p) => p.text).join(''), parts, note: CHOSEN_ONCE };
}

/**
 * The address rows of GET /api/instances/defaults' routers (the setup
 * form's: no instance exists yet, so nothing is fixed).
 */
export function setupHostRows(routers: Array<{ router: string; subdomain: string; immutable: boolean }>, app: string): HostRow[] {
  return routers.map((r) => ({
    router: r.router,
    subdomain: r.subdomain,
    value: '',
    immutable: r.immutable,
    fixed: false,
    note: r.immutable ? 'Choose carefully: ' + app + " binds its data to this hostname; it can't change after creation." : undefined,
  }));
}

/**
 * The subdomains after a defaults answer (the old refreshSetupDefaults):
 * each router's default hostname on domain, as the part before
 * ".<domain>", except the ones the admin typed (edited).
 */
export function fillSubs(
  subs: Record<string, string>,
  edited: Record<string, boolean>,
  routers: string[],
  hosts: Record<string, string>,
  domain: string
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of routers) {
    out[r] = subs[r] ?? '';
    if (edited[r]) continue;
    const host = normHost(hosts[r] || '');
    if (host === domain) out[r] = '';
    else if (host.endsWith('.' + domain)) out[r] = host.slice(0, -domain.length - 1);
  }
  return out;
}

/** The domain select's words (the mockup's "(main)" / "(ready)"; not ready: the old " — not ready (<state>)"). */
export function setupDomainText(d: HostDomain): string {
  return d.name + (d.main ? ' (main)' : d.assignable ? ' (ready)' : ' — not ready (' + (d.state || '?') + ')');
}

/** servers.js bytes(): decimal units, one decimal. */
export function serverBytes(n: number | undefined): string {
  let x = Number(n) || 0;
  if (x < 1000) return x + ' B';
  const u = 'kMGTPE';
  let i = -1;
  while (x >= 1000 && i < u.length - 1) {
    x /= 1000;
    i++;
  }
  return x.toFixed(1) + ' ' + u[i] + 'B';
}

/** servers.js serverSelect's option words. */
export function serverOptionText(s: ServerView): string {
  return (
    s.name +
    (s.id === 'primary'
      ? ''
      : ' — ' + (s.runtime || '') + ' ' + (s.arch || '') + ', ' + serverBytes(s.data_free) + ' free, ' + serverBytes(s.mem_bytes) + ' memory')
  );
}

/** availability.js PRIORITIES: value, label. */
export const PRIORITIES: Array<[string, string]> = [
  ['critical', 'Critical'],
  ['high', 'High'],
  ['normal', 'Normal'],
  ['low', 'Low'],
];
