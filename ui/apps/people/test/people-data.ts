/**
 * The mockups' sample directory (plan9-people/gen/pdata.py), as GET
 * /api/directory answers it to an administrator: seven people, the
 * fields Manager, City and Team, eight groups and one stale Keycloak
 * record. Made up; example.org only.
 */
import type { DirectoryView, ImportReviewAnswer, components } from '@portcullis/api';

type User = components['schemas']['DirectoryUser'];
type Group = components['schemas']['DirectoryGroup'];
type Field = components['schemas']['DirectoryField'];

const kc = (passkeys: number, extra: Partial<NonNullable<User['keycloak']>> = {}): NonNullable<User['keycloak']> => ({
  imported: true,
  enabled: true,
  required_actions: [],
  passkeys,
  ...extra,
});

export const FIELDS: Field[] = [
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
];

// Plan 9b's server-computed rights: the list never reads them, so none.
const NO_CAN: User['can'] = {
  edit: false,
  mark_verified: false,
  delete: false,
  add_to_group: false,
  invite: false,
  sign_in: false,
  apps: false,
  history: false,
};

const RAW_USERS: Omit<User, 'can'>[] = [
  {
    username: 'alice',
    display_name: 'Alice Martin',
    email: 'alice@example.org',
    email_verified: true,
    created: '2026-01-02T10:00:00Z',
    admin: true,
    self: true,
    attrs: { city: ['Milan'], team: ['work'] },
    groups: ['lldap_admin', 'users_nextcloud-family'],
    memberships: [
      { group: 'lldap_admin', how: 'manual' },
      { group: 'users_nextcloud-family', how: 'rule' },
    ],
    keycloak: kc(2),
  },
  {
    username: 'bob',
    display_name: 'Bob Rossi',
    email: 'bob@example.org',
    email_verified: false,
    created: '2026-01-03T10:00:00Z',
    attrs: { manager: ['alice'], city: ['Milan'], team: ['family'] },
    groups: ['family', 'users_nextcloud-family', 'mail_users'],
    memberships: [
      { group: 'family', how: 'manual' },
      { group: 'users_nextcloud-family', how: 'rule' },
      { group: 'mail_users', how: 'manual' },
    ],
    keycloak: kc(1),
  },
  {
    username: 'carol',
    display_name: 'Carol Diaz',
    email: 'carol@example.org',
    email_verified: true,
    created: '2026-01-04T10:00:00Z',
    created_by: 'dana',
    attrs: { manager: ['dana'], city: ['Lyon'], team: ['work'] },
    groups: ['users_nextcloud-family'],
    memberships: [
      {
        group: 'users_nextcloud-family',
        how: 'exception',
        reason: 'helps with the photos',
        until: '2027-01-31T00:00:00Z',
      },
    ],
    keycloak: kc(0),
  },
  {
    username: 'dana',
    display_name: 'Dana Kim',
    email: 'dana@example.org',
    email_verified: true,
    created: '2026-01-05T10:00:00Z',
    attrs: { manager: ['alice'], city: ['Oslo'], team: ['work'] },
    groups: ['helpers', 'mail_users'],
    memberships: [
      { group: 'helpers', how: 'manual' },
      { group: 'mail_users', how: 'manual' },
    ],
    keycloak: kc(3),
  },
  {
    username: 'erin',
    display_name: 'Erin Novak',
    email: 'erin@example.org',
    email_verified: false,
    created: '2026-01-06T10:00:00Z',
    attrs: { manager: ['bob'], team: ['family', 'guests'] },
    groups: ['family', 'kids'],
    memberships: [
      { group: 'family', how: 'manual', until: '2027-01-06T00:00:00Z' },
      { group: 'kids', how: 'manual' },
    ],
    keycloak: { imported: false, enabled: true, required_actions: [], passkeys: 0 },
  },
  {
    username: 'frank',
    display_name: 'Frank Ito',
    email: '',
    email_verified: false,
    created: '2026-01-07T10:00:00Z',
    attrs: { manager: ['alice'], city: ['Milan'] },
    groups: ['users_nextcloud-family'],
    memberships: [{ group: 'users_nextcloud-family', how: 'rule' }],
    keycloak: kc(1, { enabled: false }),
  },
  {
    username: 'gina',
    display_name: 'Gina Ola',
    email: 'gina@example.org',
    email_verified: true,
    created: '2026-01-08T10:00:00Z',
    attrs: { manager: ['dana'], city: ['Lyon'], team: ['work'] },
    groups: ['office_milan', 'mail_users'],
    memberships: [
      { group: 'office_milan', how: 'exception' },
      { group: 'mail_users', how: 'manual' },
    ],
    keycloak: kc(1, { required_actions: ['webauthn-register-passwordless'] }),
  },
];

export const USERS: User[] = RAW_USERS.map((u) => ({ ...u, can: NO_CAN }));

const group = (name: string, extra: Partial<Group> = {}): Group => ({
  name,
  created: '2026-01-01T00:00:00Z',
  members: [],
  used_by: [],
  rule_allowed: true,
  rule: null,
  exceptions: [],
  expiry: {},
  guarding: false,
  ...extra,
});

export const NEXTCLOUD_RULE = {
  text: 'city is "Milan" or team has "family"',
  expr: {
    op: 'any',
    items: [
      { op: 'is', field: 'city', values: ['Milan'] },
      { op: 'in', field: 'team', values: ['family'] },
    ],
  },
};

export const GROUPS: Group[] = [
  group('family'),
  group('helpers', { guarding: true }),
  group('kids'),
  group('lldap_admin', { builtin: true, admin: true, guarding: true }),
  group('mail_users'),
  group('office_milan', {
    rule: { text: 'office is "milan"', expr: { op: 'is', field: 'office', values: ['milan'] } },
  }),
  group('users_nextcloud-family', { rule: NEXTCLOUD_RULE }),
];

export function directory(extra: Partial<DirectoryView> = {}): DirectoryView {
  return {
    available: true,
    me: 'alice',
    service_user: 'portcullis-hub',
    users: USERS,
    groups: GROUPS,
    suggestions: [],
    fields: FIELDS,
    stale_keycloak: [
      {
        username: 'oldtom',
        id: '7c1e5d20-4b8e-4f0a-9d13-2a5bce01a903',
        reason: 'Imported from LLDAP, which no longer has this user (deleted outside the Hub).',
      },
    ],
    invites_available: true,
    password_on: true,
    authenticator_on: false,
    admin: true,
    perms: [],
    permissions: {},
    cycles: [],
    ...extra,
  };
}

/**
 * The mockup's import review: zoe new, bob changed (City Milan → Lyon,
 * Team family → family|guests), gina with two issues, frank not in the
 * file, alice unchanged, shoe_size ignored.
 */
export function importAnswer(): ImportReviewAnswer {
  const header = ['username', 'display_name', 'email', 'city', 'team'];
  const rows = [
    ['zoe', 'Zoe Park', 'zoe@example.org', 'Oslo', 'work'],
    ['bob', 'Bob Rossi', 'bob@example.org', 'Lyon', 'family|guests'],
    ['gina', 'Gina Ola', 'gina.example.org', 'Rome', 'work'],
    ['alice', 'Alice Martin', 'alice@example.org', 'Milan', 'work'],
    ['carol', 'Carol Diaz', 'carol@example.org', 'Lyon', 'work'],
    ['dana', 'Dana Kim', 'dana@example.org', 'Oslo', 'work'],
  ];
  return {
    header,
    rows,
    review: {
      rows: [
        {
          user: 'zoe',
          status: 'new',
          cells: { city: { current: null, file: ['Oslo'] }, team: { current: null, file: ['work'] } },
          problems: [],
          issues: [],
        },
        {
          user: 'bob',
          status: 'changed',
          cells: {
            city: { current: ['Milan'], file: ['Lyon'] },
            team: { current: ['family'], file: ['family', 'guests'] },
          },
          problems: [],
          issues: [],
        },
        {
          user: 'gina',
          status: 'changed',
          cells: { city: { current: ['Lyon'], file: ['Rome'] }, team: { current: ['work'], file: ['work'] } },
          problems: ['email must be a valid email address', 'field city: "Rome" is not one of the allowed values'],
          issues: [
            { field: 'email', code: 'invalid_email', text: 'email must be a valid email address' },
            { field: 'city', code: 'not_allowed_value', text: 'field city: "Rome" is not one of the allowed values' },
          ],
        },
        {
          user: 'alice',
          status: 'same',
          cells: { city: { current: ['Milan'], file: ['Milan'] }, team: { current: ['work'], file: ['work'] } },
          problems: [],
          issues: [],
        },
        {
          user: 'carol',
          status: 'same',
          cells: { city: { current: ['Lyon'], file: ['Lyon'] }, team: { current: ['work'], file: ['work'] } },
          problems: [],
          issues: [],
        },
        {
          user: 'dana',
          status: 'same',
          cells: { city: { current: ['Oslo'], file: ['Oslo'] }, team: { current: ['work'], file: ['work'] } },
          problems: [],
          issues: [],
        },
        {
          user: 'frank',
          status: 'missing',
          cells: { city: { current: ['Milan'], file: null } },
          problems: [],
          issues: [],
        },
      ],
      unknown_columns: ['shoe_size'],
      effect: { 'users_nextcloud-family': [0, 1], office_milan: [0, 0] },
    },
  };
}
