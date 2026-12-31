/**
 * Plan 7f Task 8: <HAFrontdoor> (was web/ha.js frontdoorHtml plus the
 * credentials note and the NAT sentence; the mockup's "Front door (DNS
 * failover)" card): the state badge or its error, a stale snapshot's note,
 * the HA-off line, each name's addresses and worst case, each site's
 * published addresses and blind probers. Every value is text.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { HAView } from '@portcullis/api';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { HAFrontdoor, NAT_NOTE } from './ha-frontdoor';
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
const tones = (el: Element | null | undefined) =>
  [...(el?.querySelectorAll('[class*="bg-"]') ?? [])].map((b) => b.className.match(/bg-(success|warn|danger|info)/)?.[1]);

async function draw(v: HAView) {
  serveServers({}, { runtime: 'kubernetes' });
  const r = renderServers(
    <main>
      <HAFrontdoor v={v} />
    </main>
  );
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Front door (DNS failover)' })).toBeTruthy());
  return r;
}

/** TestWebHAPage's `on`: hostile per-site values. */
function onView(): HAView {
  return mockHA({
    frontdoor: { state: 'standing by', error: '', snapshot_stale: false, snapshot_at: '' },
    credentials_note: "Porkbun API keys can change every domain in the account: Portcullis can't narrow them",
    dns: [
      {
        name: 'example.org',
        addresses: ['198.51.100.7'],
        worst_case_text: 'worst case ~10 min for clients that hit the dead address first, on Porkbun',
        per_site: [
          {
            site: 'main',
            healthy: true,
            worst_case_text: 'if site main fails: worst case ~10 min on Porkbun',
            ingress: ['n1'],
            addresses: ['198.51.100.7'],
            blind_probers: 0,
          },
          {
            site: '<b>edge</b>',
            healthy: false,
            worst_case_text: 'if site <i>edge</i> fails',
            ingress: ['<u>e1</u>', 'e2'],
            addresses: ['<script>'],
            blind_probers: 2,
          },
        ],
      },
    ],
  });
}

describe('HAFrontdoor', () => {
  it('front door, per-site DNS, blind probers', async () => {
    // The mockup's: leading, one name, two sites, one blind prober.
    const m = await draw(mockHA());
    expect(m.container.textContent).toContain('Moves the main domain’s addresses away from a failed ingress node.');
    expect(q('[data-ha-frontdoor]')!.textContent).toBe('Front door: leading');
    expect(tones(q('[data-ha-frontdoor]'))).toEqual(['success']);
    const name = q('[data-ha-name="example.org"]')!;
    expect(name.textContent).toContain(
      'example.org → 203.0.113.7, 198.51.100.4: if an ingress node fails, about 2 min of errors for some visitors (TTL 60 s).'
    );
    expect([...name.querySelectorAll('code')].slice(0, 3).map((c) => c.textContent)).toEqual([
      'example.org',
      '203.0.113.7',
      '198.51.100.4',
    ]);
    const sites = qa('[data-ha-dns-site]');
    expect(sites.map((s) => s.getAttribute('data-ha-dns-site'))).toEqual(['main', 'fsn']);
    expect(sites[0]!.textContent).toBe('main healthy publishes 203.0.113.7 (2 ingress nodes)');
    expect(sites[1]!.textContent).toBe('fsn healthy publishes 198.51.100.4 (1 ingress node, 1 blind prober)');
    expect(tones(sites[1])).toEqual(['success', 'warn']);
    expect(q('[data-ha-credentials]')!.textContent).toBe(
      'Vault 2/3: n2 holds a stale unseal share; run ./portcullis ha repair-vault on n1.'
    );
    expect(screen.getByText(NAT_NOTE)).toBeTruthy();
    expect(q('[data-ha-frontdoor-stale]')).toBeNull();
    expect((await axe(m.baseElement, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // TestWebHAPage's on: standing by (warn), worst cases, hostile per-site values as text.
    await draw(onView());
    expect(q('[data-ha-frontdoor]')!.textContent).toBe('Front door: standing by');
    expect(tones(q('[data-ha-frontdoor]'))).toEqual(['warn']);
    expect(q('[data-ha-name="example.org"]')!.textContent).toContain(
      'worst case ~10 min for clients that hit the dead address first, on Porkbun'
    );
    const main = q('[data-ha-dns-site="main"]')!;
    expect(main.textContent).toBe(
      'main healthy publishes 198.51.100.7 (1 ingress node) — if site main fails: worst case ~10 min on Porkbun'
    );
    const edge = q('[data-ha-dns-site="<b>edge</b>"]')!;
    expect(edge.textContent).toBe(
      '<b>edge</b> unhealthy publishes <script> (2 ingress nodes, 2 blind probers) — if site <i>edge</i> fails'
    );
    expect(tones(edge)).toEqual(['danger', 'warn']);
    expect(document.querySelector('[data-ha-dns] b, [data-ha-dns] i, [data-ha-dns] u, script')).toBeNull();
    cleanup();

    // No address for a name; a site publishing nothing.
    const none = mockHA();
    none.dns = [{ ...none.dns[0]!, addresses: [], per_site: [{ ...none.dns[0]!.per_site[0]!, addresses: [] }] }];
    await draw(none);
    expect(q('[data-ha-name]')!.textContent).toContain('example.org → no address');
    expect(q('[data-ha-dns-site]')!.textContent).toContain('main healthy publishes nothing (2 ingress nodes)');
    cleanup();

    // A stale snapshot: its note with the time, in Rome; unknown without one.
    await draw(mockHA({ frontdoor: { state: 'leading', error: '', snapshot_stale: true, snapshot_at: '2026-12-22T10:58:00Z' } }));
    expect(q('[data-ha-frontdoor-stale]')!.textContent).toBe(
      'The front door couldn’t read the cluster at its last round: the per-site view is from 22 Dec, 11:58.'
    );
    cleanup();
    await draw(mockHA({ frontdoor: { state: 'leading', error: '', snapshot_stale: true, snapshot_at: '' } }));
    expect(q('[data-ha-frontdoor-stale]')!.textContent).toBe(
      'The front door couldn’t read the cluster at its last round: the per-site view is unknown.'
    );
    cleanup();

    // Its status unreadable: the error (warn, literal), no state, no stale note; the names still draw.
    const broken = await draw(
      mockHA({
        frontdoor: { state: '', error: "the front door's status isn't readable: <script>", snapshot_stale: true, snapshot_at: 'x' },
      })
    );
    expect(q('[data-ha-frontdoor-error]')!.textContent).toBe("the front door's status isn't readable: <script>");
    expect(q('[data-ha-frontdoor]')).toBeNull();
    expect(q('[data-ha-frontdoor-stale]')).toBeNull();
    expect(q('[data-ha-dns]')).not.toBeNull();
    expect((await axe(broken.baseElement, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // HA off: the old line, no names; the credentials note and NAT stay.
    await draw(mockHA({ enabled: false, frontdoor: { state: '', error: '', snapshot_stale: false, snapshot_at: '' } }));
    expect(document.body.textContent).toContain(
      'The front door runs once HA is on: it moves the main domain’s addresses away from a failed ingress node.'
    );
    expect(q('[data-ha-dns]')).toBeNull();
    expect(q('[data-ha-frontdoor]')).toBeNull();
    expect(q('[data-ha-credentials]')).not.toBeNull();
    expect(screen.getByText(NAT_NOTE)).toBeTruthy();
    cleanup();

    // No credentials note: none drawn.
    await draw(mockHA({ credentials_note: '' }));
    expect(q('[data-ha-credentials]')).toBeNull();
  });
});
