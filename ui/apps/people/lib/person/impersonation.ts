/**
 * Signing in as someone else from a person's page (the old mysignin.js
 * impersonationHtml / openImpersonate / stopImpersonation): the words,
 * all times in UTC (the Hub's impersonation times are UTC, never the
 * local or Hub zone), the reason rule, the refusal words by code, and the
 * one stored value: the start this tab sent the top window to.
 */
import { utcHHMM } from '@portcullis/ui';
import type { ImpersonationView } from '@portcullis/api';

/** Minutes left, rounded up, at least 1 while it runs; 0 once it ended or for a bad time. */
export function minutesLeft(until: string, now: number): number {
  const t = new Date(until).getTime();
  if (isNaN(t)) return 0;
  const rem = t - now;
  return rem <= 0 ? 0 : Math.max(1, Math.ceil(rem / 60000));
}

/** "18 min left". */
export function minutesLeftWords(until: string, now: number): string {
  return `${minutesLeft(until, now)} min left`;
}

/** "alice is signed in as bob since 10:02 UTC · reason “…” · 18 min left (until 10:32 UTC)". */
export function runningLine(
  run: Pick<ImpersonationView, 'admin' | 'person' | 'reason' | 'started' | 'until'>,
  now: number
): string {
  return (
    `${run.admin} is signed in as ${run.person} since ${utcHHMM(run.started)} · reason “${run.reason}” · ` +
    `${minutesLeftWords(run.until, now)} (until ${utcHHMM(run.until)})`
  );
}

// The start's rule 4: trimmed, 3–200 code points, one line, no control or bidi character.
const REASON_BAD = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
export const REASON_PROBLEM = 'Type a reason (3–200 characters, one line).';

/** Why r isn't a reason ('' when it is). */
export function reasonProblem(r: string): string {
  const t = String(r || '').trim();
  const n = Array.from(t).length;
  return n < 3 || n > 200 || REASON_BAD.test(t) ? REASON_PROBLEM : '';
}

// The words after "Signing in as <u> isn’t possible: ", by the Hub's code.
const WHY: Record<string, (u: string) => string> = {
  target_admin: (u) => `${u} is an administrator.`,
  switched_off: () => 'it is switched off (Hub → Settings → Sign-in).',
  self: () => 'you can’t sign in as yourself.',
  no_yubikey: () => 'it needs security keys or YubiKey certificates switched on.',
  protected: (u) => `${u}’s account is protected.`,
  disabled: (u) => `${u}’s account is disabled.`,
  caller_running: () => 'you are signed in as someone else right now: Stop that first.',
  target_running: (u) => `someone is signed in as ${u} right now.`,
  unfinished: (u) => `${u} has an unfinished sign-in step (a setup link?): finish or cancel it first.`,
  admins_only: () => 'only administrators can.',
  reason: () => 'type a reason (3–200 characters, one line).',
  no_session: () => 'your sign-in can’t be read: sign in again.',
  unavailable: () => 'it can’t be checked right now: try again later.',
};

/**
 * The refusal words for a code. With no code, the Hub's text (when there
 * is one) follows "isn’t possible: "; an unknown code reads "right now".
 */
export function refusalWords(code: string | null | undefined, user: string, text?: string): string {
  const head = `Signing in as ${user} isn’t possible`;
  const c = code || '';
  if (c && Object.prototype.hasOwnProperty.call(WHY, c)) return `${head}: ${WHY[c]!(user)}`;
  const t = (text || '').trim().replace(/\.$/, '');
  if (!c && t) return `${head}: ${t}.`;
  return `${head} right now.`;
}

/** The start URL the Hub answered: https only (http only on a plain-http page, the harness). */
export function nextURL(u: unknown, pageProtocol: string): string {
  const s = String(u || '');
  if (/^https:\/\//i.test(s)) return s;
  if (/^http:\/\//i.test(s) && pageProtocol === 'http:') return s;
  return '';
}

/** The top window's navigation (an object so tests can spy on it; jsdom's location can't be replaced). */
export const topWindow = {
  assign(url: string): void {
    window.location.assign(url);
  },
  protocol(): string {
    return window.location.protocol;
  },
};

export const IMP_KEY = 'portcullis-imp-start';
export interface StartRecord {
  user: string;
  id: string;
}

/**
 * The start this tab sent the top window to (session storage; no secret:
 * the id is not a bearer). Coming back while that start is still listed
 * as running means its link didn't open the session.
 */
export const startRecord = {
  get(): StartRecord | null {
    try {
      const j: unknown = JSON.parse(sessionStorage.getItem(IMP_KEY) || 'null');
      if (!j || typeof j !== 'object') return null;
      const { user, id } = j as Record<string, unknown>;
      return typeof user === 'string' && typeof id === 'string' ? { user, id } : null;
    } catch {
      return null;
    }
  },
  set(r: StartRecord): void {
    try {
      sessionStorage.setItem(IMP_KEY, JSON.stringify({ user: r.user, id: r.id }));
    } catch {
      /* no notice then */
    }
  },
  forget(): void {
    try {
      sessionStorage.removeItem(IMP_KEY);
    } catch {
      /* nothing kept */
    }
  },
};

/** The views' max_minutes when 1–30, else 30. */
export function maxMinutesOf(n: number | null | undefined): number {
  const v = Number(n) | 0;
  return v >= 1 && v <= 30 ? v : 30;
}
