/**
 * Plan 7f Task 8: <HANodes> and <HASites> (was web/ha.js nodesHtml /
 * sitesHtml; the mockup's Nodes and Sites cards): the columns, the N−1
 * level words (never green when unknown), the maintenance cell with HA on
 * only, the footer sentence; below md, one card per node as drawn and no
 * Sites card.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { HANodes, HASites, MAINT_FOOT } from './ha-nodes';
import { mockHA, renderServers, serveServers } from './test-helpers';

beforeEach(() => {
  stubWide(true);
  // Now is the fixtures' day: short dates drop the year only in now's year,
  // so the real clock (2027 already in some zone) must not decide.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const qa = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const tone = (el: Element | null | undefined) => el?.querySelector('[class*="bg-"]')?.className.match(/bg-(success|warn|danger|info)/)?.[1];

function Both({ enabled = true }: { enabled?: boolean }) {
  const v = mockHA({ enabled });
  return (
    <main>
      <HANodes v={v} />
      <HASites sites={v.sites} />
    </main>
  );
}

describe('HANodes / HASites', () => {
  it('nodes, N−1 levels, sites; phone cards', async () => {
    serveServers({}, { runtime: 'kubernetes', fresh: true });
    const desk = renderServers(<Both />);
    await waitFor(() => expect(q('[data-ha-nodes]')).not.toBeNull());
    const heads = qa('[data-ha-nodes] thead th').map((th) => th.textContent);
    expect(heads).toEqual(['Node', 'Role', 'Class', 'Site', 'Ready', 'Fencing', 'If it fails (N−1)', 'Maintenance']);
    expect(qa('[data-ha-node]').map((r) => r.getAttribute('data-ha-node'))).toEqual(['n1', 'n2', 'n3', 'n4']);
    const n2 = q('[data-ha-node="n2"]')!;
    expect([...n2.querySelectorAll('td')].slice(0, 6).map((td) => td.textContent)).toEqual([
      'n2',
      'server',
      'home',
      'main',
      'Ready',
      'none',
    ]);
    expect(n2.querySelector('code')!.textContent).toBe('n2');
    expect(tone(n2.querySelectorAll('td')[5])).toBe('warn');
    expect(q('[data-ha-node="n1"] td:nth-child(6)')!.textContent).toBe('watchdog');
    expect(tone(q('[data-ha-node="n4"] td:nth-child(5)'))).toBe('danger');
    expect(q('[data-ha-node="n4"] td:nth-child(5)')!.textContent).toBe('Not ready');
    // The N−1 levels and their words.
    const levels = qa('[data-n1-level]').map((el) => [el.getAttribute('data-n1-level'), el.textContent, tone(el)]);
    expect(levels).toEqual([
      ['green', 'green', 'success'],
      ['yellow', 'yellow', 'warn'],
      ['red', 'red', 'danger'],
      ['unknown', 'unknown', 'danger'],
    ]);
    // The maintenance cells: on…, or until + off.
    expect(qa('[data-ha-maint-cell]')).toHaveLength(4);
    expect(q('[data-ha-node="n1"] [data-ha-maint-cell] [data-ha-maint="on"]')!.textContent).toBe('Maintenance on…');
    expect(q('[data-ha-node="n2"] [data-ha-maint-cell]')!.textContent).toBe('until 22 Dec, 14:40Maintenance off');
    expect(screen.getByText(MAINT_FOOT)).toBeTruthy();
    expect(MAINT_FOOT).toBe(
      'Maintenance: before a planned reboot. The node is drained and never fenced while it lasts (2 hours at most); turn it off once the node is Ready again.'
    );
    // Sites: the primary badge, the members, the gateway and the round trip.
    expect(qa('[data-ha-sites] thead th').map((th) => th.textContent)).toEqual([
      'Site',
      'Nodes',
      'Servers',
      'Ingress',
      'Mesh gateway',
      'Worst round trip',
    ]);
    const main = q('[data-ha-site="main"]')!;
    expect([...main.querySelectorAll('td')].map((td) => td.textContent)).toEqual([
      'main primary',
      'n1 n2 n4',
      'n1 n2',
      'n1 n2',
      'n1',
      '2 ms',
    ]);
    expect(tone(main.querySelector('td'))).toBe('info');
    expect(q('[data-ha-site="fsn"] td:last-child')!.textContent).toBe('38 ms');
    expect((await axe(desk.baseElement, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // No gateway: "none" in red; no round trip: "—"; no site record: "no record".
    serveServers({}, { runtime: 'kubernetes' });
    const v = mockHA();
    v.nodes[0] = { ...v.nodes[0]!, site: '' };
    renderServers(
      <main>
        <HANodes v={v} />
        <HASites sites={[{ name: 'edge <b>', primary: false, nodes: [], servers: [], gateway: null, ingress: [], rtt_ms: null }]} />
      </main>
    );
    await waitFor(() => expect(q('[data-ha-site]')).not.toBeNull());
    expect(q('[data-ha-node="n1"] td:nth-child(4)')!.textContent).toBe('no record');
    const edge = q('[data-ha-site="edge <b>"]')!;
    expect(edge.querySelector('b')).toBeNull();
    expect(edge.querySelector('td:nth-child(5)')!.textContent).toBe('none');
    expect(tone(edge.querySelector('td:nth-child(5)'))).toBe('danger');
    expect(edge.querySelector('td:last-child')!.textContent).toBe('—');
    cleanup();

    // HA off: no maintenance action, "—", no footer sentence.
    serveServers({}, { runtime: 'kubernetes' });
    renderServers(<Both enabled={false} />);
    await waitFor(() => expect(q('[data-ha-nodes]')).not.toBeNull());
    expect(q('[data-ha-maint]')).toBeNull();
    expect(qa('[data-ha-maint-cell]').map((c) => c.textContent)).toEqual(['—', '—', '—', '—']);
    expect(screen.queryByText(MAINT_FOOT)).toBeNull();
    cleanup();

    // Below md: one card per node as drawn, the actions visible; no Sites card.
    stubWide(false);
    serveServers({}, { runtime: 'kubernetes' });
    const phone = renderServers(<Both />);
    await waitFor(() => expect(q('[data-ha-node]')).not.toBeNull());
    expect(q('[data-ha-nodes] table')).toBeNull();
    expect(qa('[data-ha-node]')).toHaveLength(4);
    const c2 = q('[data-ha-node="n2"]')!;
    expect(c2.textContent).toContain('n2 · server · home · main');
    expect(c2.textContent).toContain('fencing: none · if it fails: yellow · maintenance until 22 Dec, 14:40');
    expect(c2.querySelector('[data-n1-level="yellow"]')).not.toBeNull();
    expect(c2.querySelector('[data-ha-maint-cell] [data-ha-maint="off"]')).not.toBeNull();
    expect(q('[data-ha-node="n1"] [data-ha-maint="on"]')).not.toBeNull();
    expect(q('[data-ha-node="n4"]')!.textContent).toContain('if it fails: unknown');
    expect(q('[data-ha-sites]')).toBeNull();
    expect((await axe(phone.baseElement, AXE_RULES)).violations).toEqual([]);
  });
});
