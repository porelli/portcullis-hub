/**
 * Plan 9b Task 8: "VPN devices and SSH" on a person's page: the VPN rows
 * (Remove… only with can.vpn_remove) and Plan 6's SSH card mounted in
 * data-pp-ssh, its Revoke all asking with the old text.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ConfirmProvider } from '@portcullis/ui';
import type { HelpCan, MySSHView } from '@portcullis/api';
import { json, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { AccessCard } from './access-card';
import { ALL_HELP, NO_HELP, signinView } from '../../test/signin-fixtures';
import { SESSIONS, findEl } from '../../test/person-fixtures';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SSH: MySSHView = {
  enabled: true,
  user: 'bob',
  host_groups: [
    { id: 'web', label: 'Web', accounts: ['bob'], sudo: false, hosts: ['web-1'], until: '2026-12-22T18:00:00Z' },
  ],
  certificates: [],
  commands: [],
  download: '',
};
const DEVICES = [
  {
    id: 'd1',
    provider: 'builtin',
    provider_label: 'Built-in VPN',
    name: 'bob-phone',
    address: '10.8.0.2',
    online: true,
    managed: true,
  },
];

function serve(can: HelpCan) {
  const sent: string[] = [];
  mockApi({
    'GET /api/session': () => json(SESSIONS.alice),
    'GET /api/directory/users/bob/signin': () => json(signinView({ can })),
    'GET /api/people/bob/vpn-devices': () => json(DEVICES),
    'GET /api/directory/users/bob/ssh': () => json(SSH),
    'POST /api/directory/users/bob/ssh/revoke-all': () => {
      sent.push('revoke-all');
      return json({ revoked: 2 });
    },
  });
  return sent;
}

describe('<AccessCard>', () => {
  it('VPN rows and the SSH card mounted with its hooks', async () => {
    const sent = serve(ALL_HELP);
    const user = userEvent.setup();
    const r = renderWithSession(
      <ConfirmProvider>
        <AccessCard user="bob" />
      </ConfirmProvider>
    );
    const sec = await findEl(r.container, '#pp-access');
    expect(screen.getByRole('heading', { level: 2, name: 'VPN devices and SSH' })).toBeInTheDocument();
    await findEl(sec, '[data-msi-vpn] [data-vpn-id="d1"]');
    await findEl(sec, '[data-msi-act="vpn-remove"][data-vpn-id="d1"]');
    const ssh = await findEl(sec, '[data-pp-ssh="bob"] [data-ssh-card="bob"]');
    expect(ssh).toHaveTextContent('web');
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);

    // Revoke all asks with the old text; Cancel sends nothing.
    const rv = screen.getByRole('button', { name: 'Revoke all SSH certificates…' });
    await waitFor(() => expect(rv).not.toBeDisabled());
    await user.click(rv);
    const dlg = await screen.findByRole('dialog', { name: 'Revoke every SSH certificate of bob?' });
    expect(dlg).toHaveTextContent('Hosts refuse them from their next sync.');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(sent).toEqual([]);
    await user.click(rv);
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Revoke all' }));
    await waitFor(() => expect(sent).toEqual(['revoke-all']));
    cleanup();

    // Without can.vpn_remove: the rows, no Remove.
    serve(NO_HELP);
    const r2 = renderWithSession(<AccessCard user="bob" />);
    await findEl(r2.container, '[data-vpn-id="d1"]');
    await findEl(r2.container, '[data-ssh-card="bob"]');
    expect(r2.container.querySelector('[data-msi-act="vpn-remove"]')).toBeNull();
  });
});
