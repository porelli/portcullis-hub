/**
 * Settings → Mail's drafts, save bodies, bounds checks and change counts
 * (contract §19.9; the old web/mail.js readSettings / readSensitive).
 *
 * - SettingsDraft is the everyday card (spam filter, sending limits,
 *   mailbox sizes), numbers kept as typed strings; settingsBody(d) is the
 *   old readSettings body, plus each saved quota row's id and
 *   quota_default_bytes.
 * - Quota rows are an unordered list. A saved row's key is its id; a new
 *   row (no id) gets a client key "n-<k>" from newQuotaRow, which can
 *   never be a Hub id ("q-<n>"); so does a row saved before ids existed
 *   (id ""), which is sent without an id. validateSettings keys a row's messages
 *   quotaField(row, 'group' | 'bytes') = "quotas.record.<id or key>.<f>":
 *   the API's own field for a saved row. (The Hub names a refused new row
 *   by the id it would get, which shifts, so only saved rows' refusals are
 *   mapped by id.)
 * - SensitiveDraft is the relay / DKIM rotation / former retention card.
 *   Its password always starts '' and is write-only: sensitiveBody sends
 *   it only when typed, "" when clear_password, never with relay_none.
 * - The validate* functions mirror the Hub's checks against the view's
 *   bounds and answer {field: message}, keyed by the API's field names;
 *   {} means nothing the Hub would refuse on these grounds.
 */
import type { MailBounds, MailBound, MailSettingsInput, MailSettingsView } from '@portcullis/api';
import { GiB, bytesOf, gib } from './model';

export interface QuotaDraft {
  /** The saved row's id; absent on a new row. */
  id?: string;
  /** The row's identity in the draft: the id, or "n-<k>" for a new row. */
  key: string;
  group: string;
  gib: string;
}

export interface SettingsDraft {
  primary_domain: string;
  junk: string;
  reject: string;
  dnsbl: { spamhaus: boolean; spamcop: boolean; barracuda: boolean };
  /** One entry per line. */
  allow: string;
  block: string;
  rph: string;
  rpd: string;
  quotas: QuotaDraft[];
  quota_default_gib: string;
}

export interface SensitiveDraft {
  relay_none: boolean;
  host: string;
  port: string;
  username: string;
  spf_include: string;
  /** Write-only: always starts ''. */
  password: string;
  clear_password: boolean;
  dkim_rotate: string;
  former_retention: string;
}

/** The sensitive part of PUT /api/mail/settings (the old readSensitive). */
export type MailSensitiveInput = Required<Pick<MailSettingsInput, 'relay' | 'dkim_rotate' | 'former_retention'>>;

const str = (n: number | null | undefined) => (n == null ? '' : String(n));

/** Lines trimmed, blank lines dropped (the old lines()). */
export function lines(t: string): string[] {
  return String(t || '')
    .split(/\n/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** The everyday card's draft of the view (deterministic: a saved row's key is its id). */
export function draftOf(v: MailSettingsView): SettingsDraft {
  const s = v.spam,
    l = v.limits,
    bl = s?.dnsbl;
  return {
    primary_domain: v.primary_domain || '',
    junk: str(s?.junk_score),
    reject: str(s?.reject_score),
    dnsbl: {
      spamhaus: !!bl?.spamhaus,
      spamcop: !!bl?.spamcop,
      barracuda: !!bl?.barracuda,
    },
    allow: (s?.allow || []).join('\n'),
    block: (s?.block || []).join('\n'),
    rph: str(l?.recipients_per_hour),
    rpd: str(l?.recipients_per_day),
    quotas: quotaDrafts(v.quotas || []),
    quota_default_gib: String(gib(v.quota_default_bytes)),
  };
}

/**
 * The view's quota rows as drafts. A row saved before ids existed has
 * id "" (the view's id has no omitempty): it gets a client key "n-<k>"
 * (numbered in order, so the same view gives the same keys) and no id, so
 * the save sends it without one and the Hub assigns it.
 */
function quotaDrafts(quotas: NonNullable<MailSettingsView['quotas']>): QuotaDraft[] {
  let k = 0;
  return quotas.map((q) => {
    const row = { group: q.group, gib: String(gib(q.bytes)) };
    return q.id ? { id: q.id, key: q.id, ...row } : { key: 'n-' + ++k, ...row };
  });
}

/** A new, empty quota row whose key no row in rows has. */
export function newQuotaRow(rows: QuotaDraft[]): QuotaDraft {
  const taken = new Set(rows.map((r) => r.key));
  let k = 1;
  while (taken.has('n-' + k)) k++;
  return { key: 'n-' + k, group: '', gib: '' };
}

/** A quota row's field name: "quotas.record.<id or key>.<f>". */
export function quotaField(r: Pick<QuotaDraft, 'id' | 'key'>, f: 'group' | 'bytes'): string {
  return 'quotas.record.' + (r.id || r.key) + '.' + f;
}

/** PUT /api/mail/settings' everyday body (the old readSettings, plus ids and the default size; NaN numbers stay). */
export function settingsBody(d: SettingsDraft): MailSettingsInput {
  return {
    primary_domain: d.primary_domain,
    spam: {
      reject_score: parseInt(d.reject, 10),
      junk_score: parseInt(d.junk, 10),
      dnsbl: {
        spamhaus: d.dnsbl.spamhaus,
        spamcop: d.dnsbl.spamcop,
        barracuda: d.dnsbl.barracuda,
      },
      allow: lines(d.allow),
      block: lines(d.block),
    },
    limits: {
      recipients_per_hour: parseInt(d.rph, 10),
      recipients_per_day: parseInt(d.rpd, 10),
    },
    quotas: d.quotas.map((q) => {
      const row = { group: q.group.trim(), bytes: bytesOf(q.gib) };
      return q.id ? { id: q.id, ...row } : row;
    }),
    quota_default_bytes: bytesOf(d.quota_default_gib),
  };
}

/** The everyday body of the saved values (what the sensitive save carries along). */
export function everydayBody(v: MailSettingsView): MailSettingsInput {
  return {
    primary_domain: v.primary_domain,
    spam: v.spam,
    limits: v.limits,
    // An id-less row (id "") goes without one, as settingsBody sends it.
    quotas: (v.quotas || []).map((q) =>
      q.id ? { id: q.id, group: q.group, bytes: q.bytes } : { group: q.group, bytes: q.bytes }
    ),
    quota_default_bytes: v.quota_default_bytes,
  };
}

/** The sensitive card's draft of the view; the password always starts ''. */
export function sensitiveDraftOf(v: MailSettingsView): SensitiveDraft {
  const r = v.relay;
  return {
    relay_none: !r,
    host: r?.host || '',
    port: String(r?.port || 587),
    username: r?.username || '',
    spf_include: r?.spf_include || '',
    password: '',
    clear_password: false,
    dkim_rotate: v.dkim_rotate || '',
    former_retention: v.former_retention || '',
  };
}

/** The old readSensitive: relay null for none; the password only when typed ("" when cleared). */
export function sensitiveBody(d: SensitiveDraft): MailSensitiveInput {
  const out: MailSensitiveInput = {
    dkim_rotate: d.dkim_rotate.trim(),
    former_retention: d.former_retention.trim(),
    relay: null,
  };
  if (!d.relay_none) {
    const relay: NonNullable<MailSensitiveInput['relay']> = {
      host: d.host.trim(),
      port: parseInt(d.port, 10),
      username: d.username.trim(),
      spf_include: d.spf_include.trim(),
    };
    if (d.clear_password) relay.password = '';
    else if (d.password) relay.password = d.password;
    out.relay = relay;
  }
  return out;
}

/** The sensitive save's body (without the proof): the saved everyday values, then the sensitive draft. */
export function sensitiveSaveBody(v: MailSettingsView, d: SensitiveDraft): MailSettingsInput {
  return { ...everydayBody(v), ...sensitiveBody(d) };
}

const intOf = (s: string): number | null => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : null);
const within = (n: number | null, b: MailBound) => n !== null && n >= b.min && n <= b.max;

/** A typed GiB as bytes, or null when it isn't a number. */
function gibBytes(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? bytesOf(n) : null;
}

const HOST_RE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const validHost = (h: string) => h.length <= 253 && HOST_RE.test(h);

/** The Hub's mailAddrOK, mirrored loosely: a domain, or local@domain (lowercased). */
export function mailAddrOK(s: string): boolean {
  const a = s.trim().toLowerCase();
  const at = a.indexOf('@');
  if (at < 0) return validHost(a);
  const local = a.slice(0, at),
    dom = a.slice(at + 1);
  return local !== '' && local.length <= 64 && !/[\s<>()[\],;:"\\@]/.test(local) && validHost(dom);
}

/** The bounds of quota_bytes as the "1 to 1024 GiB." message. */
const gibRange = (b: MailBound) => Math.max(1, Math.round(b.min / GiB)) + ' to ' + Math.round(b.max / GiB) + ' GiB.';

/** The everyday card's checks (Review Focus 3), keyed by the API's field names. */
export function validateSettings(d: SettingsDraft, b: MailBounds): Record<string, string> {
  const e: Record<string, string> = {};
  const junk = intOf(d.junk),
    reject = intOf(d.reject);
  const junkOK = within(junk, b.junk_score),
    rejectOK = within(reject, b.reject_score);
  if (!junkOK) e['spam.junk_score'] = `Junk at: ${b.junk_score.min} to ${b.junk_score.max}.`;
  if (!rejectOK) e['spam.reject_score'] = `Reject at: ${b.reject_score.min} to ${b.reject_score.max}.`;
  else if (junkOK && junk! >= reject!) e['spam.reject_score'] = 'Reject must be above Junk.';

  for (const [what, text] of [
    ['allow', d.allow],
    ['block', d.block],
  ] as const) {
    const list = lines(text);
    const field = 'spam.' + what;
    if (list.some((a) => !mailAddrOK(a))) e[field] = 'One domain or address per line.';
    else if (new Set(list.map((a) => a.toLowerCase())).size > b.list_entries.max)
      e[field] = `At most ${b.list_entries.max} entries.`;
  }

  if (!within(intOf(d.rph), b.recipients_per_hour))
    e['limits.recipients_per_hour'] =
      `Recipients per hour: ${b.recipients_per_hour.min} to ${b.recipients_per_hour.max}.`;
  if (!within(intOf(d.rpd), b.recipients_per_day))
    e['limits.recipients_per_day'] = `Recipients per day: ${b.recipients_per_day.min} to ${b.recipients_per_day.max}.`;

  if (d.quotas.length > b.quota_rows.max) e.quotas = `At most ${b.quota_rows.max} groups.`;
  const seen = new Set<string>();
  for (const q of d.quotas) {
    const g = q.group.trim();
    if (!g) e[quotaField(q, 'group')] = 'A group name is needed.';
    else if (seen.has(g)) e[quotaField(q, 'group')] = g + ' is listed twice.';
    seen.add(g);
    if (!within(gibBytes(q.gib), b.quota_bytes)) e[quotaField(q, 'bytes')] = gibRange(b.quota_bytes);
  }
  if (!within(gibBytes(d.quota_default_gib), b.quota_bytes)) e.quota_default_bytes = gibRange(b.quota_bytes);
  return e;
}

const UNIT_HOURS: Record<string, number> = {
  h: 1,
  m: 1 / 60,
  s: 1 / 3600,
  ms: 1 / 3.6e6,
  us: 1 / 3.6e9,
  µs: 1 / 3.6e9,
  ns: 1 / 3.6e12,
};

/** A Go duration ("4320h", "720h0m0s") in hours, or null when it isn't one. */
export function durationHours(s: string): number | null {
  const t = s.trim();
  if (!/^(\d+(\.\d+)?(h|ms|m|s|us|µs|ns))+$/.test(t)) return null;
  let h = 0;
  for (const [, n, unit] of t.matchAll(/(\d+(?:\.\d+)?)(h|ms|m|s|us|µs|ns)/g)) h += Number(n) * UNIT_HOURS[unit!]!;
  return h;
}

/** The sensitive card's checks: the relay port (with a relay) and both durations. */
export function validateSensitive(d: SensitiveDraft, b: MailBounds): Record<string, string> {
  const e: Record<string, string> = {};
  if (!d.relay_none && !within(intOf(d.port), b.relay_port))
    e['relay.port'] = `${b.relay_port.min} to ${b.relay_port.max}.`;
  const range = `${b.duration_hours.min}h to ${b.duration_hours.max}h.`;
  for (const f of ['dkim_rotate', 'former_retention'] as const) {
    const h = durationHours(d[f]);
    if (h === null || h < b.duration_hours.min || h > b.duration_hours.max) e[f] = range;
  }
  return e;
}

/** Two typed numbers are the same when both read as the same number; else as the same trimmed text. */
function sameNum(a: string, b: string): boolean {
  const x = a.trim(),
    y = b.trim();
  if (x !== '' && y !== '' && Number.isFinite(Number(x)) && Number.isFinite(Number(y))) return Number(x) === Number(y);
  return x === y;
}

const sameLines = (a: string, b: string) => lines(a).join('\n') === lines(b).join('\n');

/** The everyday card's change count: each field once, each quota row (added, removed or edited) once. */
export function changesOf(base: SettingsDraft, d: SettingsDraft): number {
  let n = 0;
  if (base.primary_domain !== d.primary_domain) n++;
  for (const k of ['junk', 'reject', 'rph', 'rpd', 'quota_default_gib'] as const) if (!sameNum(base[k], d[k])) n++;
  for (const k of ['spamhaus', 'spamcop', 'barracuda'] as const) if (base.dnsbl[k] !== d.dnsbl[k]) n++;
  for (const k of ['allow', 'block'] as const) if (!sameLines(base[k], d[k])) n++;
  const before = new Map(base.quotas.map((q) => [q.key, q]));
  const after = new Set<string>();
  for (const q of d.quotas) {
    after.add(q.key);
    const was = before.get(q.key);
    if (!was || was.group.trim() !== q.group.trim() || !sameNum(was.gib, q.gib)) n++;
  }
  for (const k of before.keys()) if (!after.has(k)) n++;
  return n;
}
