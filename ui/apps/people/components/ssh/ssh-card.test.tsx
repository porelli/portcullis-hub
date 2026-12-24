/**
 * Plan 6 Task 11: the people SSH card (web/myssh.js card() and mount();
 * the old TestMySSHCard, case for case): server text as text, the short
 * fingerprint with the full one in title, the commands with Copy and the
 * download link only for https:; a person's card has no commands; any
 * refusal (or SSH off) renders nothing.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { MySSHView } from '@portcullis/api';
import { ConfirmProvider } from '@portcullis/ui';
import { json, makeSession, mockApi, renderWithSession, type Route } from '../../../../packages/ui/test/session-fixture';
import { MySSHCard, PersonSSHCard } from './ssh-card';

const AXE_RULES = { rules: { 'color-contrast': { enabled: false } } };

function stubWide(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px') ? wide : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-17T12:00:00Z'));
  stubWide(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The old TestMySSHCard's view. */
function mine(over: Partial<MySSHView> = {}): MySSHView {
  return {
    enabled: true,
    user: 'alice',
    host_groups: [
      { id: 'web', label: 'Web <b>', accounts: ['alice'], sudo: true, hosts: ['web-1'], until: '2026-11-17T18:00:00Z' },
    ],
    certificates: [
      {
        time: '2026-11-17T10:00:00Z',
        user: 'alice',
        host_group: 'web',
        serial: '1',
        key_fp: 'SHA256:abc',
        principals: ['alice'],
        valid_before: '2026-11-17T18:00:00Z',
        flow: 'pkce',
        addr: '',
      },
    ],
    commands: ['portcullis login example.com', 'portcullis ssh-config --install'],
    download: 'https://github.com/porelli/portcullis-hub/releases',
    ...over,
  };
}

interface Sent {
  method: string;
  path: string;
}

function serve(routes: Record<string, Route>) {
  const sent: Sent[] = [];
  const all: Record<string, Route> = {
    'GET /api/session': () => json(makeSession({ listener: 'people', is_admin: false })),
    ...routes,
  };
  const wrapped: Record<string, Route> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = (req) => {
      sent.push({ method: req.method, path: new URL(req.url).pathname });
      return r(req);
    };
  }
  mockApi(wrapped);
  return sent;
}

const render = (ui: React.ReactElement) => renderWithSession(<ConfirmProvider>{ui}</ConfirmProvider>);

describe('<MySSHCard> / <PersonSSHCard>', () => {
  it('card lists as text with commands and https download', async () => {
    let revoked = false;
    const sent = serve({
      'GET /api/me/ssh': () => json(revoked ? mine({ certificates: [] }) : mine()),
      'POST /api/me/ssh/revoke-all': () => {
        revoked = true;
        return json({ revoked: 1 });
      },
    });
    const { baseElement, container } = render(<MySSHCard />);
    const card = await waitFor(() => {
      const c = container.querySelector<HTMLElement>('[data-ssh-card="alice"]');
      if (!c) throw new Error('no card');
      return c;
    });
    expect(within(card).getByRole('heading', { name: 'SSH access' })).toBeTruthy();
    expect(card.textContent).toContain('Where you can sign in with SSH, through your groups.');
    // The label is text: "Web <b>" literally, never a <b> element.
    expect(card.textContent).toContain('Web <b>');
    expect(card.querySelector('b')).toBeNull();
    const groups = within(card).getByRole('table', { name: 'Host groups' });
    expect(within(groups).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Host group',
      'Accounts',
      'sudo',
      'Hosts',
      'Certificates until',
    ]);
    const alice = within(groups)
      .getAllByText('alice')
      .find((n) => n.tagName === 'CODE');
    expect(alice?.outerHTML).toMatch(/^<code[^>]*>alice<\/code>$/);
    expect(groups.textContent).toContain('yes');
    expect(groups.textContent).toContain('web-1');
    expect(groups.textContent).toContain('17 Nov, 18:00');

    const certs = within(card).getByRole('table', { name: 'Certificates' });
    expect(within(certs).getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Host group',
      'Key',
      'Valid until',
      'How',
    ]);
    const fp = within(certs).getByText('SHA256:abc');
    expect(fp.getAttribute('title')).toBe('SHA256:abc');
    expect(certs.textContent).toContain('pkce');

    // Start: the download link (https) and the commands with Copy.
    expect(within(card).getByRole('heading', { name: 'Start' })).toBeTruthy();
    expect(card.textContent).toContain('Install the Portcullis CLI (download), then run:');
    const dl = within(card).getByRole('link', { name: 'download' });
    expect(dl.outerHTML).toContain('href="https://github.com/porelli/portcullis-hub/releases"');
    expect(dl.getAttribute('target')).toBe('_blank');
    expect(dl.getAttribute('rel')).toBe('noopener');
    for (const c of ['portcullis login example.com', 'portcullis ssh-config --install']) {
      expect(within(card).getByText(c).tagName).toBe('CODE');
    }
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await userEvent.click(within(card).getByRole('button', { name: 'Copy portcullis login example.com' }));
    expect(writeText).toHaveBeenCalledWith('portcullis login example.com');
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    // Revoke: the old question, Cancel sends nothing; approve shows Revoked 1.
    expect(card.textContent).toContain('Do this when you lose a device.');
    await userEvent.click(within(card).getByRole('button', { name: 'Revoke all my SSH certificates…' }));
    let dlg = await screen.findByRole('dialog', { name: 'Revoke all your SSH certificates?' });
    expect(dlg.textContent).toContain(
      'Do this when you lost a device. Sign in again with portcullis login to get new ones.'
    );
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.filter((s) => s.method === 'POST')).toEqual([]);

    await userEvent.click(within(card).getByRole('button', { name: 'Revoke all my SSH certificates…' }));
    dlg = await screen.findByRole('dialog', { name: 'Revoke all your SSH certificates?' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Revoke all' }));
    const status = await screen.findByText('Revoked 1.');
    expect(status.getAttribute('role')).toBe('status');
    expect(sent.filter((s) => s.method === 'POST').map((s) => s.path)).toEqual(['/api/me/ssh/revoke-all']);
    // The card is read again: the certificates are gone.
    await waitFor(() => expect(within(card).queryByRole('table', { name: 'Certificates' })).toBeNull());
  });

  it('a non-https download has no link', async () => {
    serve({ 'GET /api/me/ssh': () => json(mine({ download: 'javascript:alert(1)' })) });
    const { container } = render(<MySSHCard />);
    const card = await waitFor(() => {
      const c = container.querySelector<HTMLElement>('[data-ssh-card="alice"]');
      if (!c) throw new Error('no card');
      return c;
    });
    expect(card.textContent).toContain('Install the Portcullis CLI, then run:');
    expect(within(card).queryByRole('link')).toBeNull();
    expect(container.innerHTML).not.toContain('href=');
    expect(container.innerHTML).not.toContain('javascript:');
  });

  it("a person's card has no commands and says Revoke all SSH certificates", async () => {
    const sent = serve({
      'GET /api/directory/users/bob.smith/ssh': () => json(mine({ user: 'bob.smith', host_groups: [] })),
      'POST /api/directory/users/bob.smith/ssh/revoke-all': () => json({ revoked: 2 }),
    });
    const { baseElement, container } = render(<PersonSSHCard user="bob.smith" />);
    const card = await waitFor(() => {
      const c = container.querySelector<HTMLElement>('[data-ssh-card="bob.smith"]');
      if (!c) throw new Error('no card');
      return c;
    });
    expect(card.textContent).toContain('No SSH access.');
    expect(card.textContent).not.toContain('No SSH access yet');
    expect(card.textContent).not.toContain('Where you can sign in with SSH');
    expect(card.textContent).not.toContain('portcullis login');
    expect(card.textContent).not.toContain('Install the Portcullis CLI');
    expect(within(card).queryByRole('heading', { name: 'Start' })).toBeNull();
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(card).getByRole('button', { name: 'Revoke all SSH certificates…' }));
    const dlg = await screen.findByRole('dialog', { name: 'Revoke every SSH certificate of bob.smith?' });
    expect(dlg.textContent).toContain('Hosts refuse them from their next sync.');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Revoke all' }));
    expect((await screen.findByText('Revoked 2.')).getAttribute('role')).toBe('status');
    expect(sent.filter((s) => s.method === 'POST').map((s) => s.path)).toEqual([
      '/api/directory/users/bob.smith/ssh/revoke-all',
    ]);
  });

  it('a refusal renders nothing', async () => {
    for (const [status, body] of [
      [403, 'forbidden'],
      [404, 'not found'],
      [503, 'ssh: not available'],
    ] as const) {
      const sent = serve({
        'GET /api/me/ssh': () => new Response(body, { status }),
        'GET /api/directory/users/bob/ssh': () => new Response(body, { status }),
      });
      const { container, unmount } = render(
        <div data-testid="box">
          <MySSHCard />
          <PersonSSHCard user="bob" />
        </div>
      );
      await waitFor(() =>
        expect(sent.map((s) => s.path).filter((p) => p !== '/api/session').sort()).toEqual([
          '/api/directory/users/bob/ssh',
          '/api/me/ssh',
        ])
      );
      await new Promise((r) => setTimeout(r, 20));
      expect(container.querySelector('[data-testid="box"]')!.innerHTML).toBe('');
      unmount();
      vi.unstubAllGlobals();
      stubWide(true);
    }
    // SSH switched off: nothing either.
    serve({ 'GET /api/me/ssh': () => json(mine({ enabled: false })) });
    const { container } = render(
      <div data-testid="box">
        <MySSHCard />
      </div>
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(container.querySelector('[data-testid="box"]')!.innerHTML).toBe('');
  });

  it('empty self card; phone stacks the host groups', async () => {
    stubWide(false);
    serve({
      'GET /api/me/ssh': () =>
        json(
          mine({
            commands: [],
            host_groups: [
              { id: 'db', label: '', accounts: ['alice', 'deploy'], sudo: false, hosts: [], until: '' },
            ],
          })
        ),
    });
    const { container, baseElement } = render(<MySSHCard />);
    const card = await waitFor(() => {
      const c = container.querySelector<HTMLElement>('[data-ssh-card="alice"]');
      if (!c) throw new Error('no card');
      return c;
    });
    expect(within(card).queryByRole('table', { name: 'Host groups' })).toBeNull();
    const list = within(card).getByRole('list', { name: 'Host groups' });
    expect(list.textContent).toContain('db');
    expect(list.textContent).toContain('deploy');
    expect(list.textContent).toContain('—');
    expect(within(card).queryByRole('heading', { name: 'Start' })).toBeNull();
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
  });

  it('no host groups on the self card', async () => {
    serve({ 'GET /api/me/ssh': () => json(mine({ host_groups: [], certificates: [] })) });
    const { container } = render(<MySSHCard />);
    await waitFor(() =>
      expect(container.textContent).toContain('No SSH access yet: an administrator grants it through a group.')
    );
  });
});
