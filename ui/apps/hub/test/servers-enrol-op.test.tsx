/** The join dialog's enrolment op stops polling once the session is lost. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { onSessionLost } from '@portcullis/api';
import { mockApi, newQueryClient } from '../../../packages/ui/test/session-fixture';
import { useEnrolmentOp } from '../lib/hub-settings/servers/queries';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useEnrolmentOp', () => {
  it('a lost session: no second read', async () => {
    vi.useFakeTimers();
    onSessionLost(() => {});
    const fetchMock = mockApi({
      'GET /api/servers/n4/op': () =>
        new Response('<html>sign in</html>', { headers: { 'Content-Type': 'text/html' } }),
    });
    const client = newQueryClient();
    renderHook(() => useEnrolmentOp('/api/servers/n4/op?op_id=abc', true), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
