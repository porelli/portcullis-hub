/**
 * Settings → Sign-in fixtures (Plan 7a): the mockup's seven methods, with
 * YubiKey touch locked for the last administrators (Review Focus 2), and
 * a view builder for the cases.
 */
import type { ImpersonationsView, SignInImpact, SignInMethodView, SignInView, TemplatePreview } from '@portcullis/api';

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

// ── The recorded answers (Task 8: the fixture Hub's files and the e2e suite) ──

/** The mockup's FIDO list warning (mds_warning). */
export const MDS_WARNING =
  'The passkey models list (FIDO MDS) is 9 days old: new device-bound passkey models sign in as synced until it refreshes.';

/** The mockup's limits warning. */
export const LIMITS_WARNING =
  'Browser certificates last at most 30 days here (the core’s CLIENT_CERT_TTL). 2 people hold certificates from before the lifetime was lowered: they stay valid until they expire.';

/**
 * GET /api/signin as recorded (_api_signin.json): the mockup's 7 methods
 * (YubiKey touch locked, last_admin_method), 6 templates, the 6 core pages
 * (Directory and Traefik on the default), the Metrics warning, the FIDO
 * warning and the limits warning.
 */
export const RECORDED_SIGNIN_VIEW: SignInView = mockupView({
  mds: { serial: 81, next_update: '2026-12-13T00:00:00Z', fetched_at: '2026-12-13T00:00:00Z', stale: true },
  mds_warning: MDS_WARNING,
  warning: LIMITS_WARNING,
});

/**
 * GET /api/impersonations as recorded (_api_impersonations.json): root
 * signed in as alice since 14:02 until 14:32 in the Hub's zone
 * (Europe/Rome, UTC+1 in December), "checking her quota"; nothing ended.
 */
export const RECORDED_IMPERSONATIONS: ImpersonationsView = {
  allowed: true,
  max_minutes: 30,
  running: [
    {
      id: 'imp-1',
      admin: 'root',
      person: 'alice',
      reason: 'checking her quota',
      started: '2026-12-22T13:02:00Z',
      until: '2026-12-22T13:32:00Z',
      ended: null,
      how: '',
    },
  ],
  recent: [],
};

/** The moment the mockup is drawn at (26 min left of RECORDED_IMPERSONATIONS' one). */
export const RECORDED_NOW = '2026-12-22T13:06:00Z';

/** POST /api/signin/templates/preview as recorded (_api_signin_templates_preview.json): a new template's rule, any of family:passkey. */
export const RECORDED_PREVIEW: TemplatePreview = {
  sentence: 'Any passkey (synced, device-bound or a YubiKey touch).',
  score: { tenths: 20, reason: 'any of = the weakest way in: Synced passkey, 2.0.' },
  affected: [],
  unusable: [],
  groups: [{ path: [], tenths: 20 }],
  code_only: [],
};

/** POST /api/signin/impact as recorded (_api_signin_impact.json): switching Password off blocks Jellyfin's and Mealie's people. */
export const RECORDED_IMPACT: SignInImpact = PASSWORD_IMPACT;

/** _api_signin_impact_40.json: 40 people blocked on one app (Review Focus 5: 12 names and "and 28 more"). */
export const RECORDED_IMPACT_40: SignInImpact = {
  affected: [
    {
      kind: 'instance',
      instance: 'jellyfin',
      name: 'Jellyfin',
      blocked: Array.from({ length: 40 }, (_, i) => ({ user: 'person' + String(i + 1).padStart(2, '0'), why: 'password only' })),
    },
  ],
  unknown: '',
};

/** The "unknown" impact: who it blocks can't be worked out (the mockup's words). */
export const UNKNOWN_IMPACT: SignInImpact = {
  affected: [],
  unknown: 'the people inventory hasn’t been read since the Hub started (it refreshes within a minute).',
};

// ── Hostile text (Review Focus 4) ─────────────────────────────────────

/** Markup that would run or draw if it were ever parsed as HTML. */
export const HOSTILE = '<img src=x onerror="window.__pcPwned=1"><b data-pwned>x</b>';
const H = (what: string) => what + ' ' + HOSTILE;

/** A view with hostile text in every Hub string the section shows. */
export function hostileView(): SignInView {
  return mockupView({
    methods: SIGNIN_METHODS.map((m) =>
      m.id === 'security_key' ? { ...m, label: H('YubiKey touch'), off_blocked: H('locked') } : m
    ),
    templates: SIGNIN_TEMPLATES.map((t) =>
      t.id === 'family'
        ? {
            ...t,
            name: H('Family'),
            sentence: H('Sentence'),
            problem: H('Problem'),
            score: { tenths: 10, reason: H('Reason') },
            used_by: [{ kind: 'instance', id: 'jellyfin', name: H('Use') }],
          }
        : t
    ),
    core_warnings: { metrics: H('Core warning') },
    mds_warning: H('FIDO'),
    warning: H('Limits'),
  });
}

/** Hostile impersonation names and reason. */
export const HOSTILE_IMPERSONATIONS: ImpersonationsView = {
  ...RECORDED_IMPERSONATIONS,
  running: [{ ...RECORDED_IMPERSONATIONS.running[0]!, admin: H('admin'), person: H('person'), reason: H('reason') }],
};

/** A hostile who-it-blocks answer (the impact dialog, the instance pick). */
export const HOSTILE_IMPACT: SignInImpact = {
  affected: [
    { kind: 'instance', instance: 'nextcloud-family', name: H('App'), blocked: [{ user: H('user'), why: H('why') }] },
  ],
  unknown: '',
};

/** A hostile preview (the editor's score, sentence, problem and who it affects). */
export const HOSTILE_PREVIEW: TemplatePreview = {
  ...RECORDED_PREVIEW,
  sentence: H('Preview sentence'),
  score: { tenths: 10, reason: H('Preview reason') },
  problem: H('Preview problem'),
  affected: HOSTILE_IMPACT.affected,
};
