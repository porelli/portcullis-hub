/**
 * The Live page's pure model (web/live.js, contract §11.13): the count
 * strip, the words (agoText, SHORT, signinWhat), who acted as whom, the
 * op lines from Task 3's labels, the links, and the refresh line's parts.
 *
 * Rules kept from the old page: a source that can't be read says so,
 * never 0 or "nobody"; a lower bound reads "≥ "; activity by an
 * administrator signed in as someone else always reads "<admin> as
 * <person>".
 */
import type { LiveOp, LiveSignIn, LiveView, RouteLink } from '@portcullis/api';
import { ROUTE_PATHS } from '@portcullis/routes';
import { opWords } from '../../components/op/op-words';

/** GET /api/live every 10 s (only while the tab is visible). */
export const LIVE_POLL_MS = 10_000;

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);
const CANT = 'can’t be read';
const GE = '≥ ';

export interface StripItem {
  label: string;
  value: string;
  /** The failed sign-ins tile with failures: drawn red. */
  bad?: boolean;
}

/** The count strip (the old stripHtml): at most six tiles, the VPN and AI ones only with their source. */
export function stripItems(v: LiveView): StripItem[] {
  const p = v.people || ({} as Partial<LiveView['people']>);
  const s = v.signins || ({} as Partial<LiveView['signins']>);
  const x = v.extras || ({} as Partial<LiveView['extras']>);
  const items: StripItem[] = [];
  if (p.error) items.push({ label: 'People signed in', value: CANT });
  else {
    const rows = p.rows || [];
    const own = new Set(rows.filter((r) => !r.by).map((r) => r.user));
    const active = new Set(rows.filter((r) => !r.by && r.active).map((r) => r.user));
    const ge = p.truncated ? GE : '';
    items.push({ label: 'People signed in', value: ge + own.size });
    items.push({ label: 'Active now', value: ge + active.size });
  }
  items.push({ label: 'Operations running', value: String((v.ops || []).length) });
  const failures = s.failures || 0;
  items.push(
    s.failures_error
      ? { label: 'Failed sign-ins (1 h)', value: CANT }
      : { label: 'Failed sign-ins (1 h)', value: (s.failures_incomplete ? GE : '') + failures, bad: failures > 0 }
  );
  if (isNum(x.vpn_online)) items.push({ label: 'VPN devices online', value: String(x.vpn_online) });
  else if (x.vpn_error) items.push({ label: 'VPN devices online', value: CANT });
  if (isNum(x.ai_active)) items.push({ label: 'AI clients active (15 min)', value: (x.ai_incomplete ? GE : '') + x.ai_active });
  else if (x.ai_error) items.push({ label: 'AI clients active (15 min)', value: CANT });
  return items;
}

/** "just now", "12 min", "3 h", "2 days" (the old agoText, verbatim). */
export function agoText(iso: string, now: number): string {
  const t = new Date(iso).getTime();
  if (!iso || isNaN(t)) return '';
  const s = Math.max(0, Math.round(((now || Date.now()) - t) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + ' min';
  if (s < 172800) return Math.floor(s / 3600) + ' h';
  return Math.floor(s / 86400) + ' days';
}

/** "1 failure", "2 failures". */
export function plural(n: number, one: string, many: string): string {
  return n + ' ' + (n === 1 ? one : many);
}

/** The sign-in methods' short words (the old SHORT, verbatim). */
export const SHORT: Record<string, string> = {
  password: 'password',
  totp: 'authenticator code',
  passkey_synced: 'synced passkey',
  browser_cert: 'browser certificate',
  passkey_device: 'device-bound passkey',
  security_key: 'security key',
  yubikey_cert: 'YubiKey certificate',
};

/** A sign-in's words (the old signinWhat, verbatim). */
export function signinWhat(e: Pick<LiveSignIn, 'kind' | 'methods' | 'error'>): string {
  const ms = (e.methods || []).map((m) => SHORT[m] || m).join(' + ');
  const with_ = ms ? ' · ' + ms : '';
  switch (e.kind) {
    case 'sign_in':
      return 'Signed in' + with_;
    case 'step_up':
      return 'Signed in with a stronger method' + with_;
    case 'confirmed':
      return 'Confirmed it was them' + with_;
    case 'failed':
      return 'Sign-in failed' + with_ + (e.error ? ': ' + e.error : '');
    case 'impersonation':
      return 'Signed in as them';
    default:
      return String(e.kind || 'sign-in');
  }
}

/** Who did it: `as` is the administrator signed in as user (drawn "<as> as <user>"). */
export function who(user: string, by?: string): { as?: string; user: string } {
  return by ? { as: by, user } : { user };
}

/** A rate in binary units ("2.0 KiB/s"); null when not measured. */
export function fmtRate(n: number | null | undefined): string | null {
  if (!isNum(n)) return null;
  const u = ['B/s', 'KiB/s', 'MiB/s', 'GiB/s'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return (i === 0 ? v.toFixed(0) : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + u[i];
}

/** A person's sign-in history (the old #access/signins?user=). */
export const personHref = (user: string) => `/access/?section=signins&user=${encodeURIComponent(user)}`;

/** An app's page (the old #apps/<id>). */
export const appHref = (id: string) => `/apps/instance/?id=${encodeURIComponent(id)}`;

/** Settings → Sign-in: the running impersonations and their Stop. */
export const SIGNIN_STOP_HREF = '/settings/?section=signin';

/** A server route's href (its params as the query), only for a route the Hub UI has; else null. */
export function routeHref(open: RouteLink | undefined | null): string | null {
  if (!open || typeof open.route !== 'string' || !ROUTE_PATHS.hub.includes(open.route)) return null;
  const q = new URLSearchParams(open.params || {}).toString();
  return q ? `${open.route}?${q}` : open.route;
}

export type OpAction = { kind: 'progress'; key: string } | { kind: 'open'; href: string } | null;

export interface OpLine {
  /** "Updating Nextcloud · Family". */
  what: string;
  /** "step 3 of 7: Pulling images", or "". */
  step: string;
  /** "started by admin@example.org". */
  by: string;
  /** "for 2 min" while it runs ("just now" at first), "at 10:51" once it failed. */
  when: string;
  /** A failed op's error, or "". */
  error: string;
  stopping: boolean;
  action: OpAction;
}

/** Hub ops whose words already name what they act on ("Measuring storage", not "… storage"). */
const SELF_NAMED = new Set(['usage_measure', 'update_batch', 'db_upgrade_batch', 'mail_restart']);

/** "<ing> <target_label>"; an op without words of its own: "Working on <target_label>". */
function opWhat(o: LiveOp): string {
  const w = opWords(o.op);
  if (o.target_kind !== 'instance' && SELF_NAMED.has(o.op)) return w.ing;
  if (w.ing === `Running ${o.op || 'an operation'} on`) return `Working on ${o.target_label}`;
  return `${w.ing} ${o.target_label}`;
}

/**
 * A running (failed = false) or failed op's line (the old opLine): its
 * words, step, who started it and since when, and its action: Show
 * progress for a running instance op, else Open at its route (o.open),
 * else an instance's page, else none.
 */
export function opLine(o: LiveOp, failed: boolean, now: number, hhmm: (iso: string) => string): OpLine {
  let action: OpAction = null;
  const href = routeHref(o.open);
  if (!failed && o.instance) action = { kind: 'progress', key: o.key };
  else if (href) action = { kind: 'open', href };
  else if (o.instance) action = { kind: 'open', href: appHref(o.instance) };
  const ago = agoText(o.at, now);
  return {
    what: opWhat(o),
    step: !failed && o.total ? `step ${o.index} of ${o.total}` + (o.step ? `: ${o.step}` : '') : '',
    by: `started by ${o.actor_label}`,
    when: failed ? `at ${hhmm(o.at)}` : ago === 'just now' ? ago : ago ? `for ${ago}` : '',
    error: failed ? o.error || '' : '',
    stopping: !!o.stopping,
    action,
  };
}

/** usePoll's next try after fails failed reads in a row: 10 s doubled each time, at most 60 s. */
export function nextPollSeconds(fails: number): number {
  return Math.min(LIVE_POLL_MS * Math.pow(2, fails), 60_000) / 1000;
}

/** The reason phrases a browser leaves out over HTTP/2. */
const STATUS_TEXT: Record<number, string> = {
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

/** A failed read's words (the old refresh): a JSON body's error, else "<status> <reason>". */
export function refreshMessage(status: number, statusText: string, body: unknown): string {
  if (body && typeof body === 'object') {
    const e = (body as { error?: unknown }).error;
    if (typeof e === 'string' && e) return e;
  }
  return `${status} ${statusText || STATUS_TEXT[status] || ''}`.trim();
}

const secFormats = new Map<string, Intl.DateTimeFormat>();

/** "14:29:52" in zone (UTC for a zone this browser doesn't know). */
export function hhmmss(ms: number, zone: string): string {
  let f = secFormats.get(zone);
  if (!f) {
    const make = (timeZone: string) =>
      new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23', timeZone });
    try {
      f = make(zone);
    } catch {
      f = make('UTC');
    }
    secFormats.set(zone, f);
  }
  const p: Record<string, number> = { hour: 0, minute: 0, second: 0 };
  for (const part of f.formatToParts(new Date(ms))) if (part.type in p) p[part.type] = parseInt(part.value, 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(p.hour! % 24)}:${pad(p.minute!)}:${pad(p.second!)}`;
}
