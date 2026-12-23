/**
 * The AI tab's model: companion facts, activity rows, and helpers.
 */
import type { InstanceView, AccessLine, InstanceAIView } from '@portcullis/api';

export interface CompanionFacts {
  mcpUrl: string;
  server: string;
  identity: string;
  people: string;
  credentials: string;
  asksToConfirm: string;
  neverAllowed: string;
}

export interface ActivityRow {
  time: string;
  person: string;
  client: string;
  what: string;
  decision: string;
}

/**
 * companionFacts: MCP URL, Server, Identity, People, Credentials, Asks to confirm, Never allowed.
 */
export function companionFacts(c: any): CompanionFacts {
  const people = c.people_all
    ? 'Everyone'
    : c.people && c.people.length > 0
      ? c.people.join(', ')
      : '—';

  const credentials =
    c.credentials.being_revoked > 0
      ? `${c.credentials.active} active, ${c.credentials.being_revoked} being revoked`
      : `${c.credentials.active} active`;

  const asksToConfirm = c.asks_to_confirm && c.asks_to_confirm.length > 0 ? c.asks_to_confirm.join(', ') : '—';

  const neverAllowed = c.never_allowed && c.never_allowed.length > 0 ? c.never_allowed.join(', ') : '—';

  return {
    mcpUrl: c.mcp_url,
    server: c.server,
    identity: c.identity,
    people,
    credentials,
    asksToConfirm,
    neverAllowed,
  };
}

/**
 * activityRow: {time, person: e.user || '(no valid token)', client: e.client || 'unknown', what, decision}.
 */
export function activityRow(e: AccessLine): ActivityRow {
  return {
    time: e.time,
    person: e.user || '(no valid token)',
    client: e.client || 'unknown',
    what: e.tool || '',
    decision: e.decision,
  };
}

/**
 * restartWarning: the drawn "The app is running: switching AI support on or off, or changing its mode, restarts it (its router labels change)." while it's enabled.
 */
export function restartWarning(inst: InstanceView): string | null {
  if (!inst.status || inst.status.job !== 'running') return null;
  return 'The app is running: switching AI support on or off, or changing its mode, restarts it (its router labels change).';
}
