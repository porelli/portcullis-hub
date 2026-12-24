/**
 * Shared harness of the SSH Hosts tests (Plan 6 Task 7): the mockup's six
 * hosts and three host groups, a fake fresh sign-in popup, a logged fake
 * API and a render with the confirm provider and the toaster.
 */
import * as React from 'react';
import { expect, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import type { SSHHostGroupView, SSHHostView } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import { json, makeSession, mockApi, renderWithSession, type Route } from '../../../../packages/ui/test/session-fixture';
import { hostGroup, sshHost } from '../access/test-fixtures';

export const FA = {
  authorize_url: 'https://sso.example.test/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'hub-fresh-auth',
  redirect_uri: 'https://hub.example.test/',
};

/** The lab group's trust command: hostile on purpose (Review Focus 4). */
export const LAB_TRUST = 'curl -fsS https://hub.example.org/ssh/trust/lab | sudo sh -s -- --host-group lab"; rm -rf /';

export const HOSTILE_FINDING = '<img src=x onerror=alert(1)>';

/** The Hosts mockup's six hosts (access-ssh-hosts.html). */
export function mockHosts(): SSHHostView[] {
  return [
    sshHost({
      id: 'web-1',
      names: ['web-1.example.org'],
      host_groups: ['web'],
      last_sync: '2026-12-22T11:38:00Z',
      host_cert_until: '2026-12-29T10:00:00Z',
      accounts: ['anna'],
    }),
    sshHost({
      id: 'web-2',
      names: ['web-2.example.org'],
      host_groups: ['web'],
      state: 'stale',
      last_sync: '2026-12-22T08:29:00Z',
      applied: 12,
      behind: true,
      host_cert_until: '2026-12-29T10:00:00Z',
      accounts: ['anna', 'bob', 'deploy'],
      findings: [
        { kind: 'sshd', severity: 'warn', subject: 'sshd_config', detail: HOSTILE_FINDING },
        { kind: 'account', severity: 'warn', subject: 'deploy', detail: 'has a password' },
      ],
      notes: [
        {
          code: 'stale',
          text: 'No sync for 3 h 12 min: the host’s timer may be stopped (systemctl status portcullis-host.timer).',
        },
        { code: 'behind', text: 'Bundle 12 of 14 applied: anna’s new grant isn’t on this host yet.' },
      ],
    }),
    sshHost({
      id: 'db-1',
      names: ['db-1.lan'],
      host_groups: ['db'],
      last_sync: '2026-12-22T11:36:00Z',
      host_cert_until: '2026-12-28T10:00:00Z',
    }),
    sshHost({
      id: 'build-1',
      names: ['build-1.lan'],
      host_groups: ['lab'],
      enrolled: false,
      state: 'waiting for enrolment',
      applied: 0,
      behind: true,
      enrol_open: true,
    }),
    sshHost({
      id: 'nas',
      names: ['nas.lan'],
      addrs: ['192.0.2.20'],
      host_groups: ['lab'],
      managed: false,
      enrolled: false,
      state: 'unmanaged',
      applied: 0,
      host_cert_until: '2026-12-30T10:00:00Z',
    }),
    sshHost({
      id: 'old-pi',
      names: ['old-pi.lan'],
      host_groups: ['lab'],
      removed: true,
      state: 'removed',
      last_sync: '2026-12-19T22:10:00Z',
      applied: 11,
      behind: true,
    }),
  ];
}

export function mockGroups(): SSHHostGroupView[] {
  return [
    hostGroup({ id: 'web', label: 'Web servers', hosts: ['web-1', 'web-2'], trust_command: 'curl web' }),
    hostGroup({ id: 'db', label: 'Databases', hosts: ['db-1'], trust_command: 'curl db' }),
    hostGroup({ id: 'lab', label: 'Lab machines', hosts: ['build-1', 'nas', 'old-pi'], trust_command: LAB_TRUST }),
  ];
}

export interface Sent {
  method: string;
  path: string;
  query: string;
  body: Record<string, unknown> | undefined;
}

/** The SSH reads with the mockup's data plus routes; every request is logged. */
export function serveSSH(routes: Record<string, Route> = {}) {
  const sent: Sent[] = [];
  const all: Record<string, Route> = {
    'GET /api/session': () => json(makeSession({ fresh_auth: FA })),
    'GET /api/ssh/hosts': () => json({ hosts: mockHosts() }),
    'GET /api/ssh/hostgroups': () => json({ host_groups: mockGroups() }),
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

export function renderSSH(ui: React.ReactElement) {
  return renderWithSession(
    <ConfirmProvider>
      {ui}
      <Toaster />
    </ConfirmProvider>
  );
}

type FakePopup = { closed: boolean; close: () => void; location: { href: string } };

/** A fake sign-in popup behind window.open; answer() completes it as the callback page does. */
export function fakePopup() {
  const popup: FakePopup = {
    closed: false,
    close: () => {
      popup.closed = true;
    },
    location: { href: '' },
  };
  const open = vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
  async function answer(code = 'the-code'): Promise<void> {
    await waitFor(() => expect(popup.location.href).not.toBe(''));
    const state = new URL(popup.location.href).searchParams.get('state');
    const ev = new MessageEvent('message', {
      data: { type: 'portcullis-fresh-auth', code, state, error: '', kc_action_status: '' },
      origin: location.origin,
    });
    Object.defineProperty(ev, 'source', { value: popup });
    window.dispatchEvent(ev);
    popup.location.href = '';
  }
  return { open, answer };
}

/** Freeze Date at 24 Dec 2026 (times read "22 Dec, 08:29"); timers stay real. */
export function freezeDate() {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-24T12:00:00Z'));
}
