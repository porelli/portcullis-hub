/**
 * Plan 7f Task 4: <ServersSection> (the plan's servers-section.test.tsx,
 * ruling R1): it mounts the servers card in #servers-root, or on
 * Kubernetes with ?sub=ha the HA page in #ha-section #ha-root (which is
 * not in the DOM anywhere else: the old `hidden`); the header's status
 * line; ?server=<id> scrolls to that row and flashes it.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { fakePopup } from '../../ssh/test-helpers';
import { haView, renderServers, server, serveServers } from '../servers/test-helpers';
import type { JoinCodeDialogProps } from '../servers/join-code-dialog';
import { ServersSection } from './servers';

// The join answers the section hands the dialog (a pass-through: the real dialog renders).
const joinAnswers = vi.hoisted(() => [] as JoinCodeDialogProps['answer'][]);
vi.mock('../servers/join-code-dialog', async (importOriginal) => {
  const real = await importOriginal<typeof import('../servers/join-code-dialog')>();
  return {
    ...real,
    JoinCodeDialog: (p: JoinCodeDialogProps) => {
      joinAnswers.push(p.answer);
      return <real.JoinCodeDialog {...p} />;
    },
  };
});

beforeEach(() => {
  stubWide(true);
  joinAnswers.length = 0;
});
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const status = () => document.querySelector('[data-settings-status]')?.textContent;
const roots = (c: Element) => [...c.querySelectorAll('[id$="-root"]')].map((e) => e.id);

function open(search = 'section=servers') {
  window.history.replaceState(null, '', '/settings/?' + search);
  return renderServers(
    <SectionStatusProvider>
      <SectionStatusLine />
      <main>
        <ServersSection query={new URLSearchParams(search)} />
      </main>
    </SectionStatusProvider>
  );
}

describe('<ServersSection>', () => {
  it('mounts in #servers-root; HA in #ha-section #ha-root on kubernetes only', async () => {
    // Docker: the servers card in #servers-root, no #ha-section, no pills.
    serveServers();
    const docker = open();
    await screen.findByText('Garage NAS');
    expect(roots(docker.container)).toEqual(['servers-root']);
    expect(docker.container.querySelector('#servers-root section#servers[data-servers]')).not.toBeNull();
    expect(docker.container.querySelector('#ha-section')).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    await waitFor(() => expect(status()).toBe('The primary and 3 workers · 1 offline · scheduled backups on 2 of 4'));
    expect((await axe(docker.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Kubernetes, the nodes: #servers-root under the pills, the HA state in the status line.
    serveServers({}, { runtime: 'kubernetes', ha: haView({ enabled: true }) });
    const kube = open();
    await screen.findByText('NUC 1');
    expect(roots(kube.container)).toEqual(['servers-root']);
    expect(kube.container.querySelector('#ha-section')).toBeNull();
    expect(screen.getByRole('tablist', { name: 'Servers' })).toBeTruthy();
    await waitFor(() => expect(status()).toBe('4 cluster nodes on 2 sites · HA is on'));
    cleanup();

    // Kubernetes, ?sub=ha: #ha-section #ha-root, no #servers-root; haStatus in the status line.
    serveServers(
      {},
      {
        runtime: 'kubernetes',
        ha: haView({
          enabled: true,
          checklist: [
            { id: 'a', ok: false, text: '' },
            { id: 'b', ok: false, text: '' },
          ],
        } as never),
      }
    );
    const ha = open('section=servers&sub=ha');
    await waitFor(() => expect(ha.container.querySelector('#ha-section > #ha-root')).not.toBeNull());
    expect(roots(ha.container)).toEqual(['ha-root']);
    expect(ha.container.querySelector('#servers-root')).toBeNull();
    await waitFor(() => expect(status()).toBe('4 cluster nodes on 2 sites · HA is on, 2 checklist items missing'));
    expect((await axe(ha.container, AXE_RULES)).violations).toEqual([]);
  });

  it('?server=<id> scrolls to that row and flashes it, once', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    serveServers();
    const { container } = open('section=servers&server=attic-pi');
    await screen.findByText('Attic Pi');
    const row = container.querySelector('[data-server="attic-pi"]')!;
    await waitFor(() => expect(row.hasAttribute('data-opt-flash')).toBe(true));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(row);
    await waitFor(() => expect(window.location.search).toBe('?section=servers'));
    expect(container.querySelector('[data-server="nas-garage"]')!.hasAttribute('data-opt-flash')).toBe(false);
  });

  it('Settings… opens that server’s Settings sheet; closing it leaves the table', async () => {
    serveServers({
      'GET /api/servers/nas-garage': () =>
        json({ ...server('nas-garage', 'Garage NAS'), local_networks: [], local_networks_default: true }),
    });
    const { container } = open();
    await screen.findByText('Garage NAS');
    const row = container.querySelector('[data-server="nas-garage"]')!;
    await userEvent.click(row.querySelector<HTMLButtonElement>('[data-srv-act="details"]')!);
    const form = await waitFor(() => {
      const f = document.querySelector('[data-srv-settings="nas-garage"]');
      if (!f) throw new Error('not yet');
      return f;
    });
    expect(screen.getByRole('dialog', { name: 'Garage NAS' }).contains(form)).toBe(true);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(document.querySelector('[data-srv-settings]')).toBeNull());
    expect(container.querySelector('[data-server="nas-garage"]')).not.toBeNull();
  });

  it('Add a cluster node… opens the sheet; its answer opens the join dialog once, then the list is read again', async () => {
    const CODE = 'pcj2.SECRET-JOIN-CODE';
    const { open: popup, answer } = fakePopup();
    const sent = serveServers(
      {
        'POST /api/servers': () =>
          json(
            {
              code: CODE,
              expires_at: '2026-11-16T10:15:00Z',
              op_id: 'abc',
              op: 'node_join',
              poll: '/api/servers/n5/op?op_id=abc',
              role: 'agent',
              warnings: [],
              command: 'curl -fsSL https://example.org/node/join.sh | sudo sh',
            },
            201
          ),
        'GET /api/servers/n5/op': () => json({ op_id: 'abc', op: 'node_join', ok: false, running: true, steps: [] }),
      },
      { runtime: 'kubernetes', fresh: true }
    );
    const { container, client } = open();
    await screen.findByText('NUC 1');
    await userEvent.click(container.querySelector<HTMLButtonElement>('[data-servers] [data-srv-act="add"]')!);
    const sheet = await screen.findByRole('dialog', { name: 'Add a cluster node' });
    // The sites listed (siteNames): main first.
    expect([...sheet.querySelectorAll('#srv-add-sites option')].map((o) => o.getAttribute('value'))).toEqual(['main', 'fsn']);
    await userEvent.type(sheet.querySelector<HTMLInputElement>('#srv-add-id')!, 'n5');
    const reads = sent.filter((s) => s.method === 'GET' && s.path === '/api/servers').length;
    fireEvent.click(sheet.querySelector('[data-srv-act="add"]')!);
    expect(popup).toHaveBeenCalledTimes(1);
    await answer('proof');
    const dialog = await screen.findByRole('dialog', { name: 'Join code for an agent node' });
    expect(screen.queryByRole('dialog', { name: 'Add a cluster node' })).toBeNull();
    expect(dialog.querySelector('[data-srv-code]')?.textContent).toBe(CODE);
    expect(sent.find((s) => s.method === 'POST')!.body).toMatchObject({ id: 'n5', kind: 'cluster-node' });
    await waitFor(() => expect(sent.filter((s) => s.method === 'GET' && s.path === '/api/servers').length).toBeGreaterThan(reads));
    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(document.querySelector('[data-srv-code-dialog]')).toBeNull());
    expect(document.documentElement.outerHTML).not.toContain(CODE);
    expect(
      JSON.stringify([
        client
          .getQueryCache()
          .getAll()
          .map((x) => [x.queryKey, x.state.data]),
        client
          .getMutationCache()
          .getAll()
          .map((m) => [m.state.data, m.state.variables]),
      ])
    ).not.toContain(CODE);
    expect(location.href).not.toContain(CODE);
  });

  it('once the node has joined, the section forgets the join code too (the dialog stays)', async () => {
    const CODE = 'pcj2.SECRET-JOIN-CODE';
    const { answer } = fakePopup();
    let running = true;
    serveServers(
      {
        'POST /api/servers': () =>
          json(
            {
              code: CODE,
              expires_at: '2026-11-16T10:15:00Z',
              op_id: 'abc',
              op: 'node_join',
              poll: '/api/servers/n5/op?op_id=abc',
              role: 'agent',
              warnings: [],
              command: 'curl -fsSL https://example.org/node/join.sh | sudo sh',
            },
            201
          ),
        'GET /api/servers/n5/op': () =>
          json({
            op_id: 'abc',
            op: 'node_join',
            ok: !running,
            running,
            steps: [{ key: 'enrolled', label: 'Waiting for the machine to join', state: running ? 'running' : 'done' }],
          }),
      },
      { runtime: 'kubernetes', fresh: true }
    );
    const { container } = open();
    await screen.findByText('NUC 1');
    await userEvent.click(container.querySelector<HTMLButtonElement>('[data-servers] [data-srv-act="add"]')!);
    const sheet = await screen.findByRole('dialog', { name: 'Add a cluster node' });
    await userEvent.type(sheet.querySelector<HTMLInputElement>('#srv-add-id')!, 'n5');
    fireEvent.click(sheet.querySelector('[data-srv-act="add"]')!);
    await answer('proof');
    const dialog = await screen.findByRole('dialog', { name: 'Join code for an agent node' });
    expect(dialog.querySelector('[data-srv-code]')?.textContent).toBe(CODE);
    expect(joinAnswers.at(-1)?.code).toBe(CODE);

    // The op ends well (R20): the dialog shows "used", and the section's
    // copy of the answer keeps everything but the code.
    running = false;
    await waitFor(() => expect(document.querySelector('[data-srv-code-used]')).not.toBeNull(), { timeout: 4000 });
    await waitFor(() => expect(joinAnswers.at(-1)?.code).toBe(''));
    expect(joinAnswers.at(-1)).toMatchObject({ op_id: 'abc', poll: '/api/servers/n5/op?op_id=abc', role: 'agent' });
    expect(document.querySelector('[data-srv-code-dialog]')).not.toBeNull();
    expect(document.documentElement.outerHTML).not.toContain(CODE);
  });

  it('a failed servers read: the status line says so', async () => {
    serveServers({ 'GET /api/servers': () => new Response('boom\n', { status: 500, headers: { 'Content-Type': 'text/plain' } }) });
    open();
    await screen.findByRole('alert');
    await waitFor(() => expect(status()).toBe("The servers couldn't be loaded"));
  });
});
