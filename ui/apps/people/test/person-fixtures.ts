/**
 * The person page's vitest fixtures (the mockup's people): alice (admin),
 * dana (a delegate in helpers), bob (no rights), carol (created by dana),
 * gina (admin) and the built-in admin. Each viewer's directory carries the
 * `can` the Hub computes for that viewer.
 */
import { afterAll, beforeAll } from 'vitest';
import { waitFor } from '@testing-library/react';

/** next.config.ts's trailingSlash: true, as the build sets it for next/link (call at a test file's top). */
export function withTrailingSlash(): void {
  beforeAll(() => {
    process.env.__NEXT_TRAILING_SLASH = '1';
  });
  afterAll(() => {
    delete process.env.__NEXT_TRAILING_SLASH;
  });
}
import type { PersonCan } from '@portcullis/api';
import { makeSession } from '../../../packages/ui/test/session-fixture';

/** The first element matching sel, once it is there. */
export async function findEl<T extends Element = HTMLElement>(root: ParentNode, sel: string): Promise<T> {
  return waitFor(() => {
    const el = root.querySelector<T>(sel as never);
    if (!el) throw new Error(`no ${sel}`);
    return el as T;
  });
}
import type { PersonField, PersonUser } from '../lib/person/viewer';

export const NONE: PersonCan = {
  edit: false,
  mark_verified: false,
  delete: false,
  add_to_group: false,
  invite: false,
  sign_in: false,
  apps: false,
  history: false,
};
export const ALL: PersonCan = {
  edit: true,
  mark_verified: true,
  delete: true,
  add_to_group: true,
  invite: true,
  sign_in: true,
  apps: true,
  history: true,
};

export const FIELDS: PersonField[] = [
  {
    name: 'manager',
    label: 'Manager',
    kind: 'person',
    values: [],
    multi: false,
    share_with_apps: false,
    admin_only: false,
  },
  {
    name: 'city',
    label: 'City',
    kind: 'list',
    values: ['Milan', 'Lyon', 'Oslo'],
    multi: false,
    share_with_apps: true,
    admin_only: false,
  },
  {
    name: 'team',
    label: 'Team',
    kind: 'list',
    values: ['family', 'work', 'guests'],
    multi: true,
    share_with_apps: false,
    admin_only: false,
  },
  {
    name: 'office',
    label: 'Office',
    kind: 'list',
    values: ['milan', 'remote'],
    multi: false,
    share_with_apps: false,
    admin_only: true,
  },
  { name: 'phone', label: 'Phone', kind: 'text', values: [], multi: false, share_with_apps: false, admin_only: false },
];

type Over = Partial<PersonUser> & { username: string };

export function person(over: Over): PersonUser {
  return {
    email: `${over.username}@example.org`,
    email_verified: true,
    display_name: '',
    created: '2026-03-02T09:00:00Z',
    groups: [],
    memberships: [],
    attrs: {},
    can: NONE,
    ...over,
  } as PersonUser;
}

export const BOB = (can: PersonCan = NONE, self = false) =>
  person({
    username: 'bob',
    display_name: 'Bob Rossi',
    email_verified: false,
    created_by: 'alice',
    groups: ['family', 'kids', 'mail_users'],
    attrs: { manager: ['alice'], city: ['Milan'], team: ['family'] },
    can,
    self,
  });
export const ALICE = (can: PersonCan = NONE, self = false) =>
  person({
    username: 'alice',
    display_name: 'Alice Martin',
    created: '2026-03-01T09:00:00Z',
    admin: true,
    groups: ['lldap_admin'],
    attrs: { city: ['Milan'], team: ['work'] },
    can,
    self,
  });
export const CAROL = (can: PersonCan = NONE) =>
  person({
    username: 'carol',
    display_name: 'Carol Diaz',
    created: '2026-12-03T09:00:00Z',
    created_by: 'dana',
    groups: ['users_nextcloud-family'],
    attrs: { manager: ['dana'], city: ['Lyon'], team: ['work'], office: ['remote'] },
    can,
  });
export const DANA = (can: PersonCan = NONE, self = false) =>
  person({ username: 'dana', display_name: 'Dana Ito', groups: ['helpers'], can, self });
export const CORE = (can: PersonCan = NONE) =>
  person({ username: 'admin', display_name: '', protected: 'core-admin', admin: true, groups: ['lldap_admin'], can });

export function directory(me: string, users: PersonUser[], over: Record<string, unknown> = {}) {
  return {
    available: true,
    me,
    service_user: 'portcullis-hub',
    admin: me === 'alice',
    perms: me === 'dana' ? ['edit_details', 'invite', 'remove', 'sign_in_help'] : [],
    invites_available: true,
    users,
    groups: [],
    fields: FIELDS,
    permissions: { edit_details: 'helpers', invite: 'helpers', remove: 'helpers', sign_in_help: 'helpers' },
    cycles: [],
    ...over,
  };
}

const base = { listener: 'people' as const, domain: 'example.org', time_zone: 'Europe/Rome' };
export const SESSIONS = {
  alice: makeSession({ ...base, user: 'alice', roles: { admin: true, perms: [] } }),
  dana: makeSession({
    ...base,
    user: 'dana',
    is_admin: false,
    roles: { admin: false, perms: ['edit_details', 'invite', 'remove', 'sign_in_help'] },
  }),
  bob: makeSession({ ...base, user: 'bob', is_admin: false, roles: { admin: false, perms: [] } }),
};
