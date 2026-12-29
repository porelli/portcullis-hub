import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import { useQuery } from '@tanstack/react-query';
import { api, onSessionLost, SessionLostError } from '@portcullis/api';
import { BaseProviders, createQueryClient } from './base-providers';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function opaque(): Response {
  const r = new Response(null, { status: 200 });
  Object.defineProperty(r, 'type', { value: 'opaqueredirect' });
  return r;
}

describe('the shared QueryClient and a lost session', () => {
  it('never retries a SessionLostError', async () => {
    const client = createQueryClient();
    const fn = vi.fn(async () => {
      throw new SessionLostError();
    });
    await expect(client.fetchQuery({ queryKey: ['x'], queryFn: fn })).rejects.toBeInstanceOf(SessionLostError);
    expect(fn).toHaveBeenCalledOnce();
  });

  it('still retries other failures once', async () => {
    const client = createQueryClient();
    client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retryDelay: 0 } });
    const fn = vi.fn(async () => {
      throw new Error('boom');
    });
    await expect(client.fetchQuery({ queryKey: ['y'], queryFn: fn })).rejects.toThrow('boom');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('cancels every query when any call finds the session lost', async () => {
    onSessionLost(() => {});
    let signal: AbortSignal | undefined;
    function Pending() {
      useQuery({
        queryKey: ['pending'],
        queryFn: ({ signal: s }) => {
          signal = s;
          return new Promise<never>(() => {});
        },
      });
      return null;
    }
    render(
      <BaseProviders>
        <Pending />
      </BaseProviders>
    );
    await waitFor(() => expect(signal).toBeDefined());
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => opaque())
    );
    await act(async () => {
      await api.GET('/api/session').catch(() => {});
    });
    expect(signal?.aborted).toBe(true);
  });
});
