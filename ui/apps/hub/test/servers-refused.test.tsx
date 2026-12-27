/**
 * A refused reload on Settings → Servers: the enrolment op reads no more (a
 * tab return included) and the lost revoke's note says why. A file of its
 * own: the client's refusal is final for the page (the module's state).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { mockApi, newQueryClient } from '../../../packages/ui/test/session-fixture';
import { RevokeWatch } from '../components/hub-settings/servers/revoke-watch';
import { useEnrolmentOp } from '../lib/hub-settings/servers/queries';

let visibility: DocumentVisibilityState = 'visible';

const setVisibility = async (v: DocumentVisibilityState) => {
  visibility = v;
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(10_000);
  });
};

const signedOut = () => new Response('<html>sign in</html>', { headers: { 'Content-Type': 'text/html' } });

beforeEach(() => {
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.useFakeTimers();
  // A reload just happened: the client refuses the next one.
  sessionStorage.setItem('pc-session-lost-reload', String(Date.now()));
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('after a refused reload', () => {
  it('useEnrolmentOp: no read when the tab comes back', async () => {
    const fetchMock = mockApi({ 'GET /api/servers/n4/op': signedOut });
    const client = newQueryClient();
    renderHook(() => useEnrolmentOp('/api/servers/n4/op?op_id=abc', true), {
      wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await setVisibility('hidden');
    await setVisibility('visible');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('<RevokeWatch> says why instead of waiting', async () => {
    mockApi({ 'GET /api/servers': signedOut });
    render(<RevokeWatch id="n3" name="Attic Pi" listed />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.getByRole('status')).toHaveTextContent(/reloading didn.t help/);
    expect(screen.getByRole('status')).not.toHaveTextContent('checking its outcome');
  });
});
