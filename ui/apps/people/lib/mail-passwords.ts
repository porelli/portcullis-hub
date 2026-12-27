/**
 * A mail password's words (contract §19.9): read from `state` only, never
 * the old `status`. An unknown state is "unknown" and not active: it
 * gets no Revoke (fail closed).
 */
import type { MailPasswordView } from '@portcullis/api';

export type MailTone = 'ok' | 'warn' | 'danger' | 'off';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A YYYY-MM-DD day (a calendar date: no zone) as "3 Dec 2026"; '' when malformed. */
export function calendarDay(d: string | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || '');
  const mon = m ? Number(m[2]) : 0;
  if (!m || mon < 1 || mon > 12 || Number(m[3]) < 1 || Number(m[3]) > 31) return '';
  return `${Number(m[3])} ${MONTHS[mon - 1]} ${m[1]}`;
}

export function passwordStateWords(p: Pick<MailPasswordView, 'state' | 'voided_reason' | 'voided_on'>): {
  word: string;
  tone: MailTone;
} {
  switch (p.state) {
    case 'active':
      return { word: '', tone: 'ok' };
    case 'unconfirmed':
      return { word: 'not confirmed: the mail server can’t be read', tone: 'warn' };
    case 'reset_by_restore':
      return { word: 'reset by a restore', tone: 'danger' };
    case 'provider_changed': {
      // Plan 9e: the day comes from voided_on, never voided_reason's text.
      const on = calendarDay(p.voided_on);
      if (on) return { word: `the mail server changed on ${on}: create a new mail password`, tone: 'danger' };
      return { word: p.voided_reason || 'the mail provider changed', tone: 'danger' };
    }
    default:
      return { word: 'unknown', tone: 'off' };
  }
}

/** Active (it gets Revoke): active and unconfirmed only. */
export function isActive(p: Pick<MailPasswordView, 'state'>): boolean {
  return p.state === 'active' || p.state === 'unconfirmed';
}

/** "created 2 Mar · expires 1 Jun" / "created 2 Mar · no expiry". */
export function mailMeta(
  p: Pick<MailPasswordView, 'created_at' | 'expires_at'>,
  day: (iso: string | null | undefined) => string
): string {
  return `created ${day(p.created_at)} · ` + (p.expires_at ? `expires ${day(p.expires_at)}` : 'no expiry');
}
