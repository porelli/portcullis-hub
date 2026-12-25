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
