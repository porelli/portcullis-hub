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

/** A worker's name from the list (its id when the list doesn't have it). */
export function serverName(id: string, page: ServersPage | undefined): string {
  const s = ((page && page.servers) || []).find((x) => x.id === id);
  return s ? s.name : id;
}
