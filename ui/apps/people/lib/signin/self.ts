/**
 * One's own Sign-in page (Plan 9e): the old mysignin.js self-mode rules,
 * pure. Every offer is a hint for what to draw; the Hub refuses each
 * route on its own (RefuseWhileImpersonated, the managed names, the
 * switched-off methods).
 */
import type { MySignIn } from '@portcullis/api';

export type SelfOffers = {
  password: boolean;
  addPasskey: boolean;
  rename: boolean;
  authenticators: boolean;
  createBrowser: boolean;
  revokeOwnBrowser: boolean;
  renew: boolean;
  managed: boolean;
};

/** The methods' strength in tenths (contract §8.1; the old TENTHS). */
export const TENTHS: Record<string, number> = {
  password: 10,
  totp: 15,
  passkey_synced: 25,
  browser_cert: 25,
  passkey_device: 30,
  security_key: 35,
  yubikey_cert: 40,
};

const own = (o: Record<string, number>, k: string): number =>
  (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : 0) ?? 0;

/** An authenticator code's strength: the add-stronger cap's bar. */
const TOTP_TENTHS = 15;

const NONE: SelfOffers = {
  password: false,
  addPasskey: false,
  rename: false,
  authenticators: false,
  createBrowser: false,
  revokeOwnBrowser: false,
  renew: false,
  managed: false,
};

/** admin, portcullis-hub and every portcullis-* name: managed from the server. */
export function protectedName(u: string | null | undefined): boolean {
  const n = String(u ?? '').toLowerCase();
  return n === 'admin' || n === 'portcullis-hub' || n.startsWith('portcullis-');
}

/**
 * The old offers() in self mode: every field false while readOnlyBy is
 * set (an administrator signed in as you); a server-managed account gets
 * only addPasskey, rename and managed. A method is on only when the view
 * says so (`on` and not `off`); anything unknown offers nothing.
 */
export function selfOffers(
  view: Pick<MySignIn, 'user' | 'methods'>,
  readOnlyBy: string | null | undefined
): SelfOffers {
  if (readOnlyBy) return { ...NONE };
  const prot = protectedName(view.user);
  const on = (id: string) => (view.methods || []).some((m) => m.id === id && m.on === true && m.state !== 'off');
  return {
    password: on('password') && !prot,
    addPasskey: true,
    rename: true,
    authenticators: on('totp') && !prot,
    createBrowser: on('browser_cert') && !prot,
    revokeOwnBrowser: !prot,
    renew: on('yubikey_cert') && !prot,
    managed: prot,
  };
}

/** The account page (where passkeys are added): https only, http only on a plain-http page; else ''. */
export function accountURL(view: Pick<MySignIn, 'account_url'>, protocol?: string): string {
  const u = String(view?.account_url ?? '');
  const proto = protocol ?? (typeof location !== 'undefined' ? location.protocol : 'https:');
  try {
    const p = new URL(u);
    if (p.protocol === 'https:' && /^https:\/\//i.test(u)) return u;
    if (p.protocol === 'http:' && /^http:\/\//i.test(u) && proto === 'http:') return u;
  } catch {
    /* not a URL */
  }
  return '';
}

/** + Add authenticator app is offered unless the add-stronger cap refuses it (the old mayAddCode). */
export function mayAddCode(view: Pick<MySignIn, 'add_stronger' | 'methods'>): boolean {
  if (view.add_stronger === true) return true;
  return (view.methods || []).some((m) => m.state === 'set' && own(TENTHS, m.id) >= TOTP_TENTHS);
}

/** D26 before the window: '' = go ahead, else the Hub's refusal (the old certFreshProblem in self mode). */
export function certFreshProblem(view: Pick<MySignIn, 'cert_fresh' | 'cert_fresh_refusal' | 'methods'>): string {
  const ok = view.cert_fresh || [];
  const refusal = view.cert_fresh_refusal || 'creating a certificate needs a passkey or YubiKey sign-in';
  if (!ok.length) return refusal;
  const mine = (view.methods || []).filter((m) => m.state === 'set').map((m) => m.id);
  return ok.some((m) => mine.includes(m)) ? '' : refusal;
}

/** The new password's rules before the window (the old passwordGo). */
export function passwordProblem(a: string, b: string): string {
  if (a.length < 12 || a.length > 128) return 'The password must be 12 to 128 characters.';
  if (a !== b) return 'The two passwords differ.';
  return '';
}

/** A whole number of days, 1 to max (the old createGo). */
export function daysProblem(raw: string, max: number): string {
  const s = String(raw ?? '').trim();
  const days = /^\d+$/.test(s) ? Number(s) : NaN;
  if (!(days >= 1 && days <= max)) return `Pick 1 to ${max} days.`;
  return '';
}

/** The browser certificates against the limit. */
export function browserCertLimit(view: Pick<MySignIn, 'active_browser_certs' | 'limits'>): {
  active: number;
  max: number;
  full: boolean;
} {
  const active = view.active_browser_certs || 0;
  const max = view.limits?.effective?.browser_cert_max_active || 0;
  return { active, max, full: max > 0 && active >= max };
}

/** The download's name (the old safeFilename): [A-Za-z0-9._-] only, never a dot file. */
export function safeFilename(s: string | null | undefined): string {
  const n = String(s ?? '').replace(/[^A-Za-z0-9._-]/g, '');
  return n && !n.startsWith('.') ? n : 'browser-certificate.p12';
}

export type AuthDone = 'add' | 'replace' | 'remove';

const AUTH_DONE: Record<AuthDone, string> = {
  add: 'Authenticator app added.',
  replace: 'Authenticator app replaced.',
  remove: 'Authenticator app removed.',
};

/**
 * The words after an authenticator action (the old kcAction): Keycloak's
 * kc_action_status, and the second-app advice after the first add.
 */
export function authActionWords(
  what: AuthDone,
  status: string,
  before: number,
  after: number
): {
  text: string;
  ok: boolean;
} {
  if (status === 'success') {
    const advice =
      what === 'add' && before === 0 && after === 1
        ? ' Add a second one (another phone, or a password manager) so you can still sign in if you lose this one.'
        : '';
    return { text: AUTH_DONE[what] + advice, ok: true };
  }
  if (status === 'cancelled') return { text: 'Nothing changed.', ok: true };
  return { text: 'That didn’t work: nothing changed.', ok: false };
}
