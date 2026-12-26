/**
 * A mail password's words (contract §19.9): read from `state` only, never
 * the old `status`. An unknown state is "unknown" and not active: it
 * gets no Revoke (fail closed).
 */
import type { MailPasswordView } from '@portcullis/api';

export type MailTone = 'ok' | 'warn' | 'danger' | 'off';

export function passwordStateWords(p: Pick<MailPasswordView, 'state' | 'voided_reason'>): {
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
    case 'provider_changed':
      return { word: p.voided_reason || 'the mail provider changed', tone: 'danger' };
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
