/**
 * Plan 7f Task 4: <ServersSection> (the plan's servers-section.test.tsx,
 * ruling R1): it mounts the servers card in #servers-root, or on
 * Kubernetes with ?sub=ha the HA page in #ha-section #ha-root (which is
 * not in the DOM anywhere else: the old `hidden`); the header's status
 * line; ?server=<id> scrolls to that row and flashes it.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { haView, renderServers, serveServers } from '../servers/test-helpers';
import { ServersSection } from './servers';

beforeEach(() => stubWide(true));
afterEach(() => {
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

  it('a failed servers read: the status line says so', async () => {
    serveServers({ 'GET /api/servers': () => new Response('boom\n', { status: 500, headers: { 'Content-Type': 'text/plain' } }) });
    open();
    await screen.findByRole('alert');
    await waitFor(() => expect(status()).toBe("The servers couldn't be loaded"));
  });
});
