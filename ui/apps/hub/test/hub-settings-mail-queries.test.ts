/**
 * Plan 7d Task 2: Settings → Mail's reads — the settings, the status (an
 * error reads as null, as the old render() did), the installed mail
 * servers — and invalidateMail. None of them polls.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  MAIL_SETTINGS_KEY,
  MAIL_STATUS_KEY,
  invalidateMail,
  useMailServers,
  useMailSettings,
  useMailStatus,
} from '../lib/hub-settings/mail/queries';
import { NAV_COUNTS_KEY } from '../lib/nav/queries';
import { mailProviderKey } from '../lib/mail/provider';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return { client, wrapper };
}

const SETTINGS = {
  mail: 'on',
  kubernetes: false,
  domains: [],
  fresh_auth: null,
};
const STATUS = {
  mail: 'on',
  reachable: true,
  status: null,
  domains: [],
  provider: null,
};
const INSTANCES = [
  { id: 'stalwart', template: 'stalwart', label: 'Mail<x>' },
  { id: 'mailcow-2', template: 'mailcow', label: '' },
  { id: 'wiki', template: 'wiki', label: 'Wiki' },
];
const TEMPLATES = [
  { id: 'stalwart', mail_provider: true },
  { id: 'mailcow', mail_provider: true },
  { id: 'wiki', mail_provider: false },
];

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('mail queries', () => {
  it('the keys', () => {
    expect(MAIL_SETTINGS_KEY).toEqual(['mail', 'settings']);
    expect(MAIL_STATUS_KEY).toEqual(['mail', 'status']);
  });

  it('reads the settings and the status', async () => {
    mockApi({
      'GET /api/mail/settings': () => json(SETTINGS),
      'GET /api/mail/status': () => json(STATUS),
    });
    const { wrapper } = setup();
    const s = renderHook(() => useMailSettings(), { wrapper });
    const st = renderHook(() => useMailStatus(), { wrapper });
    await waitFor(() => expect(s.result.current.isSuccess).toBe(true));
    await waitFor(() => expect(st.result.current.isSuccess).toBe(true));
    expect(s.result.current.data).toEqual(SETTINGS);
    expect(st.result.current.data).toEqual(STATUS);
  });

  it('a status error reads as null', async () => {
    mockApi({
      'GET /api/mail/status': () => json({ error: 'mail provider unreachable' }, 502),
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => useMailStatus(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(result.current.isError).toBe(false);
  });

  it('the installed mail servers', async () => {
    mockApi({
      'GET /api/instances': () => json(INSTANCES),
      'GET /api/templates': () => json(TEMPLATES),
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => useMailServers(), { wrapper });
    expect(result.current).toEqual([]);
    await waitFor(() => expect(result.current).toHaveLength(2));
    expect(result.current).toEqual([
      { id: 'stalwart', label: 'Mail<x>' },
      { id: 'mailcow-2', label: '' },
    ]);
  });

  it('the mail servers are [] on an error', async () => {
    const fetchMock = mockApi({
      'GET /api/instances': () => json({ error: 'boom' }, 500),
      'GET /api/templates': () => json(TEMPLATES),
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => useMailServers(), { wrapper });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(result.current).toEqual([]);
  });

  it('nothing polls', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = mockApi({
      'GET /api/mail/settings': () => json(SETTINGS),
      'GET /api/mail/status': () => json(STATUS),
      'GET /api/instances': () => json(INSTANCES),
      'GET /api/templates': () => json(TEMPLATES),
    });
    const { wrapper } = setup();
    const { result } = renderHook(
      () => ({
        s: useMailSettings(),
        st: useMailStatus(),
        servers: useMailServers(),
      }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.s.isSuccess && result.current.st.isSuccess).toBe(true));
    await waitFor(() => expect(result.current.servers).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('invalidateMail marks mail, the providers and the counts stale', async () => {
    const { client } = setup();
    for (const k of [MAIL_SETTINGS_KEY, MAIL_STATUS_KEY, mailProviderKey('stalwart'), NAV_COUNTS_KEY, ['instances']]) {
      client.setQueryData(k, {});
    }
    await invalidateMail(client);
    const stale = (k: readonly unknown[]) => client.getQueryState(k)?.isInvalidated;
    expect(stale(MAIL_SETTINGS_KEY)).toBe(true);
    expect(stale(MAIL_STATUS_KEY)).toBe(true);
    expect(stale(mailProviderKey('stalwart'))).toBe(true);
    expect(stale(NAV_COUNTS_KEY)).toBe(true);
    expect(stale(['instances'])).toBe(false);
  });
});
