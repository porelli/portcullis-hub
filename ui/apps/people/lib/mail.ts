/**
 * One's own mail passwords (Plan 9e; the old mysignin.js mail
 * functions). Only `state === 'active'` counts towards the limit or gets
 * Revoke: an unknown or missing state never does (fail closed).
 */
import type { MyMailView } from '@portcullis/api';

/** The one line of settings under a new password (the old mailSettingsText). */
export function mailSettingsText(v: Pick<MyMailView, 'server' | 'imaps' | 'submissions' | 'username'>): string {
  return `IMAP ${v.server}:${v.imaps} SSL/TLS · SMTP ${v.server}:${v.submissions} SSL/TLS · username ${v.username}`;
}

/** The active mail passwords (state active only). */
export function activeCount(v: Pick<MyMailView, 'passwords'>): number {
  return (v.passwords || []).filter((p) => p.state === 'active').length;
}

/** At the limit: + New is locked. A missing or odd limit locks it too (fail closed). */
export function mailFull(v: Pick<MyMailView, 'passwords' | 'max_passwords'>): boolean {
  const max = typeof v.max_passwords === 'number' && v.max_passwords > 0 ? v.max_passwords : 0;
  return activeCount(v) >= max;
}

/** The Expires choices (value, words). */
export const EXPIRY = [
  ['none', 'never'],
  ['90d', 'after 90 days'],
  ['1y', 'after 1 year'],
] as const;

export type Expiry = (typeof EXPIRY)[number][0];
