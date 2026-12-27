/**
 * Plan 9c's group data for the unit tests: the mockup's GROUPS (gen/pdata.py)
 * and every RROWS state on users_nextcloud-family (gen/groups.py), over
 * 9a's people (test/people-data.ts) plus oldsam and the protected
 * portcullis-hub. Made up; example.org only.
 */
import type { DirectoryView, components } from '@portcullis/api';
import { FIELDS, USERS } from './people-data';

type User = components['schemas']['DirectoryUser'];
type Group = components['schemas']['DirectoryGroup'];
export type Uses = components['schemas']['GroupUsesView'];

const extra = (username: string, more: Partial<User> = {}): User => ({
  ...(USERS[0] as User),
  username,
  display_name: '',
  email: '',
  email_verified: false,
  attrs: {},
  groups: [],
  memberships: [],
  admin: false,
  self: false,
  ...more,
});

export const GROUP_USERS: User[] = [
  ...USERS,
  extra('oldsam'),
  extra('portcullis-hub', { protected: 'the Hub’s service account' }),
];

export const group = (name: string, more: Partial<Group> = {}): Group => ({
  name,
  created: '2026-01-01T00:00:00Z',
  members: [],
  used_by: [],
  rule_allowed: true,
  rule: null,
  exceptions: [],
  expiry: {},
  guarding: false,
  ...more,
});

export const NEXTCLOUD = 'users_nextcloud-family';

export const NEXTCLOUD_GROUP: Group = group(NEXTCLOUD, {
  members: ['alice', 'bob', 'carol', 'erin', 'frank', 'oldsam', 'portcullis-hub'],
  matches: ['alice', 'bob', 'erin', 'frank', 'gina'],
  used_by: ['nextcloud-family'],
  rule: {
    text: 'city = "Milan" or team in ("family")',
    expr: {
      op: 'any',
      items: [
        { op: 'is', field: 'city', values: ['Milan'] },
        { op: 'in', field: 'team', values: ['family'] },
      ],
    },
  },
  exceptions: [
    {
      user: 'carol',
      include: true,
      until: '2027-01-31T17:00:00Z',
      reason: 'helps with the family photos',
      by: 'alice',
      at: '2026-12-20T09:12:00Z',
    },
    {
      user: 'erin',
      include: true,
      until: null,
      reason: 'kept before the rule',
      by: 'alice',
      at: '2026-12-19T09:00:00Z',
    },
    {
      user: 'frank',
      include: false,
      until: '2027-01-31T23:00:00Z',
      reason: 'on leave',
      by: 'alice',
      at: '2026-12-21T18:02:00Z',
    },
  ],
});

export const FAMILY_GROUP: Group = group('family', {
  members: ['bob', 'dana', 'erin', 'gina'],
  expiry: { erin: '2027-01-06T17:00:00Z' },
  used_by: ['jellyfin', 'mealie'],
});

export const GROUPS: Group[] = [
  group('admin_immich', {
    members: ['alice'],
    matches: ['alice'],
    used_by: ['immich'],
    allow_any_field: false,
    guarding: true,
    rule: { text: 'team in ("work")', expr: { op: 'in', field: 'team', values: ['work'] } },
  }),
  FAMILY_GROUP,
  group('helpers', { members: ['dana'], guarding: true }),
  group('kids', { members: ['bob', 'erin'], used_by: ['jellyfin'] }),
  group('lldap_admin', {
    members: ['admin', 'alice'],
    builtin: true,
    admin: true,
    rule_allowed: false,
    guarding: true,
  }),
  group('mail_users', { members: ['alice', 'bob', 'dana', 'erin', 'gina'], used_by: ['stalwart'] }),
  group('office_milan', {
    members: ['alice', 'gina'],
    matches: ['alice'],
    used_by: ['paperless'],
    rule: { text: 'office = "milan"', expr: { op: 'is', field: 'office', values: ['milan'] } },
    exceptions: [{ user: 'gina', include: true, until: null, reason: 'covers the Milan office' }],
  }),
  NEXTCLOUD_GROUP,
];

export const PERMISSIONS = {
  edit_details: 'helpers',
  invite: 'helpers',
  sign_in_help: 'helpers',
  ssh_access: 'helpers',
};

export function groupsDirectory(more: Partial<DirectoryView> = {}): DirectoryView {
  return {
    available: true,
    me: 'alice',
    service_user: 'portcullis-hub',
    users: GROUP_USERS,
    groups: GROUPS,
    suggestions: [],
    fields: FIELDS,
    invites_available: true,
    password_on: true,
    authenticator_on: false,
    admin: true,
    perms: [],
    permissions: PERMISSIONS,
    cycles: [],
    ...more,
  };
}

/** The mockup's Used by of users_nextcloud-family. */
export const NEXTCLOUD_USES: Uses = {
  apps: [{ instance: 'nextcloud-family', name: 'Nextcloud · Family', role: 'access' }],
  settings: [
    {
      instance: 'nextcloud-family',
      app: 'Nextcloud · Family',
      key: 'quota',
      label: 'Default quota',
      scope: 'group',
      value: '50 GB',
    },
  ],
  permissions: ['sign_in_help'],
  ssh: ['lab'],
};
