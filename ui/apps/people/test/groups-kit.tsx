/**
 * Plan 9c's group-page test kit: the page over the live directory read,
 * and the reads a group's page makes besides the directory.
 */
import { useDirectory } from '@portcullis/ui';
import { json } from '../../../packages/ui/test/session-fixture';
import type { Route } from '../../../packages/ui/test/session-fixture';
import { GroupPage } from '../components/groups/group-page';
import { GROUPS, NEXTCLOUD, NEXTCLOUD_USES, groupsDirectory } from './groups-data';

export function LiveGroup({ name, pick }: { name: string; pick?: string }) {
  const q = useDirectory();
  return q.data ? <GroupPage name={name} dir={q.data} pick={pick} /> : null;
}

export const emptyUses = () => ({ apps: [], settings: [], permissions: [], ssh: [] });

export const MAIL_OFF = { mail: 'off', kubernetes: false, domains: [], lists: [] };

/** Uses (the mockup's for users_nextcloud-family, else nothing), an empty History and mail off. */
export function pageRoutes(g: string, more: Record<string, Route> = {}): Record<string, Route> {
  return {
    [`GET /api/directory/groups/${encodeURIComponent(g)}/uses`]: () =>
      json(g === NEXTCLOUD ? NEXTCLOUD_USES : emptyUses()),
    'GET /api/directory/audit': () => json([]),
    'GET /api/mail/settings': () => json(MAIL_OFF),
    ...more,
  };
}

/** The sample directory with g in place of its namesake (or added). */
export const withGroup = (g: (typeof GROUPS)[number]) => () =>
  groupsDirectory({
    groups: GROUPS.some((x) => x.name === g.name) ? GROUPS.map((x) => (x.name === g.name ? g : x)) : [...GROUPS, g],
  });
