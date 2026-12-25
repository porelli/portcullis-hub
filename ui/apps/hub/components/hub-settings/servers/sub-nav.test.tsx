/**
 * Plan 7f Task 4: <SubNav> (Kubernetes only; the old page drew HA below
 * the nodes): the pills "Cluster nodes <n>" and "High availability". A
 * pick replaces the URL (never a push); ?sub=ha anywhere but Kubernetes,
 * or an unknown sub, falls back to the servers and replaces the URL.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { ServersSection } from '../sections/servers';
import { SubNav } from './sub-nav';
import { renderServers, serveServers } from './test-helpers';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const here = () => window.location.pathname + window.location.search;

function open(search: string) {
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

describe('<SubNav>', () => {
  it('pills with the node count; the current one selected', async () => {
    const onPick = vi.fn();
    const { container, rerender } = render(<SubNav current="servers" nodes={4} onPick={onPick} />);
    const list = screen.getByRole('tablist', { name: 'Servers' });
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    expect(tabs.map((t) => t.textContent)).toEqual(['Cluster nodes 4', 'High availability']);
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect(tabs[0]!.getAttribute('aria-controls')).toBe('servers-root');
    expect(tabs[1]!.getAttribute('aria-controls')).toBeNull();
    for (const t of tabs) expect(t.className).toContain('min-h-[var(--pc-touch)]');
    await userEvent.click(tabs[1]!);
    expect(onPick).toHaveBeenCalledWith('ha');
    await userEvent.click(tabs[0]!);
    expect(onPick).toHaveBeenCalledTimes(1); // the current pill does nothing
    rerender(<SubNav current="ha" nodes={undefined} onPick={onPick} />);
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Cluster nodes', 'High availability']);
    expect(screen.getAllByRole('tab')[1]!.getAttribute('aria-controls')).toBe('ha-section');
    // Arrow keys move between the pills.
    screen.getAllByRole('tab')[1]!.focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(onPick).toHaveBeenLastCalledWith('servers');
    expect(document.activeElement).toBe(screen.getAllByRole('tab')[0]);
    expect(
      (await axe(container, { ...AXE_RULES, rules: { ...AXE_RULES.rules, 'aria-valid-attr-value': { enabled: false } } })).violations
    ).toEqual([]);
  });

  it('only on kubernetes; picks replace the URL; ?sub=ha elsewhere falls back', async () => {
    const length = window.history.length;
    serveServers({}, { runtime: 'kubernetes' });
    const { container } = open('section=servers&sub=ha');
    await waitFor(() => expect(container.querySelector('#ha-section #ha-root')).not.toBeNull());
    expect(container.querySelector('#servers-root')).toBeNull();
    await waitFor(() => expect(here()).toBe('/settings/?section=servers&sub=ha'));
    const tabs = await screen.findAllByRole('tab');
    await waitFor(() => expect(tabs[0]!.textContent).toBe('Cluster nodes 4'));
    expect(tabs[1]!.getAttribute('aria-selected')).toBe('true');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(tabs[0]!);
    await waitFor(() => expect(here()).toBe('/settings/?section=servers'));
    expect(container.querySelector('#servers-root')).not.toBeNull();
    expect(container.querySelector('#ha-section')).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'High availability' }));
    await waitFor(() => expect(here()).toBe('/settings/?section=servers&sub=ha'));
    expect(window.history.length).toBe(length); // replaced, never pushed
    cleanup();

    // Docker: no pills; ?sub=ha falls back to the servers and the URL loses it.
    serveServers();
    const docker = open('section=servers&sub=ha');
    await screen.findByText('Garage NAS');
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(docker.container.querySelector('#ha-section')).toBeNull();
    expect(docker.container.querySelector('#servers-root')).not.toBeNull();
    await waitFor(() => expect(here()).toBe('/settings/?section=servers'));
    cleanup();

    // Kubernetes, an unknown sub: the nodes, and the URL replaced.
    serveServers({}, { runtime: 'kubernetes' });
    const odd = open('section=servers&sub=nodes');
    await screen.findByText('NUC 1');
    expect(odd.container.querySelector('#servers-root')).not.toBeNull();
    expect(screen.getByRole('tab', { name: /Cluster nodes/ }).getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(here()).toBe('/settings/?section=servers'));
  });
});
