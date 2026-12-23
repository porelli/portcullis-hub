import { describe, it, expect } from 'vitest';
import { ApiError, type ServerView } from '@portcullis/api';
import { slotOf } from '../lib/setup/errors';
import type { SetupCtx } from '../lib/setup/model';

const srv = (id: string): ServerView => ({ id, name: id, state: 'ready' }) as ServerView;

function ctxOf(o: Partial<SetupCtx> = {}): SetupCtx {
  return {
    tid: 'grafana',
    another: true,
    first: false,
    access: true,
    admin: true,
    accessName: 'users_grafana',
    adminName: 'admin_grafana',
    setupOptions: [
      { key: 'database', label: 'Database', type: 'enum', setup: true },
      { key: 'default_quota', label: 'Default quota', type: 'size', setup: true },
      { key: 'trash_days', label: 'Trash days', type: 'int', setup: true },
    ],
    hostRows: [{ router: 'grafana', subdomain: 'grafana', value: '', immutable: false, fixed: false }],
    domains: [{ name: 'example.org', main: true, assignable: true }],
    kube: false,
    servers: [srv('primary'), srv('nas-garage')],
    taken: new Set(),
    ...o,
  };
}

/** A refusal as the Hub answers it (contract §11.9): its message never matters. */
const refusal = (field?: string, message = 'whatever the Hub says') => new ApiError(message, 400, undefined, field, field ? 'x' : undefined);

describe('setup error slots', () => {
  it('slots from field', () => {
    // TestHubSetupErrorPlacement's fields, as the Hub names them.
    const cases: Array<[string, string]> = [
      ['label', 'label'],
      ['id', 'id'],
      ['hosts', 'hosts'],
      ['hosts.grafana', 'hosts'],
      ['hosts.nope', 'hosts'],
      ['groups.users', 'users'],
      ['groups.admins', 'admins'],
      ['groups', 'groups'],
      ['setup.database', 'setup:database'],
      ['setup.trash_days', 'setup:trash_days'],
      ['server', 'server'],
    ];
    const ctx = ctxOf();
    for (const [field, slot] of cases) expect(slotOf(refusal(field), ctx), field).toBe(slot);

    // It never reads the message: a message that names a field is still general without one.
    expect(slotOf(refusal(undefined, 'label: the label has at most 64 characters'), ctx)).toBe('general');
    expect(slotOf(refusal(undefined, 'busy: create is running on this app'), ctx)).toBe('general');
    expect(slotOf(new Error('network down'), ctx)).toBe('general');
    expect(slotOf(refusal('something.else'), ctx)).toBe('general');
  });

  it('a field the form does not show goes to general (Review Focus 2)', () => {
    // A hidden setup choice.
    expect(slotOf(refusal('setup.hidden_choice'), ctxOf())).toBe('general');
    // server on a single-server Hub, or on Kubernetes (Priority shows instead).
    expect(slotOf(refusal('server'), ctxOf({ servers: [srv('primary')] }))).toBe('general');
    expect(slotOf(refusal('server'), ctxOf({ kube: true }))).toBe('general');
    // Groups the template doesn't have.
    const none = ctxOf({ access: false, admin: false });
    expect(slotOf(refusal('groups.users'), none)).toBe('general');
    expect(slotOf(refusal('groups.admins'), none)).toBe('general');
    expect(slotOf(refusal('groups'), none)).toBe('general');
    expect(slotOf(refusal('groups.admins'), ctxOf({ admin: false }))).toBe('general');
    // No host routers: no address rows.
    expect(slotOf(refusal('hosts.grafana'), ctxOf({ hostRows: [] }))).toBe('general');
  });
});
