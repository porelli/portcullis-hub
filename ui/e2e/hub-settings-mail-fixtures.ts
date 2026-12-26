/**
 * Settings → Mail's e2e scenarios (Plan 7d; hub-settings-mail.spec.ts),
 * after the approved settings-mail.html mockup (gen/mail.py): Stalwart
 * 0.13.2 wired and held, a void of the mail passwords owed, three domains,
 * the quotas family 25 GiB and kids 5 GiB (Everyone else 10 GiB), the relay
 * set, two former accounts. Built on routeSettings (the shared base,
 * hub-settings-fixtures.ts' extension contract).
 *
 * The fixture Hub answers the reads from its recorded files
 * (internal/httpapi/testdata/uismoke/next/hub/, each decoded into its
 * handler's Go type by TestUIFixtureHubShapes; RECORDED_MAIL below, the
 * spec checks each equals its data):
 *
 * - _api_mail_settings.json (GET /api/mail/settings, with fresh_auth);
 * - _api_mail_status.json (GET /api/mail/status): Stalwart wired, held,
 *   the void owed, the admin view routed, frank and gina parked;
 * - _api_instances_mailcow_mail-provider.json (GET /api/instances/mailcow/
 *   mail-provider): the switch target's warning and phrase.
 *
 * Routed here from the other recorded files: _api_mail_settings_pending.json
 * (a mass removal of 3 mailboxes waits), _api_mail_settings_off.json (mail
 * off), _api_mail_settings_kube.json (Kubernetes) and
 * _api_mail_status_none.json (nothing wired). GET /api/instances adds the
 * mailcow instance (its template is a mail provider in the recorded
 * catalog), and /api/session carries the fresh sign-in client: the popup
 * is Plan 2's routeFreshAuth (a fake authorize page that sends the code
 * back), and nothing leaves the machine. No mail traffic of any kind:
 * every mail route is answered here.
 *
 * Every write is answered in its handler's shape from a small in-test Hub
 * (the view as written so far): once a write changed it, the settings read
 * answers that state instead of the file.
 *
 * - PUT /api/instances/stalwart/mail-provider (unwire) and POST
 *   /api/mail/provider/switch: 202 {op…, warning}; a switch without the
 *   proof is the Hub's fresh_auth_required 403;
 * - PUT /api/mail/domains/{name}: the view (turned off: draining);
 * - PUT /api/mail/settings: the view; a body with the relay, the DKIM
 *   rotation or the former retention needs the proof (else 403
 *   fresh_auth_required); fresh-needed: the first proof is answered as
 *   expired (403 fresh_auth_required) once;
 * - POST /api/mail/confirm-removal: 204 with the proof, the phrase and the
 *   accounts; then the removal reads confirmed.
 *
 * Scenarios: wired (the recorded files), pending, none, off, kube,
 * fresh-needed, popup-blocked (window.open returns null) and impersonating
 * (routeSettings' impersonating session, a removal pending so its button
 * shows; every non-GET is the Hub's RefuseWhileImpersonated 403).
 */
import type { Page, Route } from '@playwright/test';
import type {
  InstanceView,
  MailDomainView,
  MailPendingView,
  MailProviderGetView,
  MailSettingsGetView,
  MailSettingsView,
  MailStatusView,
  MailWireAccepted,
} from '@portcullis/api';
import { readRecorded } from './apps-fixtures';
import { HUB_URL } from './fixtures-hub';
import { answer, on, routeSettings, type SettingsRoutes } from './hub-settings-fixtures';
import { AUTHORIZE_URL, FRESH_CLIENT, FRESH_CODE, routeFreshAuth } from './updates-fixtures';

export type MailScenario =
  'wired' | 'pending' | 'none' | 'off' | 'kube' | 'fresh-needed' | 'popup-blocked' | 'impersonating';

export { FRESH_CODE };

const GiB = 1024 ** 3;
/** The recorded fresh_auth: the fixture Hub writes its own root for {{HUB_URL}}. */
const FRESH_AUTH = { authorize_url: AUTHORIZE_URL, client_id: FRESH_CLIENT, redirect_uri: '{{HUB_URL}}' };

export const MAILCOW = 'mailcow';
export const SWITCH_WARNING =
  'mailcow keeps no mail from Stalwart: every mailbox starts empty there, and every mail password is voided. People set new ones on their Sign-in page.';
export const SWITCH_PHRASE = '14 mailboxes start empty';
export const VOID_ERROR = 'mailctl: 503 provider starting';
export const REMOVAL_PHRASE = 'remove 3 mailboxes';
/** The refusal a fresh sign-in would lift (its kind in the header, as the Hub sends it). */
export const FRESH_REFUSAL = 'a fresh sign-in is required';
/** RefuseWhileImpersonated's answer (internal/httpapi/middleware.go errWhileImpersonated). */
export const IMPERSONATING_REFUSAL = 'not while you are signed in as someone else: Stop first';

const DOMAINS: MailDomainView[] = [
  { name: 'example.org', enabled: true, state: 'on', groups: [], main: true },
  { name: 'team-b.example.org', enabled: true, state: 'on', groups: ['team_b'], main: false },
  { name: 'photos.family.net', enabled: false, state: 'off', groups: [], main: false },
];

/** _api_mail_settings.json: the mockup's settings. */
export const MAIL_SETTINGS: MailSettingsGetView = {
  mail: 'on',
  kubernetes: false,
  hostname: 'mail.example.org',
  primary_domain: 'example.org',
  domains: DOMAINS,
  spam: {
    reject_score: 12,
    junk_score: 5,
    dnsbl: { spamhaus: true, spamcop: true, barracuda: false },
    allow: ['partner.example', 'newsletter@bank.example'],
    block: ['spam.example'],
  },
  limits: { recipients_per_hour: 100, recipients_per_day: 500 },
  quotas: [
    { id: 'q-1', group: 'family', bytes: 25 * GiB },
    { id: 'q-2', group: 'kids', bytes: 5 * GiB },
  ],
  quota_default_bytes: 10 * GiB,
  // The Hub's own (mailBounds()).
  bounds: {
    junk_score: { min: 1, max: 99 },
    reject_score: { min: 2, max: 100 },
    recipients_per_hour: { min: 1, max: 100000 },
    recipients_per_day: { min: 1, max: 100000 },
    quota_bytes: { min: 1, max: 1024 * GiB },
    quota_rows: { min: 0, max: 100 },
    list_entries: { min: 0, max: 1000 },
    relay_port: { min: 1, max: 65535 },
    duration_hours: { min: 24, max: 8760 },
  },
  lists: [],
  relay: {
    host: 'smtp.relay.example',
    port: 587,
    username: 'pc-relay',
    spf_include: '_spf.relay.example',
    password_set: true,
  },
  submission_lan_only: true,
  dkim_rotate: '2160h',
  former_retention: '720h',
  pending_removal: null,
  fresh_auth: FRESH_AUTH,
} as MailSettingsGetView;

/** The mass removal waiting (carla and dave revoked, erin's revoking failed). */
export const PENDING: MailPendingView = {
  since: '2026-12-22T07:00:00Z',
  accounts: [
    { username: 'carla', uuid: '5d1f0c2a-7b3e-4c11-9a0e-1c2d3e4f5a01', revoked: true },
    { username: 'dave', uuid: '5d1f0c2a-7b3e-4c11-9a0e-1c2d3e4f5a02', revoked: true },
    { username: 'erin', uuid: '5d1f0c2a-7b3e-4c11-9a0e-1c2d3e4f5a03', revoked: false },
  ],
  confirmed: false,
  confirm_phrase: REMOVAL_PHRASE,
};

/** _api_mail_status.json: Stalwart wired and held, the void owed, two former accounts. */
export const MAIL_STATUS: MailStatusView = {
  mail: 'on',
  reachable: true,
  status: {
    bootstrap: false,
    provider: { name: 'Stalwart', version: '0.13.2' },
    cert: { not_after: '2027-03-01T00:00:00Z', sans: ['mail.example.org'], spki_sha256: '' },
    dkim: [],
    mtasts: [],
    dmarc: [],
    queue: { messages: 0, deferred: 0 },
    restored_at: null,
    former: [
      { id: 'b2c1f7d4-3a5e-4f60-8b19-0c2d4e6f8a9e', username: 'frank', since: '2026-12-10T09:00:00Z' },
      { id: '7a03e5b1-9c2d-4e8f-a1b3-5d7f9e1c3ac4', username: 'gina', since: '2026-12-19T09:00:00Z' },
    ],
    dns: {},
  },
  domains: DOMAINS.map((d) => ({ name: d.name, state: d.state })),
  provider: {
    instance: 'stalwart',
    template: 'stalwart',
    label: 'Stalwart',
    version: '0.13.2',
    mode: 'automatic',
    void: { reason: 'switch', since: '2026-12-22T06:00:00Z', error: VOID_ERROR },
    held: true,
    admin_view: true,
  },
} as MailStatusView;

/** _api_instances_mailcow_mail-provider.json: the switch target, not wired. */
export const MAILCOW_VIEW: MailProviderGetView = {
  wired: false,
  mode: '',
  provider: { name: 'mailcow', version: '2024-11', checks: ['smtp', 'imap'] },
  void: null,
  held: null,
  refused_because: [],
  warning: SWITCH_WARNING,
  admin_view: false,
  label: 'mailcow',
  switch_phrase: SWITCH_PHRASE,
  fresh_auth: FRESH_AUTH,
};

/** Each recorded file and the data it must equal. */
export const RECORDED_MAIL: Record<string, unknown> = {
  '_api_mail_settings.json': MAIL_SETTINGS,
  '_api_mail_settings_pending.json': { ...MAIL_SETTINGS, pending_removal: PENDING },
  '_api_mail_settings_off.json': {
    ...MAIL_SETTINGS,
    mail: 'off',
    domains: DOMAINS.map((d) => ({ ...d, state: 'off' })),
  },
  '_api_mail_settings_kube.json': { ...MAIL_SETTINGS, kubernetes: true },
  '_api_mail_status.json': MAIL_STATUS,
  '_api_mail_status_none.json': { ...MAIL_STATUS, reachable: false, status: null, provider: null },
  '_api_instances_mailcow_mail-provider.json': MAILCOW_VIEW,
};

/** A recorded file as the fixture Hub serves it ({{HUB_URL}} replaced). */
function served<T>(name: string): T {
  return JSON.parse(JSON.stringify(readRecorded(name)).split('{{HUB_URL}}').join(HUB_URL)) as T;
}

const SETTINGS_FILE: Partial<Record<MailScenario, string>> = {
  pending: '_api_mail_settings_pending.json',
  impersonating: '_api_mail_settings_pending.json',
  off: '_api_mail_settings_off.json',
  kube: '_api_mail_settings_kube.json',
};

type Body = Record<string, unknown>;
const bodyOf = (route: Route): Body => (route.request().postDataJSON() ?? {}) as Body;
const hasProof = (b: Body) => b.code === FRESH_CODE;
const SENSITIVE_KEYS = ['relay', 'dkim_rotate', 'former_retention'];

const freshRefusal = (route: Route) =>
  route.fulfill({
    status: 403,
    contentType: 'text/plain; charset=utf-8',
    headers: { 'Cache-Control': 'no-store', 'X-Portcullis-Error-Kind': 'fresh_auth_required' },
    body: FRESH_REFUSAL + '\n',
  });

const accepted = (op: string, instance: string): MailWireAccepted => ({
  op_id: 'op-' + op.replace('.', '-'),
  op,
  instance,
  poll: `/api/instances/${instance}/op?op_id=op-${op.replace('.', '-')}`,
  warning: "Mailboxes live in this instance's volumes: back it up before an update.",
});

export interface MailRoutes extends SettingsRoutes {
  /** The fresh-auth authorize URLs the popup opened. */
  readonly authorizes: URL[];
  /** The in-test Hub's settings view as written so far. */
  readonly state: { view: MailSettingsView };
}

export async function routeMail(page: Page, scenario: MailScenario): Promise<MailRoutes> {
  const imp = scenario === 'impersonating';
  const routes = await routeSettings(page, imp ? 'impersonating' : 'base');
  const authorizes: URL[] = [];
  await routeFreshAuth(page, authorizes);
  if (scenario === 'popup-blocked') {
    await page.addInitScript(() => {
      window.open = () => null;
    });
  }

  const file = SETTINGS_FILE[scenario];
  const { fresh_auth: freshAuth, ...start } = served<MailSettingsGetView>(file ?? '_api_mail_settings.json');
  const state = { view: start as MailSettingsView };
  // Until a write changed it, the fixture Hub's file answers the base read.
  let own = !!file;
  let expiredOnce = scenario === 'fresh-needed';
  const changed = () => {
    own = true;
    return state.view;
  };

  // The session: the fresh sign-in client (and, impersonating, someone else).
  await page.route(on('/api/session'), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const json = await res.json();
    json.fresh_auth = { authorize_url: AUTHORIZE_URL, client_id: FRESH_CLIENT, redirect_uri: HUB_URL };
    if (imp) {
      json.impersonation = {
        admin: 'alice',
        target: 'bob',
        expires_at: new Date(Date.now() + 20 * 60_000).toISOString(),
      };
    }
    return route.fulfill({ response: res, json });
  });

  // The reads.
  await page.route(on('/api/mail/settings'), (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return own ? answer(route, { ...state.view, fresh_auth: freshAuth }) : route.fallback();
  });
  if (scenario === 'none') {
    await page.route(on('/api/mail/status'), (route) =>
      route.request().method() === 'GET' ? answer(route, served('_api_mail_status_none.json')) : route.fallback()
    );
  }
  await page.route(on('/api/instances'), async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const list = (await (await route.fetch()).json()) as InstanceView[];
    const stalwart = list.find((i) => i.id === 'stalwart')!;
    const mailcow: InstanceView = {
      ...stalwart,
      id: MAILCOW,
      template: MAILCOW,
      project: 'portcullis-' + MAILCOW,
      label: 'Home',
      name: 'mailcow · Home',
      access_group: 'users_' + MAILCOW,
      admin_group: 'admin_' + MAILCOW,
    };
    return answer(route, [...list, mailcow]);
  });

  // The writes: while impersonating, every one is refused, as the Hub does.
  const write = (p: string | RegExp, method: string, reply: (route: Route, b: Body) => unknown) =>
    page.route(on(p), (route) => {
      if (route.request().method() !== method) return route.fallback();
      if (imp) {
        return route.fulfill({
          status: 403,
          contentType: 'text/plain; charset=utf-8',
          headers: { 'X-Portcullis-Error-Kind': 'impersonating' },
          body: IMPERSONATING_REFUSAL + '\n',
        });
      }
      return reply(route, bodyOf(route));
    });

  await write('/api/instances/stalwart/mail-provider', 'PUT', (route) =>
    answer(route, accepted('mail.unwire', 'stalwart'), 202)
  );
  await write('/api/mail/provider/switch', 'POST', (route, b) =>
    hasProof(b) ? answer(route, accepted('mail.switch', String(b.to)), 202) : freshRefusal(route)
  );
  await write('/api/mail/provider/retry-void', 'POST', (route) =>
    answer(route, accepted('mail.void', 'stalwart'), 202)
  );

  await write(/^\/api\/mail\/domains\/[^/]+$/, 'PUT', (route, b) => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop()!);
    const on_ = !!b.enabled;
    state.view.domains = state.view.domains.map((d) =>
      d.name === name
        ? {
            ...d,
            enabled: on_,
            groups: (b.groups as string[]) ?? [],
            state: on_ ? 'on' : d.state === 'on' ? 'draining' : d.state,
          }
        : d
    );
    return answer(route, changed());
  });

  await write('/api/mail/settings', 'PUT', (route, b) => {
    const sensitive = SENSITIVE_KEYS.some((k) => k in b);
    if (sensitive && !hasProof(b)) return freshRefusal(route);
    if (sensitive && expiredOnce) {
      // The proof expired on its way: the Hub asks for a new one.
      expiredOnce = false;
      return freshRefusal(route);
    }
    const v = state.view;
    let n = Math.max(0, ...v.quotas.map((q) => Number(q.id.replace('q-', '')) || 0));
    v.primary_domain = String(b.primary_domain);
    v.spam = b.spam as MailSettingsView['spam'];
    v.limits = b.limits as MailSettingsView['limits'];
    v.quotas = ((b.quotas as { id?: string; group: string; bytes: number }[]) ?? []).map((q) => ({
      id: q.id || 'q-' + ++n,
      group: q.group,
      bytes: q.bytes,
    }));
    if (typeof b.quota_default_bytes === 'number') v.quota_default_bytes = b.quota_default_bytes;
    if ('relay' in b) {
      const r = b.relay as
        (Omit<NonNullable<MailSettingsView['relay']>, 'password_set'> & { password?: string }) | null;
      v.relay = r
        ? {
            host: r.host,
            port: r.port,
            username: r.username,
            spf_include: r.spf_include,
            password_set: r.password === undefined ? !!v.relay?.password_set : r.password !== '',
          }
        : null;
    }
    if (typeof b.dkim_rotate === 'string') v.dkim_rotate = b.dkim_rotate;
    if (typeof b.former_retention === 'string') v.former_retention = b.former_retention;
    return answer(route, changed());
  });

  await write('/api/mail/confirm-removal', 'POST', (route, b) => {
    const pr = state.view.pending_removal;
    if (!hasProof(b)) return freshRefusal(route);
    if (!pr) return answer(route, { error: 'no mass removal is pending' }, 409);
    const want = pr.accounts.map((a) => a.uuid);
    if (JSON.stringify(b.accounts) !== JSON.stringify(want) || b.confirm !== pr.confirm_phrase) {
      return answer(route, { error: 'the pending removal changed' }, 409);
    }
    state.view.pending_removal = { ...pr, confirmed: true };
    changed();
    return route.fulfill({ status: 204 });
  });

  return { ...routes, authorizes, state };
}
