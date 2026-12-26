/**
 * The delegated SSH page's test data (the mockup's: gen/vpnssh.py GRANTS
 * and ACC) and a logged fake API.
 */
import type { AccessRow, Session, SSHDelegableGroup, SSHGrantView } from '@portcullis/api';
import { json, makeSession, mockApi, type Route } from '../../../packages/ui/test/session-fixture';

const grant = (g: Partial<SSHGrantView> & Pick<SSHGrantView, 'id' | 'group' | 'host_group'>): SSHGrantView => ({
  group_id: 0,
  accounts: ['{username}'],
  sudo: 'none',
  ttl_hours: 0,
  privileged: false,
  effective_ttl_hours: 4,
  ...g,
});

export const GRANTS: SSHGrantView[] = [
  grant({ id: 'g1', group: 'kids', host_group: 'lab', ttl_hours: 8, effective_ttl_hours: 8 }),
  grant({ id: 'g2', group: 'helpers', host_group: 'lab', accounts: ['{username}', 'deploy'] }),
  grant({
    id: 'g3',
    group: 'admin_immich',
    host_group: 'lab',
    sudo: 'full',
    ttl_hours: 12,
    effective_ttl_hours: 12,
    privileged: true,
    why: 'sudo',
  }),
];

export const HGS: SSHDelegableGroup[] = [
  { id: 'lab', label: 'Lab machines' },
  { id: 'media', label: 'Media boxes' },
];

const row = (person: string, account: string, host: string, via: string, status = 'ok', sudo = false): AccessRow => ({
  person,
  account,
  host,
  via: [via],
  status,
  sudo,
  root: false,
});

export const ACCESS_LAB: AccessRow[] = [
  row('bob', 'bob', 'nas', 'kids'),
  row('carol', 'carol', 'nas', 'kids'),
  row('dana', 'deploy', 'build-1', 'helpers'),
  row('alice', 'alice', 'build-1', 'admin_immich', 'ok', true),
  row('erin', 'erin', 'nas', 'kids', 'no sign-in method'),
];

export const DANA = makeSession({
  listener: 'people',
  domain: 'example.org',
  user: 'dana',
  is_admin: false,
  roles: { admin: false, perms: ['ssh_access'] },
});

const group = (name: string) => ({
  name,
  created: '',
  members: [],
  used_by: [],
  rule_allowed: true,
  rule: null,
  exceptions: [],
  expiry: {},
});

export const DIR = {
  available: true,
  me: 'dana',
  service_user: 'svc',
  admin: false,
  perms: ['ssh_access'],
  invites_available: false,
  users: [],
  groups: [group('kids'), group('helpers'), group('admin_immich')],
  fields: [],
  permissions: {},
  cycles: [],
};

export interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown> | undefined;
}

/** The delegated SSH API with the mockup's data plus routes; every request is logged. */
export function serveSSH(
  routes: Record<string, Route> = {},
  opts: { session?: Session; grants?: SSHGrantView[]; hgs?: SSHDelegableGroup[] } = {}
): Sent[] {
  const sent: Sent[] = [];
  const all: Record<string, Route> = {
    'GET /api/session': () => json(opts.session ?? DANA),
    'GET /api/directory': () => json(DIR),
    'GET /api/ssh/delegated/grants': () => json({ grants: opts.grants ?? GRANTS, host_groups: opts.hgs ?? HGS }),
    'GET /api/ssh/delegated/hostgroups/lab/access': () => json({ rows: ACCESS_LAB }),
    ...routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const u = new URL(req.url);
      const text = req.method === 'GET' ? '' : await req.clone().text();
      sent.push({ method: req.method, path: u.pathname, body: text ? JSON.parse(text) : undefined });
      return r(req);
    };
  }
  mockApi(wrapped);
  return sent;
}

export const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET' && !s.path.endsWith('/preview'));

export const AXE = { rules: { 'color-contrast': { enabled: false } } };

/** A response held until release() (a preview in flight). */
export function held(body: unknown) {
  let release: () => void = () => {};
  const p = new Promise<Response>((res) => {
    release = () => res(json(body));
  });
  return { route: () => p, release: () => release() };
}
