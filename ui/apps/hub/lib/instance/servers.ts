/**
 * The instance page's servers rules (web/servers.js): which servers count,
 * when an instance's "Runs on" line (and Task 6's Server card) shows, and
 * a server's name.
 */
import type { InstanceView, ServersPage, ServerView } from '@portcullis/api';

/** The servers an instance can run on: the primary and the ready workers (no cluster nodes). */
export function usableServers(page: ServersPage | undefined): ServerView[] {
  return ((page && page.servers) || []).filter((s) => s.kind !== 'cluster-node' && (s.id === 'primary' || s.state === 'ready'));
}

/**
 * servers.js shown(): with 2+ usable servers, or when the instance is on
 * a worker, was moved, or is orphaned, moving or unreachable. With the
 * primary alone there is nothing to show.
 */
export function serverShown(inst: InstanceView, page: ServersPage | undefined): boolean {
  return (
    usableServers(page).length >= 2 ||
    !!inst.server ||
    !!inst.moved_from ||
    inst.state === 'orphaned' ||
    inst.state === 'moving' ||
    inst.state === 'unreachable'
  );
}

/** servers.js serverName: "the primary" for '' or primary, else the name from the list (its id when the list doesn't have it). */
export function serverName(id: string, page: ServersPage | undefined): string {
  if (!id || id === 'primary') return 'the primary';
  const s = ((page && page.servers) || []).find((x) => x.id === id);
  return s ? s.name : id;
}

/** servers.js UNDO_DAYS: how long a move's source copy can be moved back. */
export const UNDO_DAYS = 7;

/** servers.js undoOpen: the move is less than UNDO_DAYS old. */
export function undoOpen(inst: InstanceView, now: number = Date.now()): boolean {
  const mf = inst.moved_from;
  if (!mf || !mf.at) return false;
  return now - new Date(mf.at).getTime() < UNDO_DAYS * 24 * 3600 * 1000;
}

/** A server's value in a move: '' for the primary, else its id. */
export const serverValue = (s: ServerView): string => (s.id === 'primary' ? '' : s.id);

/**
 * servers.js instanceSection's move targets: the primary and the ready
 * workers (no cluster nodes) other than the one it runs on.
 */
export function moveTargets(inst: InstanceView, page: ServersPage | undefined): ServerView[] {
  const here = inst.server && inst.server !== 'primary' ? inst.server : '';
  return usableServers(page).filter((s) => serverValue(s) !== here);
}
