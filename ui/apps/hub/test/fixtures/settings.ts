/**
 * The Settings tab's fixtures: the panels the approved
 * `instance-settings.html` mockup draws (plan3-apps/content/), as
 * GET /api/instances/{id}/settings answers them. samba-home is the
 * records frame (Samba · Shares: general options, a secret, the shares,
 * the per-group quota with a stale row, the host ports); nextcloud-family
 * carries the sign-in mode, the template pick and the public exceptions.
 *
 * Type-only imports: the old UI's Node harness (task 3's golden body)
 * loaded this file as it is.
 */
import type { InstanceSignIn, OptionView, PortDefinition, Preview, SettingsPanel } from '@portcullis/api';

const GiB = 2 ** 30;

const opt = (o: Partial<OptionView> & Pick<OptionView, 'key' | 'label' | 'type'>): OptionView => ({
  default_display: '',
  effect: '',
  ...o,
});

const port = (p: Partial<PortDefinition> & Pick<PortDefinition, 'key' | 'label' | 'container'>): PortDefinition => ({
  description: '',
  protocol: 'tcp',
  default: p.container,
  bind: '0.0.0.0',
  required: false,
  service: 'samba',
  network_mode_host: false,
  range: '',
  lan_only: false,
  ...p,
});

const basePanel = {
  sign_in_template: '',
  template: 'samba',
  score: { tenths: 80, reason: '' },
  method: 'none',
  capability: { templates: false, enforcement: 'none' },
  sign_in_notes: [],
  tier: 'protected@file',
  instance_group_ids: {},
  person: {},
  groups: {},
  secrets: {},
  ports: {},
  port_definitions: [],
  population: { count: 9 },
  deliveries: { units: {}, pending: false },
  entries: {},
  directory_groups: [],
  records: {},
};

export const SAMBA = 'samba-home';

export const sambaPanel: SettingsPanel = {
  ...basePanel,
  name: 'Samba · Home',
  enabled: true,
  sections: ['General', 'Shares', 'People'],
  options: [
    opt({ key: 'workgroup', label: 'Workgroup', type: 'string', section: 'General', applies: 'reload', effect: 'reload', default: 'WORKGROUP', default_display: 'WORKGROUP', description: 'The Windows workgroup name.' }),
    opt({ key: 'proto', label: 'Protocol', type: 'enum', section: 'General', applies: 'restart', effect: 'restart', default: 'smb3', options: [{ value: 'smb3', label: 'SMB 3 only' }, { value: 'smb2', label: 'SMB 2 and 3' }] }),
    opt({ key: 'tm', label: 'Time Machine', type: 'bool', section: 'General', applies: 'reload', effect: 'reload', default: false }),
    opt({ key: 'admins', label: 'Admin groups', type: 'groups', section: 'General', applies: 'live', effect: 'none' }),
    opt({ key: 'admin_pw', label: 'Admin password', type: 'secret', section: 'General', applies: 'restart', effect: 'restart', generate: { length: 24 } as OptionView['generate'], description: 'The local “admin” account, for emergencies only. Never shown again once saved.' }),
    opt({ key: 'guest_pw', label: 'Guest password', type: 'secret', section: 'General', applies: 'restart', effect: 'restart' }),
    opt({
      key: 'shares', label: 'Shares', type: 'records', section: 'Shares', applies: 'reload', effect: 'reload', max_items: 16,
      description: 'Each share is one folder offered to Windows and Mac. Folders come from Settings → Storage.',
      record: {
        label: 'Share', title: 'name', requires_any: ['readers', 'writers'], fields: [
          { key: 'name', label: 'Share name', type: 'string', required: true },
          { key: 'folder', label: 'Folder', type: 'path', required: true, folder_only: true, target: { service: 'smb', mount: '/shares/{id}' } },
          { key: 'readers', label: 'Who can open it', type: 'groups' },
          { key: 'writers', label: 'Who can change files', type: 'groups' },
          { key: 'read_only', label: 'Read only', type: 'bool', default: false },
          { key: 'limit', label: 'Limit', type: 'size', allow_unlimited: true },
        ],
      },
    }),
    opt({ key: 'quota', label: 'Quota', type: 'size', scope: 'person', section: 'People', applies: 'restart', effect: 'restart', allow_unlimited: true, resolve: 'max', resolve_choices: ['priority'], default: '10GiB', description: 'How much each person may store in their home share.' }),
    opt({ key: 'tm_quota', label: 'Time Machine size', type: 'size', scope: 'group', section: 'People', applies: 'reload', effect: 'reload' }),
    opt({ key: 'motd', label: 'Message of the day', type: 'string', section: 'General', applies: 'next_sign_in', effect: 'none' }),
  ],
  instance: { workgroup: 'WORKGROUP', admins: ['admins', 'family_adults'], tm: true },
  instance_group_ids: { admins: { admins: 1, family_adults: 3 } },
  person: {
    quota: {
      default: 10 * GiB,
      resolve: 'priority',
      rows: [
        { group: 'family_adults', group_id: 3, value: 200 * GiB },
        { group: 'family_kids', group_id: 4, value: 50 * GiB },
        { group: 'guests', group_id: 9, value: 5 * GiB },
      ],
    },
  },
  groups: { tm_quota: [{ group: 'family_adults', group_id: 3, value: 500 * GiB }] },
  secrets: { admin_pw: { set: true, updated_at: '2026-12-09T10:00:00Z', generated: true }, guest_pw: { set: true } },
  port_definitions: [
    port({ key: 'SMB_PORT', label: 'SMB', container: 445, lan_only: true }),
    port({ key: 'NETBIOS_PORT', label: 'NetBIOS', container: 139, lan_only: true }),
  ],
  ports: { SMB_PORT: '445', SMB_PORT_BIND: '0.0.0.0', NETBIOS_PORT: '139', NETBIOS_PORT_BIND: '192.168.1.10' },
  directory_groups: ['admins', 'family_adults', 'family_kids', 'ops'],
  records: {
    shares: {
      rev: 'r1',
      items: [
        {
          id: 'aaaaaaaa', position: 1, title: 'Family photos', served: true, secrets: {}, mounts: { folder: '/shares/aaaaaaaa' },
          values: { name: 'Family photos', folder: 'folder:photos', readers: ['family_adults', 'family_kids'], read_only: true },
          group_ids: { readers: { family_adults: 3, family_kids: 4 } },
        },
        {
          id: 'bbbbbbbb', position: 2, title: 'Paperwork', served: true, secrets: {}, mounts: { folder: '/shares/bbbbbbbb' },
          values: { name: 'Paperwork', folder: 'folder:docs', readers: ['family_adults'] },
          group_ids: { readers: { family_adults: 3 } },
        },
        {
          id: 'oooooooo', position: 3, title: 'Old scans', served: false, why: 'Folder is required', secrets: {}, mounts: { folder: '/shares/oooooooo' },
          values: { name: 'Old scans' }, group_ids: {},
        },
      ],
    },
  },
};

export const FAMILY_SETTINGS = 'nextcloud-family';

export const familyPanel: SettingsPanel = {
  ...basePanel,
  name: 'Nextcloud · Family',
  template: 'nextcloud',
  method: 'oidc',
  capability: { templates: true, enforcement: 'gate' },
  sign_in_template: '',
  enabled: true,
  sections: [],
  options: [opt({ key: 'max_upload', label: 'Largest upload', type: 'size', applies: 'live', effect: 'none', default: '16GiB' })],
  instance: {},
  sign_in: { mode: 'gateway', allow_without_gateway: true },
  public_access: {
    description: 'Public share links.',
    paths: [{ prefix: '/s/{token}', description: 'a shared link' } as NonNullable<SettingsPanel['public_access']>['paths'][number]],
    enabled_by_default: false,
    default_mode: 'listed',
    token_pattern: '^[A-Za-z0-9]{15}$',
    listed_possible: true,
    max_tokens: 20,
    enabled: false,
    explicit: false,
    mode: 'listed',
    tokens: ['AAAAAAAAAAAAAAA'],
    active: false,
    published: null,
    method: 'oidc',
    subdomains: ['family.example.org'],
    policy_tier: 'protected@file',
    tier_when_active: 'protected@file',
    ungated_routers: [],
  },
};

export const familySignIn: InstanceSignIn = {
  instance: FAMILY_SETTINGS,
  name: 'Nextcloud · Family',
  takes_template: true,
  template: '',
  inherits: true,
  default: 'standard',
  choices: [
    { id: 'standard', name: 'Standard', sentence: 'A passkey or a YubiKey.', score: { tenths: 80, reason: '' }, default: true },
    { id: 'strict', name: 'Strict', sentence: 'A YubiKey only.', score: { tenths: 100, reason: '' }, default: false },
  ],
  blocked: [],
};

/** A preview with nothing to say (effect none, nobody). */
export function previewOf(p: Partial<Preview> = {}): Preview {
  return { effect: 'none', options: {}, population: { count: 9 }, warnings: [], plan_hash: 'h1', ...p };
}

export const emptyPreview: Preview = previewOf();
