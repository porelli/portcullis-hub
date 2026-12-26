/**
 * What a viewer sees on a person's page (the mockup's comparison of bob,
 * dana and alice): read only from the server's `can` flags and `self`,
 * never guessed from roles. A missing `can`, a non-boolean or an unknown
 * key shows nothing: these are hints for what to draw, the Hub still
 * refuses.
 */
import type { DirectoryPeopleUser, DirectoryUser, PersonCan, components } from '@portcullis/api';
import type { Roles } from '@portcullis/ui';

/** A person from either directory view (admins get DirectoryUser). */
export type PersonUser = DirectoryUser | DirectoryPeopleUser;

/** A directory field (both views draw the same shape). */
export type PersonField = components['schemas']['DirectoryField'];

export type Sections = {
  details: true;
  edit: boolean;
  markVerified: boolean;
  groups: true;
  addToGroup: boolean;
  apps: boolean;
  /** 'link': one's own page (a card to /signin/); 'card': the person's Sign-in card. */
  signin: 'card' | 'link' | null;
  mail: boolean;
  access: boolean;
  history: boolean;
  delete: boolean;
  invite: boolean;
  /** Why the details are locked, in words (a .locked9 line). */
  lockedReason?: string;
};

const CAN_KEYS = ['edit', 'mark_verified', 'delete', 'add_to_group', 'invite', 'sign_in', 'apps', 'history'] as const;

/** The known flags, each true only when the server sent exactly true. */
export function canOf(u: { can?: unknown } | null | undefined): PersonCan {
  const raw = u && typeof u.can === 'object' && u.can !== null ? (u.can as Record<string, unknown>) : {};
  const out = {} as PersonCan;
  for (const k of CAN_KEYS) out[k] = raw[k] === true;
  return out;
}

/**
 * The sections of u's page for the viewer me. permissionGroups: the groups
 * that grant a directory permission (the view's `permissions` keys), for
 * the delegate's lock reason only.
 */
export function sectionsFor(
  u: PersonUser,
  me: string,
  roles: Roles,
  permissionGroups: ReadonlySet<string> = new Set()
): Sections {
  const can = canOf(u);
  const self = u.self === true || (!!me && u.username.toLowerCase() === me.toLowerCase());
  const helps = !self && can.sign_in;
  const s: Sections = {
    details: true,
    edit: can.edit,
    markVerified: can.mark_verified,
    groups: true,
    addToGroup: can.add_to_group,
    apps: can.apps,
    signin: self ? 'link' : can.sign_in ? 'card' : null,
    mail: helps,
    access: helps,
    history: can.history,
    delete: can.delete,
    invite: can.invite,
  };
  if (!can.edit) {
    const delegate = !roles.admin && roles.perms.size > 0;
    const inPermGroup = (u.groups || []).some((g) => permissionGroups.has(g));
    if (self) s.lockedReason = 'Your details are changed by an admin or a delegate with Edit details.';
    else if (delegate && (u.admin === true || inPermGroup || !!u.protected)) {
      s.lockedReason = `Only an admin can change ${u.username}: delegates never act on administrators or members of a permission group.`;
    }
  }
  return s;
}

/** The person named name in users (exact, else case-insensitive), or undefined. */
export function findPerson<T extends { username: string }>(
  users: readonly T[] | null | undefined,
  name: string
): T | undefined {
  const list = users || [];
  return list.find((u) => u.username === name) || list.find((u) => u.username.toLowerCase() === name.toLowerCase());
}
