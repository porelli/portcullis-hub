import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { usePoll } from './use-poll';

const MS = 1000;
let visibility: DocumentVisibilityState = 'visible';

/** Set document.visibilityState and fire visibilitychange as a browser does (bubbling). */
function setVisibility(v: DocumentVisibilityState) {
  visibility = v;
  document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
}

function Poller({ fn }: { fn: () => Promise<number> }) {
  const q = usePoll(['poll-test'], fn, MS);
  return <p>data={String(q.data)}</p>;
}

function mount(fn: () => Promise<number>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Poller fn={fn} />
    </QueryClientProvider>
  );
  return client;
}

/** Advance fake time and let React Query's promises settle. */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('usePoll', () => {
  it('calls fn on mount and once per interval while visible', async () => {
    const fn = vi.fn(async () => 1);
    mount(fn);
    await advance(0);
    expect(fn).toHaveBeenCalledTimes(1);
    await advance(MS);
    expect(fn).toHaveBeenCalledTimes(2);
    await advance(MS);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('does not call fn while hidden, and calls it again within one interval after becoming visible', async () => {
    const fn = vi.fn(async () => 1);
    mount(fn);
    await advance(0);
    expect(fn).toHaveBeenCalledTimes(1);

    await act(async () => setVisibility('hidden'));
    await advance(MS * 5);
    expect(fn).toHaveBeenCalledTimes(1);

    // Within one interval of coming back (and only once: no extra focus refetch).
    await act(async () => setVisibility('visible'));
    await advance(MS - 1);
    expect(fn).toHaveBeenCalledTimes(2);

    // And it keeps polling afterwards.
    await advance(1);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('mounted while hidden: no call until visible', async () => {
    visibility = 'hidden';
    const fn = vi.fn(async () => 1);
    mount(fn);
    await advance(MS * 3);
    expect(fn).not.toHaveBeenCalled();
    await act(async () => setVisibility('visible'));
    await advance(MS - 1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('stops after SessionLostError', async () => {
    // Import SessionLostError from the API client
    const { SessionLostError } = await import('@portcullis/api');
    let callCount = 0;
    const fn = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        throw new SessionLostError();
      }
      return 1;
    });
    mount(fn);
    await advance(0);
    expect(fn).toHaveBeenCalledTimes(1);
    // After SessionLostError, polling should stop
    await advance(MS * 5);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('stops when any other call finds the session lost', async () => {
    const { api, onSessionLost } = await import('@portcullis/api');
    onSessionLost(() => {});
    const fn = vi.fn(async () => 1);
    mount(fn);
    await advance(0);
    expect(fn).toHaveBeenCalledTimes(1);
    const opaque = new Response(null, { status: 200 });
    Object.defineProperty(opaque, 'type', { value: 'opaqueredirect' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => opaque)
    );
    await act(async () => {
      await api.GET('/api/session').catch(() => {});
    });
    await advance(MS * 5);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('stops after a refused reload, also past the reload window', async () => {
    const { api, unwrap } = await import('@portcullis/api');
    const reload = vi.fn();
    vi.stubGlobal('location', { href: location.href, origin: location.origin, reload });
    sessionStorage.setItem('pc-session-lost-reload', String(Date.now()));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>sign in</html>', { headers: { 'Content-Type': 'text/html' } }))
    );
    const fn = vi.fn(async () => unwrap<number>(await api.GET('/api/session')));
    mount(fn);
    await advance(0);
    await advance(MS * 30);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it('backs off on errors', async () => {
    let callCount = 0;
    const fn = vi.fn(async () => {
      callCount++;
      if (callCount <= 3) {
        throw new Error('test error');
      }
      return 1;
    });
    mount(fn);

    // First call at t=0
    await advance(0);
    expect(fn).toHaveBeenCalledTimes(1);

    // Second call after 2000ms (2^0 * MS = 1 * 1000 = 1000, then doubled to 2000)
    await advance(2000);
    expect(fn).toHaveBeenCalledTimes(2);

    // Third call after 4000ms more (2^1 * MS = 2 * 1000 = 2000, then doubled to 4000)
    await advance(4000);
    expect(fn).toHaveBeenCalledTimes(3);

    // Fourth call (success) after 8000ms more (2^2 * MS = 4 * 1000 = 4000, then doubled to 8000)
    await advance(8000);
    expect(fn).toHaveBeenCalledTimes(4);

    // After success, back to normal interval (1000ms)
    await advance(1000);
    expect(fn).toHaveBeenCalledTimes(5);
  });

  it('caps back-off at 60000ms', async () => {
    // Create a function that always fails to test the cap
    const fn = vi.fn(async () => {
      throw new Error('test error');
    });
    mount(fn);

    // First call at t=0
    await advance(0);
    expect(fn).toHaveBeenCalledTimes(1);

    // Advance through many failures to reach the cap
    // 2^0 * 1000 = 1000, wait 2000
    // 2^1 * 1000 = 2000, wait 4000
    // 2^2 * 1000 = 4000, wait 8000
    // 2^3 * 1000 = 8000, wait 16000
    // 2^4 * 1000 = 16000, wait 32000
    // 2^5 * 1000 = 32000, wait 60000 (capped)
    // 2^6 * 1000 = 64000, wait 60000 (capped)

    const callsBefore = fn.mock.calls.length;
    await advance(2000 + 4000 + 8000 + 16000 + 32000);
    const callsAfterRampUp = fn.mock.calls.length;
    expect(callsAfterRampUp).toBe(callsBefore + 5);

    // Now the interval should be capped at 60000
    await advance(60000);
    expect(fn).toHaveBeenCalledTimes(callsAfterRampUp + 1);

    // And it stays capped
    await advance(60000);
    expect(fn).toHaveBeenCalledTimes(callsAfterRampUp + 2);
  });

  it('accepts interval as a function of data (data-dependent polling)', async () => {
    let counter = 0;
    const fn = vi.fn(async () => {
      counter++;
      return { running: counter <= 2 };
    });

    // Interval function: poll while running, stop when not
    const intervalFn = vi.fn((data: { running: boolean } | undefined) => {
      if (!data) return 1000;
      return data.running ? 1000 : false;
    });

    function DataPoller() {
      const q = usePoll(['data-poll-test'], fn, intervalFn);
      return <p>data={JSON.stringify(q.data)}</p>;
    }

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <DataPoller />
      </QueryClientProvider>
    );

    // First call: running=true
    await advance(0);
    expect(fn).toHaveBeenCalledTimes(1);

    // Second call after 1000ms: running=true
    await advance(1000);
    expect(fn).toHaveBeenCalledTimes(2);

    // Third call after 1000ms: running=false, polling should stop
    await advance(1000);
    expect(fn).toHaveBeenCalledTimes(3);

    // No more calls even after long time
    await advance(10000);
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('supports staleTime as a function of data', async () => {
    const fn = vi.fn(async () => ({ ended: true }));

    function StalePoller() {
      const q = usePoll(['stale-test'], fn, () => false, {
        staleTime: (data: { ended: boolean} | undefined) => (data?.ended ? Infinity : 0),
      });
      return <p>data={JSON.stringify(q.data)}</p>;
    }

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <StalePoller />
      </QueryClientProvider>
    );

    await advance(0);
    expect(fn).toHaveBeenCalledTimes(1);

    // Advance more time to verify staleTime (Infinity) prevents refetching
    await advance(10000);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
