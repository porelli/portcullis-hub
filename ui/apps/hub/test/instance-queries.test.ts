import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import type { DomainView } from '@portcullis/api';
import { useDomains } from '../lib/instance/queries';

vi.mock('@portcullis/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@portcullis/api')>();
  return { ...actual, api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() } };
});

const domain = (name: string): DomainView => ({
  name,
  provider: 'porkbun',
  records_ok: true,
  cert_not_after: null,
  last_error: '',
  state: 'ready',
  caa_ok: true,
  dnssec: 'on',
});

const JSON_TYPE = { 'content-type': 'application/json' };
/** The fetch result openapi-fetch gives for an error answer. */
const failed = (status: number, body: unknown) => ({
  error: body,
  response: new Response(JSON.stringify(body), { status, headers: JSON_TYPE }),
});

describe('useDomains', () => {
  let GET: Mock;
  let client: QueryClient;

  beforeEach(async () => {
    const { api } = await import('@portcullis/api');
    GET = api.GET as unknown as Mock;
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  });

  afterEach(() => {
    client.clear();
    vi.clearAllMocks();
  });

  const run = () =>
    renderHook(() => useDomains(), {
      wrapper: ({ children }) => React.createElement(QueryClientProvider, { client }, children),
    });

  it('200: the list', async () => {
    GET.mockResolvedValue({ data: [domain('example.org')], response: new Response(null, { status: 200 }) });
    const { result } = run();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([domain('example.org')]);
    expect(GET).toHaveBeenCalledWith('/api/domains', {});
  });

  it('503 with the last known list: that list, no error', async () => {
    GET.mockResolvedValue(
      failed(503, { error: 'the domains service is unavailable', domains: [domain('example.org'), domain('example.net')] })
    );
    const { result } = run();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data!.map((d) => d.name)).toEqual(['example.org', 'example.net']);
    expect(result.current.error).toBeNull();
  });

  it('503 with no list (the service not configured): an empty list when the body says domains: []', async () => {
    GET.mockResolvedValue(failed(503, { error: 'domains are not configured', disabled: true, domains: [] }));
    const { result } = run();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
  });

  it('503 without a domains list, and any other failure: an error', async () => {
    GET.mockResolvedValue(failed(503, { error: 'the domains service is unavailable' }));
    let { result } = run();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as Error).message).toBe('the domains service is unavailable');

    client.clear();
    GET.mockResolvedValue(failed(500, { error: 'boom', domains: [domain('example.org')] }));
    ({ result } = run());
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((result.current.error as Error).message).toBe('boom');
  });
});
