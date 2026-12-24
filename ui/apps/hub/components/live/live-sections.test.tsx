/**
 * Plan 5 Task 14: <LiveSections> (web/live.js's sections; TestLiveSectionsRender
 * and TestLiveSectionsErrors ported case for case), the kept <details> and
 * focus across a poll, and both layouts.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { QueryClientProvider } from '@tanstack/react-query';
import type { LiveView } from '@portcullis/api';
import { SessionProvider } from '@portcullis/ui';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { PageProviders } from '../../test/instance-render';
import { json, makeSession, mockApi, newQueryClient } from '../../../../packages/ui/test/session-fixture';
import { LiveSections } from './live-sections';
import { NOW, emptyView, failingView, liveView } from './test-fixtures';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/live',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  mockApi({ 'GET /api/session': () => json(makeSession()) });
  stubWide(true);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function show(v: LiveView) {
  const client = newQueryClient();
  // The providers as a wrapper: a rerender (the next poll) keeps them.
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>
      <SessionProvider>
        <PageProviders>{children}</PageProviders>
      </SessionProvider>
    </QueryClientProvider>
  );
  const r = render(<LiveSections v={v} now={NOW} />, { wrapper });
  await waitFor(() => expect(document.querySelector('[data-live-sec="people"]')).toBeTruthy());
  const sec = (k: string) => document.querySelector<HTMLElement>(`[data-live-sec="${k}"]`)!;
  return { ...r, sec };
}

const text = (el: Element | null) => (el?.textContent || '').replace(/\s+/g, ' ');

describe('<LiveSections>', () => {
  it('sections render with their hooks', async () => {
    const { container, sec } = await show(liveView());
    // In the drawn order, each a data-live-sec box.
    expect([...container.querySelectorAll<HTMLElement>('[data-live-sec]')].map((s) => s.dataset.liveSec)).toEqual([
      'strip',
      'imp',
      'people',
      'ops',
      'apps',
      'signins',
    ]);
    // Hostile names stay text: no element is made from them.
    expect(container.querySelector('img, script, i')).toBeNull();
    const all = text(container);
    for (const lit of ['<img src=x onerror=alert(1)>', '“<b>help</b>”', 'Start <i>', 'disk <full>', 'Grafana <script>x</script>']) {
      expect(all).toContain(lit);
    }

    // strip: six tiles at most; here five (no AI source).
    const strip = sec('strip').querySelector('[data-live-strip]')!;
    expect(text(strip)).toContain('People signed in');
    expect(text(strip)).toContain('Failed sign-ins (1 h)');
    expect(text(strip)).toContain('VPN devices online');
    expect(text(strip)).not.toContain('AI clients');

    // imp: "<admin> as <person> since, until — “reason”", Stop in Settings → Sign-in.
    const imp = sec('imp').querySelector<HTMLElement>('[data-live-imp]')!;
    expect(imp.getAttribute('role')).toBe('status');
    expect(text(imp)).toContain('Signed in as someone else');
    const row = imp.querySelector('[data-live-imp-row="abababababababababababababababab"]')!;
    expect(text(row)).toBe('root as carol since 14:20, until 14:50 — “<b>help</b>”');
    expect(row.querySelector('code')).toHaveTextContent('carol');
    expect(linkHref(within(imp).getByRole('link', { name: 'Stop it in Settings → Sign-in' }))).toBe('/settings/?section=signin');

    // people
    const people = sec('people');
    expect(people.querySelector('[data-live-people]')).toBeTruthy();
    expect(people.querySelector('[data-live-marks-partial]')).toBeTruthy();
    expect(people.querySelector('[data-live-truncated]')).toBeNull();
    const rows = [...people.querySelectorAll<HTMLElement>('[data-live-person]')];
    expect(rows.map((r) => r.dataset.livePerson)).toEqual(['carol', '<img src=x onerror=alert(1)>', 'dave']);
    expect(rows[0]!.dataset.liveBy).toBe('root');
    expect(rows[1]!.hasAttribute('data-live-by')).toBe(false);
    expect(text(rows[0]!)).toContain('root as carol');
    expect(text(rows[0]!)).toContain('active now');
    expect(text(rows[2]!)).toContain('being impersonated by root');
    // A hostile name is encoded in its link.
    expect(linkHref(within(rows[1]!).getByRole('link', { name: '<img src=x onerror=alert(1)>' }))).toBe(
      '/access/?section=signins&user=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E'
    );
    expect(text(rows[2]!)).toContain('idle 30 min');
    expect(linkHref(within(rows[2]!).getByRole('link', { name: 'dave' }))).toBe('/access/?section=signins&user=dave');

    // apps
    const apps = sec('apps');
    expect(text(apps)).toContain('A replica couldn’t be read');
    expect(apps.querySelector('[data-live-incomplete]')).toBeTruthy();
    expect(text(apps.querySelector('[data-live-partial]'))).toContain('longer than one read');
    const g = apps.querySelector('[data-live-apps] [data-live-app="grafana"]')!;
    expect(text(g)).toContain('root as carol');
    expect(text(g)).toContain('2.0 KiB/s in');
    expect(text(g)).toContain('not measured out');
    expect(text(g)).toContain('2 + 1 offline');
    expect(linkHref(within(g as HTMLElement).getByRole('link', { name: 'Grafana <script>x</script>' }))).toBe('/apps/instance/?id=grafana');
    const quiet = apps.querySelector<HTMLDetailsElement>('details[data-live-details="quiet"]')!;
    expect(quiet.open).toBe(false);
    expect(quiet.querySelector('summary')).toHaveTextContent('Show quiet apps (1)');
    expect(quiet.querySelector('[data-live-quiet] [data-live-app="vikunja"]')).toBeTruthy();

    // ops
    const ops = sec('ops');
    const run = ops.querySelector('[data-live-ops] [data-live-op-row="grafana"]')!;
    expect(text(run)).toContain('Enabling Grafana');
    expect(text(run)).toContain('step 2 of 3: Start <i>');
    expect(text(run)).toContain('for 1 min');
    expect(run.querySelector('button[data-live-op="grafana"]')).toHaveTextContent('Show progress');
    const batch = ops.querySelector('[data-live-op-row="_updates"]')!;
    expect(text(batch)).toContain('Updating apps');
    expect(text(batch)).toContain('the maintenance window');
    expect(linkHref(within(batch as HTMLElement).getByRole('link', { name: 'Open' }))).toBe('/updates/');
    const failed = ops.querySelector<HTMLDetailsElement>('details[data-live-details="failed"]')!;
    expect(failed.querySelector('summary')).toHaveTextContent('Failed in the last hour (1)');
    expect(text(failed.querySelector('[data-live-failed] [data-live-op-row="chat"]'))).toContain('disk <full>');
    // Show progress only on a running instance op.
    expect(ops.querySelector('[data-live-op="chat"], [data-live-op="_updates"]')).toBeNull();

    // signins
    const si = sec('signins');
    expect(si.querySelector('[data-live-unknown]')).toHaveTextContent('2 failed sign-ins for unknown accounts.');
    const ips = si.querySelector<HTMLDetailsElement>('details[data-live-details="ips"]')!;
    expect(ips.querySelector('summary')).toHaveTextContent('Failed sign-ins by address (1)');
    expect(text(ips.querySelector('[data-live-ips]'))).toBe('2 failures from 203.0.113.7');
    const evs = [...si.querySelectorAll<HTMLElement>('[data-live-signins] [data-live-signin]')];
    expect(evs.map((e) => e.dataset.liveSignin)).toEqual(['sign_in', 'failed', 'impersonation', 'sign_in', 'sign_in']);
    expect(text(evs[0]!)).toContain('Signed in · security key');
    expect(text(evs[1]!)).toContain('Sign-in failed · password: wrong password');
    expect(evs[1]!.querySelector('[data-live-fail]')).toBeTruthy();
    expect(evs[0]!.querySelector('[data-live-fail]')).toBeNull();
    expect(text(evs[2]!)).toContain('root as carol');
    // Unresolved is never shown as removed, nor removed as unavailable.
    expect(si.querySelectorAll('[data-live-removed]')).toHaveLength(1);
    expect(si.querySelectorAll('[data-live-unresolved]')).toHaveLength(1);
    expect(text(evs[3]!)).toContain('an account Keycloak no longer has');
    expect(text(evs[4]!)).toContain('name unavailable');

    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // A truncated people list: "Showing <sessions> of <total>", or "of more" with no total.
    cleanup();
    const trunc = liveView();
    trunc.people = { ...trunc.people, truncated: true, sessions: 12, total: 14 };
    const t1 = await show(trunc);
    expect(t1.sec('people').querySelector('[data-live-truncated]')).toHaveTextContent('Showing 12 of 14 sessions.');
    cleanup();
    trunc.people = { ...trunc.people, total: -1 };
    const t2 = await show(trunc);
    expect(t2.sec('people').querySelector('[data-live-truncated]')).toHaveTextContent('Showing 12 of more sessions.');
  });

  it('below md the tables become rows, with the same hooks', async () => {
    stubWide(false);
    const { container, sec } = await show(liveView());
    expect(container.querySelector('table')).toBeNull();
    expect(sec('people').querySelectorAll('[data-live-people] [data-live-person]')).toHaveLength(3);
    expect(sec('apps').querySelector('[data-live-apps] [data-live-app="grafana"]')).toBeTruthy();
    expect(text(sec('apps').querySelector('[data-live-app="grafana"]'))).toContain('Opened: root as carol');
    expect(sec('signins').querySelectorAll('[data-live-signins] [data-live-signin]')).toHaveLength(5);
    expect(text(sec('people').querySelector('[data-live-person="carol"]'))).toContain('1 session · signed in 14:20');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it("a source that can't be read says so, never nobody", async () => {
    const { container, sec, unmount } = await show(failingView());
    const people = sec('people');
    expect(people.querySelector('[data-live-cant]')).toHaveTextContent('Can’t be read right now: keycloak auth failed: HTTP 503');
    expect(text(people)).not.toContain('Nobody');
    const apps = sec('apps');
    expect(text(apps)).toContain('Can’t be read right now: who opened which app: opened log: stat /gg: no such file');
    expect(text(apps)).toContain('Can’t be read right now: the network figures: the usage sampler has no sample yet');
    expect(text(apps)).not.toContain('No app shows any activity.');
    expect(apps.querySelector('[data-live-empty]')).toHaveTextContent('No app shows any activity that could be read.');
    const si = sec('signins');
    expect(text(si)).toContain('Can’t be read right now: the failed sign-ins: HTTP 500');
    expect(text(si)).toContain('Can’t be read right now: read the realm login events: HTTP 500');
    expect(text(si)).not.toContain('No sign-ins');
    expect(sec('ops').querySelector('[data-live-empty]')).toHaveTextContent('Nothing is running.');
    expect(sec('imp').childElementCount).toBe(0);
    const strip = text(sec('strip'));
    expect(strip).toContain('can’t be read');
    expect(strip).toContain('AI clients active');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    unmount();

    // Real empties say what they mean.
    const e = await show(emptyView());
    for (const [k, w] of [
      ['people', 'Nobody is signed in.'],
      ['ops', 'Nothing is running.'],
      ['signins', 'No sign-ins in the last hour.'],
      ['apps', 'No app is enabled.'],
    ] as const) {
      expect(e.sec(k).querySelector('[data-live-empty]')).toHaveTextContent(w);
    }
  });

  it('details stay open and focus stays across a poll', async () => {
    const user = userEvent.setup();
    const { rerender, sec } = await show(liveView());
    const details = (k: string) => document.querySelector<HTMLDetailsElement>(`details[data-live-details="${k}"]`)!;
    for (const k of ['quiet', 'failed', 'ips']) expect(details(k).open).toBe(false);
    await user.click(details('quiet').querySelector('summary')!);
    await user.click(details('failed').querySelector('summary')!);
    expect(details('quiet').open).toBe(true);
    expect(details('failed').open).toBe(true);
    const button = sec('ops').querySelector<HTMLButtonElement>('button[data-live-op="grafana"]')!;
    button.focus();

    // The next poll: a new answer, with other figures and one more op.
    const next = liveView();
    next.apps.rows[0]!.net_rx_bps = 4096;
    next.ops[0]!.index = 3;
    next.ops.unshift({ ...next.ops[1]!, key: '_usage', op: 'usage_measure', op_id: 'o9', target_label: 'storage', target_kind: 'usage' });
    rerender(<LiveSections v={next} now={NOW + 10_000} />);
    expect(text(sec('apps'))).toContain('4.0 KiB/s in');
    expect(text(sec('ops'))).toContain('step 3 of 3');
    expect(details('quiet').open).toBe(true);
    expect(details('failed').open).toBe(true);
    expect(details('ips').open).toBe(false);
    // The same element, still focused.
    expect(sec('ops').querySelector('button[data-live-op="grafana"]')).toBe(button);
    expect(document.activeElement).toBe(button);

    // A focused summary keeps its focus too.
    const summary = details('ips').querySelector('summary')!;
    summary.focus();
    rerender(<LiveSections v={liveView()} now={NOW + 20_000} />);
    expect(document.activeElement).toBe(summary);
    expect(details('quiet').open).toBe(true);

    // A new sign-in on top: the rows below are kept, and a focused person link keeps its focus.
    const alice = within(sec('signins').querySelector<HTMLElement>('[data-live-signins]')!).getByRole('link', { name: 'alice' });
    alice.focus();
    const newer = liveView();
    newer.signins.events.unshift({ at: '2026-12-18T14:29:55Z', user: 'erin', kind: 'sign_in', methods: ['password'], error: '', by: '' });
    // An exact duplicate gets its own row too.
    newer.signins.events.push({ ...newer.signins.events.at(-1)! });
    rerender(<LiveSections v={newer} now={NOW + 30_000} />);
    expect(sec('signins').querySelectorAll('[data-live-signin]')).toHaveLength(7);
    expect(document.activeElement).toBe(alice);
    expect(alice.isConnected).toBe(true);
    // Still alice's link (an index key would have reused it for erin's row).
    expect(alice).toHaveTextContent(/^alice$/);
    expect(sec('signins').querySelectorAll('[data-live-signin]')[1]!.contains(alice)).toBe(true);
  });
});
