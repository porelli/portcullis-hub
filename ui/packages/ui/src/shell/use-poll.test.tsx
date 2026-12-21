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
});
