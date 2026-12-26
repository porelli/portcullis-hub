/**
 * Plan 9d's directory views for the unit tests: the mockups' data
 * (gen/pdata.py FIELDS and PEOPLE, the hugo ↔ ines loop, setup.PERMS).
 */
import type { DirectoryView, components } from '@portcullis/api';

type DirField = components['schemas']['DirectoryField'];
type DirUser = components['schemas']['DirectoryUser'];
type DirGroup = components['schemas']['DirectoryGroup'];

export const FIELDS: DirField[] = [
  {
    name: 'manager',
    label: 'Manager',
    kind: 'person',
    values: [],
    multi: false,
    share_with_apps: true,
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
    share_with_apps: true,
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

export const MENTOR: DirField = {
  name: 'mentor',
  label: 'Mentor',
  kind: 'person',
  values: [],
  multi: false,
  share_with_apps: true,
  admin_only: false,
};

const u = (username: string, display_name: string, attrs: Record<string, string[]> = {}): DirUser => ({
  username,
  display_name,
  email: `${username}@example.org`,
  email_verified: true,
  created: '2026-01-01T00:00:00Z',
  groups: [],
  memberships: [],
  attrs,
  // Plan 9b's server-computed rights; the org and setup pages never read them.
  can: {
    edit: false,
    mark_verified: false,
    delete: false,
    add_to_group: false,
    invite: false,
    sign_in: false,
    apps: false,
    history: false,
  },
});

export const USERS: DirUser[] = [
  u('alice', 'Alice Martin', { city: ['Milan'] }),
  u('bob', 'Bob Rossi', { manager: ['alice'], city: ['Milan'], mentor: ['dana'] }),
  u('carol', 'Carol Diaz', { manager: ['dana'] }),
  u('dana', 'Dana Kim', { manager: ['alice'] }),
  u('erin', 'Erin Novak', { manager: ['bob'] }),
  u('frank', 'Frank Ito', { manager: ['alice'] }),
  u('gina', 'Gina Ola', { manager: ['dana'] }),
  u('hugo', 'Hugo Lind', { manager: ['ines'] }),
  u('ines', 'Ines Roy', { manager: ['hugo'] }),
  u('zoe', 'Zoe Park'),
];

const g = (name: string, over: Partial<DirGroup> = {}): DirGroup => ({
  name,
  created: '2026-01-01T00:00:00Z',
  members: [],
  used_by: [],
  rule_allowed: true,
  rule: null,
  exceptions: [],
  expiry: {},
  ...over,
});

export const GROUPS: DirGroup[] = [
  g('lldap_admin', { builtin: true, admin: true }),
  g('admin_immich', { admin: true, rule: { text: 'office = "milan"', expr: null } }),
  g('family'),
  g('helpers'),
  g('office_milan', { rule: { text: 'office = "milan"', expr: null } }),
  g('users_nextcloud-family', { rule: { text: 'city = "Milan"', expr: null } }),
];

export function dirView(over: Partial<DirectoryView> = {}): DirectoryView {
  return {
    available: true,
    me: 'alice',
    service_user: 'portcullis-hub',
    users: USERS,
    groups: GROUPS,
    suggestions: [],
    fields: FIELDS,
    invites_available: true,
    password_on: false,
    authenticator_on: false,
    admin: true,
    perms: [],
    permissions: { edit_details: 'helpers', invite: 'helpers', sign_in_help: 'helpers', ssh_access: 'helpers' },
    cycles: [['hugo', 'ines']],
    ...over,
  };
}

/** The roles of the three people fixtures (9.0). */
export const ROLES = {
  bob: { admin: false, perms: [] as string[] },
  alice: { admin: true, perms: ['edit_details', 'invite', 'remove', 'sign_in_help', 'ssh_access'] },
};
