/**
 * Sign-in history in words (web/access.js, ported verbatim): the method
 * words, the unreadable-source words, an entry's "what" line and each
 * kind's icon and badge.
 */
import {
  BadgeCheck,
  CheckCircle2,
  ExternalLink,
  Eye,
  KeyRound,
  LifeBuoy,
  LogIn,
  ShieldCheck,
  Terminal,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import type { HistoryEntry } from '@portcullis/api';

/** One page of history (?limit=). */
export const HISTORY_PAGE = 20;

/** The methods in words (as the person's own Sign-in page). */
export const SHORT: Readonly<Record<string, string>> = {
  password: 'password',
  totp: 'authenticator code',
  passkey_synced: 'synced passkey',
  browser_cert: 'browser certificate',
  passkey_device: 'device-bound passkey',
  security_key: 'security key',
  yubikey_cert: 'YubiKey certificate',
};

/** A history source the Hub couldn't read right now (HistoryPage.unknown), in words. */
export const SOURCES: Readonly<Record<string, string>> = {
  keycloak: 'sign-ins and failed sign-ins',
  opened: 'apps opened',
  audit: 'certificate and help entries',
};

const own = (m: Readonly<Record<string, string>>, k: string) =>
  Object.prototype.hasOwnProperty.call(m, k) ? m[k] : undefined;

/** The old whatText(): an entry in words, case for case. */
export function whatText(e: HistoryEntry): string {
  const ms = (e.methods || []).map((m) => own(SHORT, m) || m).join(' + ');
  const with_ = ms ? ' · ' + ms : '';
  let t: string;
  switch (e.kind) {
    case 'sign_in':
      t = 'Signed in' + with_;
      break;
    case 'step_up':
      t = 'Signed in with a stronger method' + with_;
      break;
    case 'failed':
      t = 'Sign-in failed' + with_ + (e.reason ? ': ' + e.reason : '');
      break;
    case 'confirmed':
      t = 'Confirmed it was them' + with_;
      break;
    case 'opened':
      t = 'Opened ' + (e.app || 'an app') + with_;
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
      t = (e.by || 'Someone') + ' signed in as them' + (e.reason ? ' · “' + e.reason + '”' : '');
      break;
    default:
      t = String(e.kind || 'entry');
  }
  if (e.detail) t += ' · ' + e.detail;
  return t;
}

/** An unreadable source in words (an unknown one as given). */
export const sourceWords = (s: string) => own(SOURCES, s) || s;

export interface KindStyle {
  icon: LucideIcon;
  variant: 'danger' | 'warn' | 'secondary';
  /** A badge word beside the line (failed only). */
  word?: string;
}

/** Each kind's icon and tone: failed red, impersonation amber (Eye, as on Live), the rest neutral. */
export const KIND_STYLE: Readonly<Record<HistoryEntry['kind'], KindStyle>> = {
  sign_in: { icon: LogIn, variant: 'secondary' },
  step_up: { icon: ShieldCheck, variant: 'secondary' },
  failed: { icon: XCircle, variant: 'danger', word: 'failed' },
  confirmed: { icon: CheckCircle2, variant: 'secondary' },
  opened: { icon: ExternalLink, variant: 'secondary' },
  help: { icon: LifeBuoy, variant: 'secondary' },
  method: { icon: KeyRound, variant: 'secondary' },
  certificate: { icon: BadgeCheck, variant: 'secondary' },
  ssh_certificate: { icon: Terminal, variant: 'secondary' },
  impersonation: { icon: Eye, variant: 'warn' },
};

/** A kind's style; a kind this UI doesn't know yet is neutral. */
export function kindStyle(kind: string): KindStyle {
  return Object.prototype.hasOwnProperty.call(KIND_STYLE, kind)
    ? KIND_STYLE[kind as HistoryEntry['kind']]
    : { icon: LogIn, variant: 'secondary' };
}
