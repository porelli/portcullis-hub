/**
 * A directory write's settle answer (contract §9.7: applied, why,
 * why_code) as a note: the lead is worded from why_code, never from the
 * text; a lead ending in a colon is followed by the Hub's why. 9a and 9c
 * use it after their writes.
 */

export type AppliedReason =
  | 'pending_sync'
  | 'ldap_down'
  | 'timed_out'
  | 'request_gone'
  | 'no_store'
  | 'refused'
  | 'eval_error'
  | 'group_problems';

export type AppliedNote = { tone: 'warn' | 'info'; text: string };

const LEADS: Partial<Record<AppliedReason, { lead: string; tone: AppliedNote['tone'] }>> = {
  pending_sync: { lead: 'Saved, not applied yet: it applies at the next directory sync.', tone: 'info' },
  ldap_down: { lead: 'Saved, not applied yet: LLDAP can’t be reached right now.', tone: 'warn' },
  timed_out: { lead: 'Saved; applying it goes on in the background.', tone: 'info' },
  group_problems: { lead: 'Applied, with problems:', tone: 'warn' },
};
const OTHER = { lead: 'Saved, not applied yet:', tone: 'warn' as const };

export function appliedNote(
  res: { applied?: unknown; why?: unknown; why_code?: unknown } | null | undefined
): AppliedNote | undefined {
  if (!res || typeof res !== 'object') return undefined;
  const why = typeof res.why === 'string' ? res.why.trim() : '';
  if (res.applied === true && !why) return undefined;
  if (res.applied !== false && res.applied !== true) return undefined;
  const code = typeof res.why_code === 'string' ? res.why_code : '';
  const l = (Object.prototype.hasOwnProperty.call(LEADS, code) && LEADS[code as AppliedReason]) || OTHER;
  const text = l.lead.endsWith(':') ? (why ? `${l.lead} ${why}` : l.lead.slice(0, -1) + '.') : l.lead;
  return { tone: l.tone, text };
}
