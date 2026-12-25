import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AuditItem, AuditPage } from '@portcullis/api';
import { useAudit } from '../lib/audit/queries';
import type { AuditFilter } from '../lib/audit/model';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return { client, wrapper };
}

const urlOf = (r: unknown) => {
  const u = new URL((r as Request).url);
  return u.pathname + u.search;
};

const item = (target: string): AuditItem => ({
  source: 'audit',
  time: '2026-12-22T11:40:00Z',
  entry: { time: '2026-12-22T11:40:00Z', actor: 'admin', action: 'instance.enable', target, result: 'ok' },
});

/** First page answers next c/1+2; the older one has nothing older. */
const paged = (r: Request) =>
  new URL(r.url).searchParams.has('before')
    ? json({ items: [item('old')], incomplete: true } satisfies AuditPage)
    : json({ items: [item('new')], next: 'c/1+2', incomplete: false } satisfies AuditPage);

describe('audit queries', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('filter and cursor build the URL; Older appends', async () => {
    const fetchMock = mockApi({ 'GET /api/audit': paged });
    const { client, wrapper } = setup();
    const { result } = renderHook(() => useAudit('ai'), { wrapper });
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(result.current.items.map((i) => i.entry?.target)).toEqual(['new']);
    expect(result.current.pages.length).toBe(1);
    expect(result.current.incomplete).toBe(false);
    expect(result.current.query.hasNextPage).toBe(true);
    await act(async () => {
      await result.current.query.fetchNextPage();
    });
    await waitFor(() => expect(result.current.pages.length).toBe(2));
    expect(result.current.items.map((i) => i.entry?.target)).toEqual(['new', 'old']);
    expect(result.current.incomplete).toBe(true);
    expect(result.current.query.hasNextPage).toBe(false);
    expect(fetchMock.mock.calls.map((c) => urlOf(c[0]))).toEqual([
      '/api/audit?filter=ai',
      '/api/audit?filter=ai&before=c%2F1%2B2',
    ]);
    expect(client.getQueryCache().find({ queryKey: ['audit', 'ai'] })).toBeTruthy();
  });

  it('each filter is its own key and URL', async () => {
    const fetchMock = mockApi({ 'GET /api/audit': paged });
    const { client, wrapper } = setup();
    const { result, rerender } = renderHook(({ f }: { f: AuditFilter }) => useAudit(f), {
      wrapper,
      initialProps: { f: 'all' },
    });
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    rerender({ f: 'access' });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls.map((c) => urlOf(c[0]))).toEqual(['/api/audit?filter=all', '/api/audit?filter=access']);
    expect(client.getQueryCache().find({ queryKey: ['audit', 'access'] })).toBeTruthy();
  });

  it('refresh() resets to the first page', async () => {
    const fetchMock = mockApi({ 'GET /api/audit': paged });
    const { wrapper } = setup();
    const { result } = renderHook(() => useAudit('all'), { wrapper });
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    await act(async () => {
      await result.current.query.fetchNextPage();
    });
    await waitFor(() => expect(result.current.pages.length).toBe(2));
    await act(async () => {
      await result.current.refresh();
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(result.current.pages.length).toBe(1));
    expect(urlOf(fetchMock.mock.calls[2]?.[0])).toBe('/api/audit?filter=all');
    expect(result.current.items.map((i) => i.entry?.target)).toEqual(['new']);
    expect(result.current.query.hasNextPage).toBe(true);
  });

  it('the fallback comes from the server', async () => {
    const fetchMock = mockApi({
      'GET /api/audit': () =>
        json({
          items: [item('via-ai')],
          incomplete: false,
          access: { state: 'unavailable', why: 'no gate data directory' },
        } satisfies AuditPage),
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => useAudit('access'), { wrapper });
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current.access).toEqual({ state: 'unavailable', why: 'no gate data directory' });
    expect(result.current.items.map((i) => i.entry?.target)).toEqual(['via-ai']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(urlOf(fetchMock.mock.calls[0]?.[0])).toBe('/api/audit?filter=access');
  });

  it('access: the columns from any readable page, the note from the last', async () => {
    // Page 1 unreadable, page 2 readable again, page 3 unreadable.
    const answers: AuditPage[] = [
      { items: [item('p1')], next: 'c/2', incomplete: false, access: { state: 'unavailable', why: 'w1' } },
      { items: [item('p2')], next: 'c/3', incomplete: false, access: { state: 'ok' } },
      { items: [item('p3')], incomplete: false, access: { state: 'unavailable', why: 'w3' } },
    ];
    let n = 0;
    mockApi({ 'GET /api/audit': () => json(answers[n++]) });
    const { wrapper } = setup();
    const { result } = renderHook(() => useAudit('access'), { wrapper });
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(result.current.access).toEqual({ state: 'unavailable', why: 'w1' });
    expect(result.current.accessState).toBe('unavailable');
    await act(async () => {
      await result.current.query.fetchNextPage();
    });
    await waitFor(() => expect(result.current.pages.length).toBe(2));
    // Readable again: the access columns, and no "can't be read" note.
    expect(result.current.access).toEqual({ state: 'ok' });
    expect(result.current.accessState).toBe('ok');
    await act(async () => {
      await result.current.query.fetchNextPage();
    });
    await waitFor(() => expect(result.current.pages.length).toBe(3));
    // Unreadable again: the note says so; page 2's rows keep the access columns.
    expect(result.current.access).toEqual({ state: 'unavailable', why: 'w3' });
    expect(result.current.accessState).toBe('ok');
  });

  it('"read <ago>" does not tick while the tab is hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const setVisibility = (v: 'visible' | 'hidden') => {
      Object.defineProperty(document, 'visibilityState', { value: v, configurable: true, writable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      mockApi({ 'GET /api/audit': paged });
      const { wrapper } = setup();
      let renders = 0;
      const { result } = renderHook(
        () => {
          renders++;
          return useAudit('all');
        },
        { wrapper }
      );
      await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
      expect(result.current.readAgo).toBe('just now');
      act(() => setVisibility('hidden'));
      const hiddenAt = renders;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3 * 60_000);
      });
      // No tick while hidden: nothing re-rendered, the words unchanged.
      expect(renders).toBe(hiddenAt);
      expect(result.current.readAgo).toBe('just now');
      // Visible again: worked out at once, then every 5 s.
      act(() => setVisibility('visible'));
      await waitFor(() => expect(result.current.readAgo).toBe('3 minutes ago'));
    } finally {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true, writable: true });
    }
  });

  it('readAgo comes from the read time; nothing polls', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = mockApi({ 'GET /api/audit': paged });
    const { wrapper } = setup();
    const { result } = renderHook(() => useAudit('all'), { wrapper });
    expect(result.current.readAgo).toBe('');
    await waitFor(() => expect(result.current.query.isSuccess).toBe(true));
    expect(result.current.readAgo).toBe('just now');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3 * 60_000);
    });
    expect(result.current.readAgo).toBe('3 minutes ago');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
