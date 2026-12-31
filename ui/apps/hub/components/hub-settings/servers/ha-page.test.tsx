/**
 * Plan 7f Task 8: <HAPage> (was web/ha.js pageHtml / errorHtml;
 * TestWebHAPage case for case): the banner, HA on / off with the
 * guarantee from its code, the checklist and the command (HA off only),
 * the warnings, quorum, nodes, sites, the front door, the volumes and the
 * known gaps; a failed read shows only the banner, the error with Try
 * again and the command line. Every server value is text (Review Focus 3)
 * and unknown values are never green (Review Focus 5).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { HAView } from '@portcullis/api';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { ITEM_LABEL } from '../../../lib/hub-settings/servers/ha';
import { HAPage, HA_BANNER } from './ha-page';
import { MAINT_UNTIL, mockHA, renderServers, serveServers, writes } from './test-helpers';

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

/** TestWebHAPage's v (HA off, hostile texts). */
function offView(): HAView {
  return mockHA({
    enabled: false,
    checklist: [
      { id: 'nodes', ok: false, text: 'at least 3 nodes' },
      { id: 'watchdog', ok: false, text: "node <b>n3</b> has no watchdog: fencing can't be confirmed" },
      { id: 'ingress', ok: true, text: '' },
    ],
    guarantee: 'Degraded: one more failure may lose the last writes',
    guarantee_code: 'degraded',
    nodes: [
      { name: '<i>n1</i>', role: 'server', class: 'home', site: 'main', ready: true, fencing: false, n_minus_1: 'unknown' },
      { name: 'n2', role: 'server', class: '<u>x</u>', site: '', ready: false, fencing: true, n_minus_1: '<x>' as 'unknown' },
    ],
    quorum: { etcd: { voters: 3, healthy: 2 }, vault: { voters: 3, healthy: 1 }, sentinel: { voters: 3, healthy: 3 } },
    sites: [{ name: 'main', primary: true, nodes: ['n1'], servers: ['n1'], gateway: null, ingress: [], rtt_ms: null }],
    dns: [],
    credentials_note: "Porkbun API keys can change every domain in the account: Portcullis can't narrow them",
    frontdoor: { state: '', error: '', snapshot_stale: false, snapshot_at: '' },
    volumes: [{ name: 'hub-state-r', robustness: 'degraded', degraded_since: null }],
    warnings: ['node gone: revoked; waiting for quorum to remove its etcd member', '<b>w</b>', '<img src=x onerror=alert(1)>'],
    known_gaps: ['Device enrolment (enroll) runs as one copy <i>g</i>'],
  });
}

async function shown(v: HAView | (() => Response), opts: { impersonating?: boolean } = {}) {
  const sent = serveServers({ 'GET /api/ha': typeof v === 'function' ? v : () => json(v) }, { runtime: 'kubernetes', ...opts });
  const r = renderServers(
    <main>
      <HAPage />
    </main>
  );
  await waitFor(() => expect(q('[data-ha-banner]')).not.toBeNull());
  await waitFor(() => expect(q('[data-ha-enabled], [data-ha-error]')).not.toBeNull());
  return { sent, ...r };
}

/** No hostile markup became an element; the one action is maintenance (or Copy / Try again), never an enable. */
function literalAndNoEnable(container: HTMLElement) {
  for (const tag of ['i', 'u', 'x', 'script', 'img']) {
    expect(container.querySelector(tag), tag).toBeNull();
  }
  // The only <b>s are the checklist's own labels.
  for (const b of container.querySelectorAll('b')) expect(Object.values(ITEM_LABEL)).toContain(b.textContent);
  expect(container.querySelector('img, script')).toBeNull();
  for (const b of container.querySelectorAll('button')) {
    const ok = b.hasAttribute('data-ha-maint') || /^(Copy|Try again)/.test(b.textContent || '');
    expect(ok, `button ${b.textContent}`).toBe(true);
  }
  expect(container.textContent).not.toMatch(/Turn HA on|Enable HA/);
}

describe('HAPage', () => {
  it('the page, case for case', async () => {
    // HA off: the banner, the checklist with each failing text, the command, no maintenance.
    const off = await shown(offView());
    const { container } = off;
    expect(q('[data-ha-banner]')!.textContent).toBe(HA_BANNER);
    expect(q('[data-ha-banner]')!.textContent).toBe(
      'High availability is experimental. Try it on a test install first; leaving HA means a backup, a fresh init and a restore.'
    );
    expect(q('[data-ha-enabled]')!.textContent).toContain('HA is off');
    // The guarantee from its code (the mockup's words), not the Hub's text.
    expect(q('[data-ha-enabled]')!.textContent).toContain('One failure may lose the last seconds of writes');
    expect(screen.getByRole('heading', { name: 'Checklist' })).toBeTruthy();
    expect(container.textContent).toContain('What’s still missing for “zero loss on one failure”.');
    const items = qa('[data-ha-checklist] [data-ha-item]');
    expect(items.map((li) => [li.getAttribute('data-ha-item'), li.getAttribute('data-ok')])).toEqual([
      ['nodes', 'false'],
      ['watchdog', 'false'],
      ['ingress', 'true'],
    ]);
    // The icon's meaning for screen readers (sr-only), the label, and the text only when not OK.
    expect(items[0]!.textContent).toBe('Not yet. 3 or more nodes: at least 3 nodes');
    expect(items[1]!.textContent).toBe("Not yet. Watchdogs (fencing): node <b>n3</b> has no watchdog: fencing can't be confirmed");
    expect(items[2]!.textContent).toBe('OK. Ingress nodes');
    expect(items.map((li) => li.querySelector('svg')!.getAttribute('class'))).toEqual([
      expect.stringContaining('lucide-circle-x'),
      expect.stringContaining('lucide-circle-x'),
      expect.stringContaining('lucide-circle-check'),
    ]);
    const cmd = q('[data-ha-command]')!;
    expect(cmd.textContent).toContain('Once every item is OK, turn HA on from the server’s command line (it can’t be done here):');
    expect(cmd.querySelector('code')!.textContent).toBe('./portcullis ha enable');
    expect(cmd.textContent).toContain(
      'It shows the same checklist and asks before it changes anything; sign-in is down for a few minutes during the switch.'
    );
    expect(q('[data-ha-maint]')).toBeNull();
    // Warnings, a hostile one as text (Review Focus 3).
    const warns = qa('[data-ha-warnings] li').map((li) => li.textContent);
    expect(warns).toEqual(['node gone: revoked; waiting for quorum to remove its etcd member', '<b>w</b>', '<img src=x onerror=alert(1)>']);
    // Quorum: etcd 2/3 warn, Vault 1/3 danger.
    const quorum = qa('[data-ha-quorum] > *').map((b) => [b.textContent, b.className.match(/bg-(success|warn|danger)/)?.[1]]);
    expect(quorum).toEqual([
      ['etcd 2/3', 'warn'],
      ['Vault 1/3', 'danger'],
      ['Sentinel 3/3', 'success'],
    ]);
    // Nodes: hostile names as text, the unknown N−1 level red.
    expect(q('[data-ha-node="<i>n1</i>"]')).not.toBeNull();
    expect(q('[data-ha-node="<i>n1</i>"] [data-n1-level="unknown"]')!.textContent).toBe('unknown');
    expect(q('[data-ha-node="n2"] [data-n1-level="unknown"]')).not.toBeNull();
    expect(q('[data-ha-credentials]')!.textContent).toBe(
      "Porkbun API keys can change every domain in the account: Portcullis can't narrow them."
    );
    expect(container.textContent).toContain(
      'A home node behind NAT can be an ingress node only if the public check reaches it: forward TCP 443 (and 80) on your router to it.'
    );
    expect(container.textContent).toContain('The front door runs once HA is on');
    expect(q('[data-ha-volumes]')!.textContent).toContain('hub-state-r');
    expect(q('[data-ha-volumes]')!.textContent).toContain('degraded');
    expect(q('[data-ha-gaps]')!.textContent).toBe('Device enrolment (enroll) runs as one copy <i>g</i>');
    literalAndNoEnable(container);
    expect((await axe(off.baseElement, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Everything OK while off: "Everything is ready. ".
    await shown(mockHA({ enabled: false, checklist: [{ id: 'nodes', ok: true, text: '' }] }));
    expect(q('[data-ha-command]')!.textContent).toContain('Everything is ready. turn HA on from the server’s command line');
    cleanup();

    // HA on: each node has Maintenance on…, the one in maintenance "until …" and Maintenance off; no command.
    const on = await shown(mockHA());
    expect(q('[data-ha-enabled]')!.textContent).toContain('HA is on');
    expect(q('[data-ha-command]')).toBeNull();
    expect(qa('[data-ha-maint="on"]')).toHaveLength(3);
    expect(qa('[data-ha-maint="off"]')).toHaveLength(1);
    expect(q('[data-ha-node="n2"] [data-ha-maint="off"]')).not.toBeNull();
    expect(q('[data-ha-node="n2"] [data-ha-maint-cell]')!.textContent).toContain('until 22 Dec, 14:40');
    expect(on.container.textContent).toContain(
      'Maintenance: before a planned reboot. The node is drained and never fenced while it lasts (2 hours at most); turn it off once the node is Ready again.'
    );
    expect(q('[data-ha-frontdoor]')!.textContent).toContain('Front door: leading');
    expect(q('[data-ha-volumes]')!.textContent).toContain('core-keycloak degraded since 22 Dec, 09:12');
    literalAndNoEnable(on.container);
    expect((await axe(on.baseElement, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // A window's end that isn't a time stays literal text.
    const hostile = mockHA();
    hostile.nodes[1] = { ...hostile.nodes[1]!, maintenance: { since: 's', until: '<b>2026-12-04T12:00:00Z</b>' } };
    await shown(hostile);
    expect(q('[data-ha-node="n2"] [data-ha-maint-cell]')!.textContent).toContain('until <b>2026-12-04T12:00:00Z</b>');
    expect(q('[data-ha-maint-cell] b')).toBeNull();
    cleanup();

    // A stale snapshot, and a broken front door (its text literal), while the rest draws.
    await shown(mockHA({ frontdoor: { state: 'leading', error: '', snapshot_stale: true, snapshot_at: '<x>2026' } }));
    expect(q('[data-ha-frontdoor-stale]')!.textContent).toContain('the per-site view is from <x>2026.');
    expect(q('[data-ha-checklist]')).not.toBeNull();
    cleanup();
    await shown(
      mockHA({
        frontdoor: { state: '', error: "the front door's status isn't readable: <script>", snapshot_stale: false, snapshot_at: '' },
        dns: [],
      })
    );
    expect(q('[data-ha-frontdoor-error]')!.textContent).toBe("the front door's status isn't readable: <script>");
    expect(q('[data-ha-frontdoor]')).toBeNull();
    expect(q('[data-ha-nodes]')).not.toBeNull();
    cleanup();

    // A degraded snapshot: its checklist text and the command, still the banner.
    await shown(
      mockHA({
        enabled: false,
        nodes: [],
        sites: [],
        checklist: [
          { id: 'nodes', ok: false, text: "nodeadm's snapshot isn't readable: <x>" },
          { id: 'backup_destination', ok: true, text: '' },
        ],
      })
    );
    expect(q('[data-ha-item="nodes"]')!.textContent).toContain("nodeadm's snapshot isn't readable: <x>");
    expect(q('[data-ha-command] code')!.textContent).toBe('./portcullis ha enable');
    expect(document.body.textContent).toContain('No node listed.');
    expect(q('[data-ha-sites]')).toBeNull();
    cleanup();

    // A failed read: only the banner, the error (literal) with Try again, and the command line.
    let fail = true;
    const failed = await shown(() => (fail ? json({ error: '<b>502</b>' }, 502) : json(mockHA())));
    const err = q('[data-ha-error]')!;
    expect(err.textContent).toBe('The HA view couldn’t be read: 502 <b>502</b>.');
    expect(err.querySelector('b')).toBeNull();
    expect(failed.container.textContent).toContain('HA is turned on from the server’s command line: ./portcullis ha enable.');
    for (const hook of [
      'data-ha-enabled',
      'data-ha-checklist',
      'data-ha-quorum',
      'data-ha-nodes',
      'data-ha-command',
      'data-ha-frontdoor',
    ]) {
      expect(q(`[${hook}]`), hook).toBeNull();
    }
    // Nothing else: no card, and exactly the three parts.
    const main = failed.container.querySelector('main')!;
    expect(main.querySelectorAll('section')).toHaveLength(0);
    expect(main.firstElementChild!.children).toHaveLength(3);
    expect(main.firstElementChild!.children[0]!.hasAttribute('data-ha-banner')).toBe(true);
    literalAndNoEnable(failed.container);
    expect((await axe(failed.baseElement, AXE_RULES)).violations).toEqual([]);
    // Try again reads it again.
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(q('[data-ha-checklist]')).not.toBeNull());
    expect(q('[data-ha-error]')).toBeNull();
    expect(writes(failed.sent)).toEqual([]);
    expect(failed.sent.filter((s) => s.path === '/api/ha')).toHaveLength(2);
  }, 20000);

  it('guarantee from the code; unknown levels in red', async () => {
    await shown(mockHA({ guarantee_code: 'zero_loss', guarantee: 'ignored text' }));
    let g = qa('[data-ha-enabled] > *')[1]!;
    expect(g.textContent).toBe('Zero loss on one failure');
    expect(g.className).toMatch(/bg-success/);
    cleanup();
    // The text never decides: "Zero loss on one failure" with the degraded code is warn.
    await shown(mockHA({ guarantee_code: 'degraded', guarantee: 'Zero loss on one failure' }));
    g = qa('[data-ha-enabled] > *')[1]!;
    expect(g.textContent).toBe('One failure may lose the last seconds of writes');
    expect(g.className).toMatch(/bg-warn/);
    cleanup();
    // An unknown code: its text, warn, never green.
    await shown(mockHA({ guarantee_code: 'future' as HAView['guarantee_code'], guarantee: 'Something new' }));
    g = qa('[data-ha-enabled] > *')[1]!;
    expect(g.textContent).toBe('Something new');
    expect(g.className).toMatch(/bg-warn/);
    cleanup();
    // N−1 outside the list: red "unknown"; robustness outside the list: warn, its own word.
    const v = mockHA();
    v.nodes[0] = { ...v.nodes[0]!, n_minus_1: 'purple' as 'unknown' };
    v.volumes = [{ name: 'x', robustness: 'weird' as 'unknown', degraded_since: null }];
    await shown(v);
    const lv = q('[data-ha-node="n1"] [data-n1-level]')!;
    expect(lv.getAttribute('data-n1-level')).toBe('unknown');
    expect(lv.textContent).toBe('unknown');
    expect(lv.querySelector('[class*="bg-danger"]')).not.toBeNull();
    const vol = q('[data-ha-volumes] li')!;
    expect(vol.textContent).toContain('weird');
    expect(vol.querySelector('[class*="bg-warn"]')).not.toBeNull();
    expect(MAINT_UNTIL).toBeTruthy();
  });
});
