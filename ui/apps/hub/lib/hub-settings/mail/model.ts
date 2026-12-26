/**
 * Settings → Mail's pure model (contract §19.9; the old web/mail.js): the
 * slot's state, the domain badges, the provider's words and the section's
 * status line. Every text built here from the Hub's or the provider's
 * values (labels, versions, the void's error, usernames) is a plain
 * string, rendered as text, never as markup.
 */
import type {
  MailDomainView,
  MailPendingView,
  MailProviderSummary,
  MailSettingsView,
  MailStatusView,
} from '@portcullis/api';

export const GiB = 1024 * 1024 * 1024;

export const OFF_TEXT = 'Mail is off: run ./portcullis mail enable on the host';
export const KUBE_TEXT = "Mail isn't available on Kubernetes yet (Docker or rootless Podman only)";
export const DRAIN_WARNING =
  'Turning mail off removes the MX after the MTA-STS max_age (up to 7 days); mail sent meanwhile is still received.';

/** The void's second sentence (the mockup's). */
export const VOID_AFTER = "People can't sign in to mail until it succeeds.";

export type SlotState = 'kube' | 'closed' | 'none' | 'wired';

/**
 * The mail slot's state: Kubernetes first, then mail off (closed), then
 * nothing wired (none: no status, or a status without a provider), else
 * wired.
 */
export function slotState(
  v: Pick<MailSettingsView, 'mail' | 'kubernetes'>,
  status: Pick<MailStatusView, 'provider'> | null | undefined
): SlotState {
  if (v.kubernetes) return 'kube';
  if (v.mail !== 'on') return 'closed';
  if (!status || !status.provider) return 'none';
  return 'wired';
}

export interface DomainBadge {
  word: 'on' | 'draining' | 'off';
  variant: 'success' | 'warn' | 'secondary';
}

/** A domain's Mail badge (the old stateOf): on, draining, anything else off. */
export function domainState(s: string): DomainBadge {
  if (s === 'on') return { word: 'on', variant: 'success' };
  if (s === 'draining') return { word: 'draining', variant: 'warn' };
  return { word: 'off', variant: 'secondary' };
}

/** The mode badge: "<mode> · held" while held. */
export function modeWord(p: Pick<MailProviderSummary, 'mode' | 'held'>): string {
  return p.held ? p.mode + ' · held' : p.mode;
}

/**
 * "A void of every mail password is owed (<reason>)[: <error>]. People
 * can't sign in to mail until it succeeds." ('' when none is owed).
 */
export function voidText(p: Pick<MailProviderSummary, 'void'>): string {
  const v = p.void;
  if (!v) return '';
  return (
    'A void of every mail password is owed (' + v.reason + ')' + (v.error ? ': ' + v.error : '') + '. ' + VOID_AFTER
  );
}

/** "carla (mail passwords revoked), erin (revoking failed: retrying)". */
export function pendingWho(pr: Pick<MailPendingView, 'accounts'>): string {
  return (pr.accounts || [])
    .map((a) => a.username + ' (' + (a.revoked ? 'mail passwords revoked' : 'revoking failed: retrying') + ')')
    .join(', ');
}

/** The groups field's placeholder: who gets an address when it is empty. */
export function groupsHint(d: Pick<MailDomainView, 'main'>): string {
  return d.main ? 'every mailbox (main domain)' : 'nobody (added domain)';
}

/** Bytes as GiB (a number, not rounded). */
export function gib(bytes: number): number {
  return bytes / GiB;
}

/** GiB (as typed, or a number) as bytes, rounded, as readSettings did (NaN stays NaN). */
export function bytesOf(g: string | number): number {
  const n = typeof g === 'number' ? g : Number(String(g).trim());
  return Math.round(n * GiB);
}

const plural = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many);

/** The provider's mailbox count when status.status gives one, else null. */
function mailboxCount(status: MailStatusView | null | undefined): number | null {
  const s = status?.status as unknown;
  if (!s || typeof s !== 'object') return null;
  const n = (s as Record<string, unknown>).mailboxes;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * The section's status line: "Stalwart 0.13.2 is the mail server · mail on
 * for 2 of 3 domains · 14 mailboxes" (the mailbox part only when
 * status.status gives a count); "Mail isn't available on Kubernetes yet",
 * "Mail is off" or "No mail server is wired" in those states.
 */
export function mailStatusLine(
  v: Pick<MailSettingsView, 'mail' | 'kubernetes' | 'domains'>,
  status: MailStatusView | null | undefined
): string {
  switch (slotState(v, status)) {
    case 'kube':
      return "Mail isn't available on Kubernetes yet";
    case 'closed':
      return 'Mail is off';
    case 'none':
      return 'No mail server is wired';
  }
  const p = status!.provider!;
  const name = [p.label || p.template, p.version].filter(Boolean).join(' ');
  const domains = v.domains || [];
  const on = domains.filter((d) => d.state === 'on').length;
  let line = name + ' is the mail server · mail on for ' + on + ' of ' + plural(domains.length, 'domain', 'domains');
  const n = mailboxCount(status);
  if (n !== null) line += ' · ' + plural(n, 'mailbox', 'mailboxes');
  return line;
}
