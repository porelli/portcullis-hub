/**
 * A revoke whose answer was lost (no HTTP status: the connection broke;
 * 5xx: the Hub restarted or stands by — a server revoke rotates the
 * cluster's tokens, the API servers restart and the Hub can lose its
 * Lease): its outcome is asked of the Hub, as `./portcullis node revoke`
 * does. The old web/servers.js revokeOutcome, case for case.
 *
 * GET /api/servers every 3 s for at most 30 min:
 * - revoked and confirmed → "Revoked.", or parked (problem.code
 *   revoke_parked) → "Revoked (parked): <error>";
 * - gone, when it was listed before → "Revoked: <name> is no longer listed.";
 * - revoked but not confirmed, removing or enrolling, or the Hub not
 *   answering → wait;
 * - listed as ready or offline for 2 min → the revoke wasn't recorded:
 *   revoke it again (a repeated revoke needs a new fresh sign-in, so the
 *   page asks);
 * - 30 min → unknown.
 *
 * It only GETs: the revoke is never sent again. No branch reads the error
 * text (the parked line is only shown).
 */
import { api, unwrap, SessionLostError, type ServersPage } from '@portcullis/api';

export type RevokeState = 'gone' | 'revoked' | 'parked' | 'unrevoked' | 'unknown';
export interface RevokeOutcome {
  state: RevokeState;
  text: string;
  tone: 'success' | 'warn' | 'danger';
}

export interface RevokeDeps {
  /** GET /api/servers. */
  get?: () => Promise<ServersPage>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** A server's name for the texts (default: the id). */
  name?: (id: string) => string;
}

export const REVOKE_POLL_MS = 3000;
export const REVOKE_UNREVOKED_MS = 2 * 60 * 1000;
export const REVOKE_GIVE_UP_MS = 30 * 60 * 1000;

const readServers = async () => unwrap<ServersPage>(await api.GET('/api/servers', {}));
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Follows a lost revoke of server id (listed: it was in the list before the revoke). */
export async function revokeOutcome(id: string, listed: boolean, d: RevokeDeps = {}): Promise<RevokeOutcome> {
  const get = d.get || readServers;
  const sleep = d.sleep || pause;
  const now = d.now || (() => Date.now());
  const name = d.name || ((x: string) => x);
  const start = now();
  let unrevoked: number | null = null;
  while (now() - start < REVOKE_GIVE_UP_MS) {
    let pg: ServersPage | null | undefined = null;
    let answered = false;
    // Nothing is read while the tab is hidden.
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      await sleep(REVOKE_POLL_MS);
      continue;
    }
    try {
      pg = await get();
      answered = true;
    } catch (e) {
      if (e instanceof SessionLostError) throw e; // no outcome: stop asking
      answered = false; // the Hub isn't answering: wait
    }
    if (answered) {
      const s = ((pg && pg.servers) || []).find((x) => x.id === id) || null;
      if (!s && listed)
        return {
          state: 'gone',
          text: 'Revoked: ' + name(id) + ' is no longer listed.',
          tone: 'success',
        };
      if (s && s.state === 'revoked' && s.revoke_confirmed) {
        return s.problem?.code === 'revoke_parked'
          ? {
              state: 'parked',
              text: 'Revoked (parked): ' + (s.error || ''),
              tone: 'warn',
            }
          : { state: 'revoked', text: 'Revoked.', tone: 'success' };
      }
      if (s && (s.state === 'ready' || s.state === 'offline')) {
        if (unrevoked === null) unrevoked = now();
        if (now() - unrevoked >= REVOKE_UNREVOKED_MS) {
          return {
            state: 'unrevoked',
            text:
              'The Hub lists ' +
              name(id) +
              ' as ' +
              s.state +
              ": its revoke wasn't recorded. Revoke it again (a finished revoke answers at once).",
            tone: 'danger',
          };
        }
      } else {
        unrevoked = null;
      }
    }
    await sleep(REVOKE_POLL_MS);
  }
  return {
    state: 'unknown',
    text: 'The outcome of the revoke of ' + name(id) + " isn't known after 30 min: check this list again.",
    tone: 'danger',
  };
}
