/**
 * Audit page test fixtures: audit entries and AI access-log lines as
 * GET /api/audit answers them (the audit.html mockup's rows), and a fake
 * API that logs each audit read.
 */
import type { AccessLine, AuditEntry, AuditItem, AuditPage } from '@portcullis/api';
import { json, makeSession, mockApi, type Route } from '../../../../packages/ui/test/session-fixture';

export function entry(over: Partial<AuditEntry> = {}): AuditItem {
  const e: AuditEntry = {
    time: '2026-12-22T11:44:00Z',
    actor: 'admin',
    action: 'instance.enable',
    target: 'immich',
    detail: 'immich enabled',
    result: 'ok',
    ...over,
  };
  return { source: 'audit', time: e.time, entry: e };
}

export function line(over: Partial<AccessLine> = {}): AuditItem {
  const l: AccessLine = {
    time: '2026-12-22T11:43:00Z',
    user: 'anna',
    client: 'claude-desktop',
    resource: 'nextcloud-family',
    instance: 'nextcloud',
    companion: '',
    via: 'mcp-gate',
    method: 'tools/call',
    tool: 'files_delete',
    args_sha256: '',
    decision: 'confirm:7Q2M-KDWX',
    upstream_status: 0,
    duration_ms: 12,
    decision_kind: 'confirm',
    ...over,
  };
  return { source: 'access', time: l.time, line: l };
}

/** The mockup's desktop rows: an entry, a via-AI entry, a refused one and an error. */
export const ENTRIES: AuditItem[] = [
  entry(),
  entry({
    time: '2026-12-22T11:41:00Z',
    actor: 'anna',
    action: 'group.add_member',
    target: 'family',
    detail: 'added bob',
    via: 'ai',
    client: 'claude-desktop',
  }),
  entry({
    time: '2026-12-22T11:22:00Z',
    actor: 'carla',
    action: 'user.password',
    target: 'carla',
    detail: undefined,
    result: 'refused',
    error: 'not while you are signed in as someone else: Stop first',
  }),
  entry({
    time: '2026-12-22T10:31:00Z',
    action: 'group.sync',
    target: 'lldap',
    detail: undefined,
    result: 'error',
    error: 'lldap: connection refused',
  }),
];

export interface AuditRead {
  filter: string | null;
  before: string | null;
}

/** GET /api/audit answered by `answer` (per filter and cursor); each read is logged. */
export function serveAudit(answer: (filter: string, before: string) => Response | Promise<Response>, routes: Record<string, Route> = {}) {
  const reads: AuditRead[] = [];
  mockApi({
    'GET /api/session': () => json(makeSession({ people_url: 'https://people.example.org/' })),
    'GET /api/audit': (req) => {
      const sp = new URL(req.url).searchParams;
      reads.push({ filter: sp.get('filter'), before: sp.get('before') });
      return answer(sp.get('filter') || '', sp.get('before') || '');
    },
    ...routes,
  });
  return reads;
}

export const page = (items: AuditItem[], over: Partial<AuditPage> = {}): AuditPage => ({ items, incomplete: false, ...over });
