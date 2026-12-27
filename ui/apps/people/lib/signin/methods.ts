/**
 * The sign-in methods' words (web/mysignin.js methodRow, certPill,
 * whatText, unknownHtml), shared by the person page's Sign-in card (9b)
 * and one's own Sign-in page (9e). Pure: dates come through `day`, the
 * Hub's zone.
 */
import type { HistoryEntry, PersonSignIn, SignInCertRow, SignInMethodRow } from '@portcullis/api';

export type Mode = 'self' | 'person';
export type Tone = 'success' | 'warn' | 'danger' | 'outline' | 'secondary';
export type Tag = { word: string; tone: Tone };
export type DayFn = (iso: string | null | undefined) => string;

/** The view fields the words read (PersonSignIn, and 9e's own view). */
export type SignInView = Pick<
  PersonSignIn,
  'methods' | 'certificates' | 'active_browser_certs' | 'max_authenticators'
> & {
  limits?: { effective?: { browser_cert_max_active?: number } } | null;
};

export const PASSKEY_KINDS = ['passkey_synced', 'passkey_device', 'security_key'];

/** The methods in words (history lines: "Signed in · security key"). */
export const SHORT: Record<string, string> = {
  password: 'password',
  totp: 'authenticator code',
  passkey_synced: 'synced passkey',
  browser_cert: 'browser certificate',
  passkey_device: 'device-bound passkey',
  security_key: 'security key',
  yubikey_cert: 'YubiKey certificate',
};

/** What a method is (and, switched off, what it would be). */
export const ABOUT: Record<string, string> = {
  password: 'the weakest method: some apps may not accept it',
  totp: 'a code from an authenticator app on your phone, after your password (or key)',
  passkey_synced: 'a passkey on your phone or laptop, synced by its maker',
  browser_cert: 'a file you install in this browser / computer',
  passkey_device: 'a passkey that never leaves its device',
  security_key: 'a touch of your YubiKey (or another security key)',
  yubikey_cert: 'a certificate kept on your YubiKey',
};

/** The history's sources (HistoryPage.unknown). */
export const SOURCES: Record<string, string> = {
  keycloak: 'sign-ins and failed sign-ins',
  opened: 'apps opened',
  audit: 'certificate and help entries',
};

const own = (o: Record<string, string>, k: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Whole days until iso (0 when past or unreadable). */
export function daysLeft(iso: string | null | undefined, nowMs: number = Date.now()): number {
  const t = iso ? new Date(iso).getTime() : NaN;
  if (isNaN(t)) return 0;
  return Math.max(0, Math.ceil((t - nowMs) / 86_400_000));
}

/** A certificate's tag. */
export function certTag(c: Pick<SignInCertRow, 'status' | 'not_after'>, nowMs: number = Date.now()): Tag {
  switch (c.status) {
    case 'valid':
      return { word: 'valid', tone: 'success' };
    case 'expiring': {
      const n = daysLeft(c.not_after, nowMs);
      return { word: n ? `expires in ${plural(n, 'day', 'days')}` : 'expires today', tone: 'warn' };
    }
    case 'expired':
      return { word: 'expired', tone: 'danger' };
    case 'revoked':
      return { word: 'revoked', tone: 'danger' };
    default:
      return { word: 'unknown', tone: 'outline' };
  }
}

export const activeCert = (c: Pick<SignInCertRow, 'status'>) => c.status === 'valid' || c.status === 'expiring';

/** The certificates of kind ('browser' | 'yubikey'), newest first. */
export function certsOf(view: Pick<SignInView, 'certificates'>, kind: string): SignInCertRow[] {
  return (view.certificates || [])
    .filter((c) => c.kind === kind)
    .sort((a, b) => String(b.not_before || '').localeCompare(String(a.not_before || '')));
}

/** A method's sub line and tag (methodRow's words, for every state). */
export function methodLine(m: SignInMethodRow, view: SignInView, mode: Mode, day: DayFn): { sub: string; tag: Tag } {
  const self = mode === 'self';
  const unknown = { sub: 'couldn’t be read right now', tag: { word: 'unknown', tone: 'warn' as Tone } };
  if (m.state === 'off') return { sub: own(ABOUT, m.id) || '', tag: { word: 'off on this server', tone: 'outline' } };
  if (m.id === 'password') {
    if (m.state === 'set') {
      const at = m.password_set_at ? day(m.password_set_at) : '';
      return {
        sub: (at ? `set ${at} · ` : '') + 'weakest: some apps may not accept it',
        tag: { word: 'set', tone: 'success' },
      };
    }
    if (m.state === 'unknown') return unknown;
    return { sub: 'not set · weakest: some apps may not accept it', tag: { word: 'none', tone: 'outline' } };
  }
  if (PASSKEY_KINDS.includes(m.id)) {
    if (m.state === 'unknown') return unknown;
    const keys = m.passkeys || [];
    if (keys.length) return { sub: '', tag: { word: String(keys.length), tone: 'success' } };
    return { sub: 'none yet', tag: { word: 'none', tone: 'outline' } };
  }
  if (m.id === 'totp') {
    if (m.state === 'unknown') return unknown;
    const apps = m.authenticators || [];
    const max = view.max_authenticators || 3;
    if (apps.length) {
      return {
        sub: 'after your password (or key)' + (apps.length >= max ? ` · ${max} set up: the most allowed` : ''),
        tag: { word: String(apps.length), tone: 'success' },
      };
    }
    return { sub: `none yet · ${ABOUT.totp}`, tag: { word: 'none', tone: 'outline' } };
  }
  if (m.id === 'browser_cert') {
    const max = view.limits?.effective?.browser_cert_max_active || 0;
    const active = view.active_browser_certs || 0;
    const sub = ABOUT.browser_cert + (max ? ` · ${active} of ${max} allowed` : '');
    if (m.state === 'unknown') return { sub, tag: unknown.tag };
    return { sub, tag: active ? { word: String(active), tone: 'success' } : { word: 'none', tone: 'outline' } };
  }
  if (m.id === 'yubikey_cert') {
    if (m.state === 'unknown') return unknown;
    const cur = certsOf(view, 'yubikey').find(activeCert);
    if (cur) return { sub: `valid until ${day(cur.not_after)}`, tag: certTag(cur) };
    return { sub: self ? 'none yet: an administrator issues it' : 'none yet', tag: { word: 'none', tone: 'outline' } };
  }
  return { sub: '', tag: { word: m.state, tone: 'outline' } };
}

export type HistoryKind = 'ok' | 'failed' | 'imp';

/** One sign-in history entry in words, its kind and where it came from. */
export function historyLine(e: Partial<HistoryEntry>): { what: string; kind: HistoryKind; where: string } {
  const ms = (Array.isArray(e.methods) ? e.methods : []).map((m) => own(SHORT, m) || m).join(' + ');
  const w = ms ? ` · ${ms}` : '';
  let t: string;
  switch (e.kind) {
    case 'sign_in':
      t = 'Signed in' + w;
      break;
    case 'step_up':
      t = 'Signed in with a stronger method' + w;
      break;
    case 'failed':
      t = 'Sign-in failed' + w + (e.reason ? `: ${e.reason}` : '');
      break;
    case 'confirmed':
      t = 'Confirmed it was you' + w;
      break;
    case 'opened':
      t = 'Opened ' + (e.app || 'an app') + w;
      break;
    case 'help':
      t = 'Help from ' + (e.by || 'an administrator');
      break;
    case 'method':
      t = 'Sign-in method';
      break;
    case 'certificate':
      t = 'Certificate';
      break;
    case 'ssh_certificate':
      t = 'SSH certificate';
      break;
    case 'impersonation':
      t = (e.by || 'Someone') + ' signed in as you' + (e.reason ? ` · “${e.reason}”` : '');
      break;
    default:
      t = String(e.kind || 'entry');
  }
  if (e.detail) t += ` · ${e.detail}`;
  const kind: HistoryKind = e.kind === 'failed' ? 'failed' : e.kind === 'impersonation' ? 'imp' : 'ok';
  const where = [e.browser, e.ip].filter(Boolean).join(' · ');
  return { what: t, kind, where };
}

/** The note naming the history sources that couldn't be read ('' when none). */
export function unknownNote(unknown: readonly string[] | null | undefined): string {
  const u = (unknown || []).map((s) => own(SOURCES, s) || s);
  if (!u.length) return '';
  return `Some of the history couldn’t be read right now (${u.join(', ')}): what’s shown may be incomplete.`;
}
