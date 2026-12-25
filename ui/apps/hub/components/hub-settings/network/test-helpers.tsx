/**
 * Shared harness of the Settings → Network component tests (Plan 7b
 * Task 6): the mockup's domains, the server's DNS providers, a logged fake
 * API and a render with the confirm provider and the toaster.
 */
import * as React from 'react';
import type { DNSPlan, DNSPlanItem, DNSProvider, DomainView } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import {
  IMPERSONATING,
  json,
  makeSession,
  mockApi,
  renderWithSession,
  type Route,
} from '../../../../../packages/ui/test/session-fixture';

/** hub.DNSProviders, as GET /api/domains/providers answers it ({providers}). */
export const PROVIDERS: DNSProvider[] = [
  { id: 'cloudflare', label: 'Cloudflare', fields: [{ key: 'api_token', label: 'API token (Zone › DNS › Edit)', required: true }] },
  {
    id: 'porkbun',
    label: 'Porkbun',
    fields: [
      { key: 'api_key', label: 'API key', required: true },
      { key: 'secret_api_key', label: 'Secret API key', required: true },
    ],
  },
  {
    id: 'route53',
    label: 'Amazon Route 53',
    fields: [
      { key: 'access_key_id', label: 'Access key ID', required: true },
      { key: 'secret_access_key', label: 'Secret access key', required: true },
      { key: 'hosted_zone_id', label: 'Hosted zone ID (optional)', required: false },
    ],
  },
  { id: 'digitalocean', label: 'DigitalOcean', fields: [{ key: 'auth_token', label: 'API token', required: true }] },
  { id: 'hetzner', label: 'Hetzner DNS (legacy)', fields: [{ key: 'api_token', label: 'DNS API token (legacy dns.hetzner.com)', required: true }] },
  {
    id: 'hetzner-cloud',
    label: 'Hetzner Cloud',
    fields: [{ key: 'api_token', label: 'Hetzner Cloud API token (Read & Write)', required: true }],
  },
];

export const CAA_ERROR = 'The CAA record still names the old account: the website certificate can’t be issued yet.';

export function domain(name: string, o: Partial<DomainView> = {}): DomainView {
  return {
    name,
    provider: 'cloudflare',
    records_ok: true,
    cert_not_after: null,
    last_error: '',
    state: 'ready',
    caa_ok: true,
    dnssec: '',
    ...o,
  };
}

/** The mockup's two added domains. */
export function mockDomains(): DomainView[] {
  return [
    domain('team-b.example.org', { records_ok: false, state: 'waiting for records', last_error: CAA_ERROR }),
    domain('photos.family.net', { provider: 'porkbun', cert_not_after: '2027-03-19T10:00:00Z' }),
  ];
}

export interface Sent {
  method: string;
  path: string;
  query: string;
  body: Record<string, unknown> | undefined;
}

export const MAIN = 'example.org';

/** The mockup's checked time: 22 Dec, 11:52 in Europe/Rome. */
export const CHECKED_AT = '2026-12-22T10:52:00Z';

/** The mockup's four records (Task 7): two ok addresses, a wrong CAA and a missing TXT, both fixable here. */
export function mockItems(name: string): DNSPlanItem[] {
  const it = (o: Partial<DNSPlanItem>): DNSPlanItem => ({
    set: 'address',
    name,
    type: 'A',
    want: ['203.0.113.7'],
    live: ['203.0.113.7'],
    status: 'ok',
    severity: 'ok',
    fix: 'none',
    steps: [],
    can_fix: false,
    ...o,
  });
  return [
    it({}),
    it({ name: '*.' + name }),
    it({
      set: 'caa',
      type: 'CAA',
      want: ['0 issue "letsencrypt.org; accounturi=https://acme-v02.api.letsencrypt.org/acme/acct/2184"'],
      live: ['0 issue "letsencrypt.org; accounturi=https://acme-v02.api.letsencrypt.org/acme/acct/1977"'],
      status: 'wrong',
      severity: 'problem',
      fix: 'auto',
      steps: ['The CAA record names another ACME account.'],
      can_fix: true,
    }),
    it({ set: 'nomail', type: 'TXT', want: ['v=spf1 -all'], live: [], status: 'missing', severity: 'warning', fix: 'auto', can_fix: true }),
  ];
}

export const ACCOUNT_URI = 'https://acme-v02.api.letsencrypt.org/acme/acct/2184';

/** A DNS plan as the Hub answers it (an added domain's: can_write true). */
export function mockPlan(name: string, o: Partial<DNSPlan> = {}): DNSPlan {
  return {
    name,
    checked_at: CHECKED_AT,
    can_write: true,
    items: mockItems(name),
    caa: { issuer: 'letsencrypt.org', account_uri: ACCOUNT_URI, account: 'acme-v02…/acct/2184', would_issue: false, relaxed: null },
    dnssec: {
      state: 'unsigned',
      zone: 'example.org',
      provider_can_sign: true,
      ds: [],
      steps: [],
      can_sign: true,
    },
    ...o,
  };
}

/** The main domain's plan: read-only, nothing fixable or signable, signed with one DS. */
export function mockMainPlan(o: Partial<DNSPlan> = {}): DNSPlan {
  return mockPlan(MAIN, {
    can_write: false,
    items: mockItems(MAIN).map((i) => ({ ...i, can_fix: false })),
    dnssec: {
      state: 'secure',
      zone: MAIN,
      provider_can_sign: false,
      ds: [{ key_tag: 2371, algorithm: 13, digest_type: 2, digest: '9F3C5D2E7A41B' }],
      steps: [],
      can_sign: false,
    },
    ...o,
  });
}

/** The Network reads with the mockup's data plus routes; every request is logged. */
export function serveNetwork(routes: Record<string, Route> = {}, opts: { impersonating?: boolean; timeZone?: string } = {}) {
  const sent: Sent[] = [];
  const session = makeSession({
    domain: MAIN,
    ...(opts.impersonating ? { impersonation: IMPERSONATING } : {}),
    ...(opts.timeZone ? { time_zone: opts.timeZone } : {}),
  });
  const all: Record<string, Route> = {
    'GET /api/session': () => json(session),
    'GET /api/domains': () => json(mockDomains()),
    'GET /api/domains/providers': () => json({ providers: PROVIDERS }),
    'GET /api/dns/main': () => json(mockMainPlan()),
    'GET /api/domains/team-b.example.org/dns': () => json(mockPlan('team-b.example.org')),
    'GET /api/domains/photos.family.net/dns': () => json(mockPlan('photos.family.net')),
    ...routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const u = new URL(req.url);
      const text = req.method === 'GET' ? '' : await req.clone().text();
      sent.push({ method: req.method, path: u.pathname, query: u.search, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  mockApi(wrapped);
  return sent;
}

/** The writes in the log (no reads). */
export const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

export function renderNetwork(ui: React.ReactElement) {
  return renderWithSession(
    <ConfirmProvider>
      {ui}
      <Toaster />
    </ConfirmProvider>
  );
}

/** Every [data-cred] input in the document. */
export const credInputs = () => [...document.querySelectorAll<HTMLInputElement>('input[data-cred]')];

/** Everything the TanStack caches hold, as one string (Review Focus 1). */
export function cacheText(client: import('@tanstack/react-query').QueryClient): string {
  const q = client.getQueryCache().getAll().map((x) => ({ k: x.queryKey, d: x.state.data, e: String(x.state.error ?? '') }));
  const m = client.getMutationCache().getAll().map((x) => ({ v: x.state.variables, d: x.state.data }));
  return JSON.stringify([q, m]);
}
