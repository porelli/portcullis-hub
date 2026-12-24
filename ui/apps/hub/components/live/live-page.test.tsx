/**
 * Plan 5 Task 14: <LivePage> at /live/ (web/live.js's render and refresh;
 * TestLiveTabWired's Live half): #live-root, the 10 s poll only while the
 * tab is visible, the status line, a failed refresh keeping the last
 * answer (Review Focus 5) and the ops' actions.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import LiveRoute from '../../app/live/page';
import { AXE_RULES, linkHref, recordFor, stubWide } from '../../test/test-render';
import { renderPage } from '../../test/instance-render';
import { json, makeSession, mockApi, type Route } from '../../../../packages/ui/test/session-fixture';
import { NOW, liveView } from './test-fixtures';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/live',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

function setVisible(visible: boolean) {
  Object.defineProperty(document, 'visibilityState', { value: visible ? 'visible' : 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(NOW);
  // Testing Library's waitFor advances jest's fake timers: point it at vitest's.
  vi.stubGlobal('jest', { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  stubWide(true);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

/**
 * Advance the fake clock by ms, then let the fake API's answers arrive and
 * TanStack notify: a 0 ms timer set during a tick is due 1 ms later, so
 * the clock moves on 1 ms at a time (10 ms at most).
 */
async function tick(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
  for (let i = 0; i < 10; i++) await act(() => vi.advanceTimersByTimeAsync(1));
}
const root = () => document.querySelector<HTMLElement>('#live-root')!;
const head = () => root().querySelector('[data-live-head]')?.textContent?.replace(/\s+/g, ' ').trim();
const SUFFIX = 'what is happening now, refreshed every 10 s while this page is shown';

/** GET /api/live answers from live (one per read, the last repeated), and the other routes. */
function serve(live: Route[], routes: Record<string, Route> = {}) {
  let n = 0;
  const reads = { count: 0 };
  mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/live': (req) => {
      reads.count++;
      return live[Math.min(n++, live.length - 1)]!(req);
    },
    ...routes,
  });
  return reads;
}

describe('<LivePage>', () => {
  it('renders in #live-root and polls every 10 s only while visible', async () => {
    const reads = serve([() => json(liveView())]);
    const { container, unmount } = renderPage(<LiveRoute />);
    await tick(0);
    expect(reads.count).toBe(1);
    expect(within(root()).getByRole('heading', { level: 1, name: 'Live' })).toBeTruthy();
    expect(root().querySelector('[data-live-sec="people"] [data-live-people]')).toBeTruthy();
    expect(head()).toBe(`updated 0 s ago · ${SUFFIX}`);
    await tick(3000);
    expect(head()).toBe(`updated 3 s ago · ${SUFFIX}`);
    expect(root().querySelector('[data-live-error]')?.textContent).toBe('');

    // Every 10 s.
    await tick(7000);
    expect(reads.count).toBe(2);
    await tick(10_000);
    expect(reads.count).toBe(3);

    // Hidden: no request, and the status line says so.
    setVisible(false);
    await tick(30_000);
    expect(reads.count).toBe(3);
    expect(head()).toBe(`paused while this tab is hidden · ${SUFFIX}`);

    // Shown again: one read at once, then every 10 s.
    setVisible(true);
    await tick(0);
    expect(reads.count).toBe(4);
    expect(head()).toBe(`updated 0 s ago · ${SUFFIX}`);
    await tick(10_000);
    expect(reads.count).toBe(5);

    // axe runs on real timers (the poll is due in 10 s: none comes meanwhile).
    vi.useRealTimers();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });

    // Leaving the page stops the poll.
    unmount();
    await tick(30_000);
    expect(reads.count).toBe(5);
  });

  it('failed refresh keeps the last answer with its time; hidden says paused', async () => {
    const bad: Route = () => new Response('<html>bad gateway</html>', { status: 502, statusText: 'Bad Gateway', headers: { 'Content-Type': 'text/html' } });
    const reads = serve([() => json(liveView()), bad]);
    const { container } = renderPage(<LiveRoute />);
    await tick(0);
    expect(root().querySelector('[data-live-error]')?.textContent).toBe('');
    await tick(10_000);
    expect(reads.count).toBe(2);
    const err = root().querySelector('[data-live-error]')!;
    expect(err.textContent).toBe(
      'The page couldn’t be refreshed: 502 Bad Gateway (showing the last answer, from 14:30:00). Trying again in 20 s.'
    );
    expect(err.querySelector('code')).toHaveTextContent('502 Bad Gateway');
    // The sections stay.
    expect(root().querySelector('[data-live-person="carol"]')).toBeTruthy();
    expect(root().querySelector('[data-live-op-row="grafana"]')).toBeTruthy();

    // The usePoll back-off: the next try comes 20 s later, then 40 s.
    await tick(19_000);
    expect(reads.count).toBe(2);
    await tick(1000);
    expect(reads.count).toBe(3);
    expect(err.textContent).toContain('Trying again in 40 s.');

    // Hidden: paused, and no promise of a try.
    setVisible(false);
    await tick(0);
    expect(head()).toBe(`paused while this tab is hidden · ${SUFFIX}`);
    expect(root().querySelector('[data-live-error]')!.textContent).toBe(
      'The page couldn’t be refreshed: 502 Bad Gateway (showing the last answer, from 14:30:00). Trying again when this tab is shown.'
    );
    await tick(60_000);
    expect(reads.count).toBe(3);

    // axe on real timers (hidden: no poll comes).
    vi.useRealTimers();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a first read that fails says so, then the answer replaces it', async () => {
    const reads = serve([() => json({ error: 'live: keycloak is down' }, 500), () => json(liveView())]);
    renderPage(<LiveRoute />);
    await tick(0);
    expect(root().querySelector('[data-live-error]')!.textContent).toBe(
      'The page couldn’t be read: live: keycloak is down. Trying again in 20 s.'
    );
    expect(root().querySelector('[data-live-sec]')).toBeNull();
    await tick(20_000);
    expect(reads.count).toBe(2);
    expect(root().querySelector('[data-live-error]')!.textContent).toBe('');
    expect(root().querySelector('[data-live-sec="people"]')).toBeTruthy();
  });

  it('Show progress opens the sheet for an instance op; Open links for the rest', async () => {
    const opReads: string[] = [];
    serve([() => json(liveView())], {
      'GET /api/instances/grafana/op': (req) => {
        opReads.push(new URL(req.url).search);
        return json(recordFor('grafana', 'o1'));
      },
    });
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    renderPage(<LiveRoute />);
    await tick(0);
    const ops = root().querySelector<HTMLElement>('[data-live-sec="ops"]')!;
    await user.click(within(ops).getByRole('button', { name: 'Show progress' }));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeTruthy());
    expect(opReads[0]).toContain('op_id=o1');
    // The rest: Open links from the server's route, or the app's page.
    expect(linkHref(ops.querySelector('[data-live-op-row="_updates"] a')!)).toBe('/updates/');
    expect(linkHref(ops.querySelector('[data-live-failed] [data-live-op-row="chat"] a')!)).toBe('/apps/instance/?id=chat');
    expect(ops.querySelectorAll('button[data-live-op]')).toHaveLength(1);
  });
});
