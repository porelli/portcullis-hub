/**
 * Settings → Sign-in fixtures (Plan 7a): the mockup's seven methods, with
 * YubiKey touch locked for the last administrators (Review Focus 2), and
 * a view builder for the cases.
 */
import type { SignInImpact, SignInMethodView, SignInView } from '@portcullis/api';

const m = (id: string, label: string, tenths: number, on: boolean, people: number, over: Partial<SignInMethodView> = {}) =>
  ({ id, label, tenths, on, available: true, people, ...over }) as SignInMethodView;

export const LOCK_WHY = 'the last administrators sign in with it, and Strong needs it';

export const SIGNIN_METHODS: SignInMethodView[] = [
  m('password', 'Password', 10, true, 12),
  m('totp', 'Authenticator app', 15, false, 0),
  m('passkey_synced', 'Synced passkey', 20, true, 9),
  m('browser_cert', 'Browser certificate', 25, true, 4),
  m('passkey_device', 'Device-bound passkey', 30, true, 3),
  m('security_key', 'YubiKey touch', 40, true, 6, { off_blocked: LOCK_WHY, off_blocked_code: 'last_admin_method' }),
  m('yubikey_cert', 'YubiKey certificate', 45, true, 2),
];

export function signinView(over: Partial<SignInView> = {}): SignInView {
  return {
    methods: SIGNIN_METHODS,
    people_total: 14,
    templates: [
      {
        id: 'strong',
        name: 'Strong',
        rule: { op: 'any', items: ['family:yubikey'] },
        sentence: 'A YubiKey (touch or certificate).',
        score: { tenths: 40, reason: '' },
        enabled: true,
        built_in: true,
        used_by: [{ kind: 'default', id: 'default', name: 'the default' }],
      },
    ],
    default: 'strong',
    core: {},
    add_stronger: false,
    mds: { serial: 1, next_update: '2026-12-30T00:00:00Z', fetched_at: '2026-12-15T00:00:00Z', stale: false },
    core_warnings: {},
    limits: { browser_cert_days: 30, browser_cert_max_active: 3, history_days: 365 },
    ceiling_days: 30,
    effective: { browser_cert_days: 30, browser_cert_max_active: 3, history_days: 365 },
    ...over,
  } as SignInView;
}

/** The mockup's "Switch off Password?" impact: 3 people, bob twice. */
export const PASSWORD_IMPACT: SignInImpact = {
  affected: [
    {
      kind: 'instance',
      instance: 'jellyfin',
      name: 'Jellyfin',
      blocked: [
        { user: 'bob', why: 'password only' },
        { user: 'dave', why: 'password only' },
      ],
    },
    {
      kind: 'instance',
      instance: 'mealie',
      name: 'Mealie',
      blocked: [
        { user: 'bob', why: 'password only' },
        { user: 'erin', why: 'password only' },
      ],
    },
  ],
  unknown: '',
};

type Tpl = SignInView['templates'][number];
const tpl = (id: string, name: string, tenths: number, sentence: string, over: Partial<Tpl> = {}): Tpl => ({
  id,
  name,
  rule: { op: 'any', items: ['password'] },
  sentence,
  score: { tenths, reason: '' },
  enabled: true,
  built_in: false,
  used_by: [],
  ...over,
});

/** The mockup's six templates (Strong is the default; Passkey and Family easy are in use). */
export const SIGNIN_TEMPLATES: Tpl[] = [
  tpl('strong', 'Strong', 40, 'A YubiKey (touch or certificate).', {
    built_in: true,
    rule: { op: 'any', items: ['family:yubikey'] },
    used_by: [
      { kind: 'default', id: 'default', name: 'the default' },
      { kind: 'core', id: 'hub', name: 'Hub' },
      { kind: 'core', id: 'people', name: 'People' },
      { kind: 'core', id: 'portal', name: 'Portal' },
    ],
  }),
  tpl('passkey', 'Passkey', 20, 'Any passkey, or a YubiKey.', {
    built_in: true,
    used_by: [
      { kind: 'instance', id: 'nextcloud-family', name: 'Nextcloud · Family' },
      { kind: 'instance', id: 'immich', name: 'Immich' },
    ],
  }),
  tpl('pw-code', 'Password and code', 14, 'A password, then an authenticator code.', {
    enabled: false,
    problem: 'Can’t be met: Authenticator app is off.',
  }),
  tpl('family', 'Family easy', 10, 'A password or a synced passkey.', {
    used_by: [
      { kind: 'instance', id: 'jellyfin', name: 'Jellyfin' },
      { kind: 'instance', id: 'mealie', name: 'Mealie' },
      { kind: 'core', id: 'metrics', name: 'Metrics' },
    ],
  }),
  tpl('certs', 'Certificate', 25, 'A browser certificate or a YubiKey certificate.', { built_in: true }),
  tpl('code-only', 'Code only (draft)', 0, 'An authenticator code.', {
    enabled: false,
    problem: 'An authenticator code can’t be the only way in.',
  }),
];

/** The mockup's Metrics warning (core_warnings). */
export const METRICS_WARNING = 'A password alone opens Metrics: anyone who guesses one sees your server’s graphs.';

/** The mockup's view: six templates, the core picks and the Metrics warning. */
export function mockupView(over: Partial<SignInView> = {}): SignInView {
  return signinView({
    templates: SIGNIN_TEMPLATES,
    core: { portal: 'strong', hub: 'strong', people: 'strong', metrics: 'family' },
    core_warnings: { metrics: METRICS_WARNING },
    ...over,
  });
}
