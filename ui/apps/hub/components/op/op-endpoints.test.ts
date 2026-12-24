import { describe, it, expect, vi, afterEach } from 'vitest';
import { opEndpoints } from './op-endpoints';
import { mockApi, json, makeSession } from '../../../../packages/ui/test/session-fixture';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, cleanup, waitFor } from '@testing-library/react';
import * as React from 'react';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('opEndpoints', () => {
  it('every key kind maps', () => {
    // _usage maps to storage routes, not instances
    const usage = opEndpoints('_usage');
    expect(usage.record()).toBe('/api/usage/storage/op');
    expect(usage.stop).toBe('/api/usage/storage/op/stop');
    expect(usage.record()).not.toContain('/api/instances/_usage/op');

    // _doctor maps to doctor route (no stop)
    const doctor = opEndpoints('_doctor');
    expect(doctor.record()).toBe('/api/doctor/op');
    expect(doctor.stop).toBeUndefined();

    // _folder.<id> maps to folder route (no stop)
    const folder = opEndpoints('_folder.media');
    expect(folder.record()).toBe('/api/folders/media/op');
    expect(folder.stop).toBeUndefined();

    // _domain.<name> maps to domain route (no stop)
    const domain = opEndpoints('_domain.example.org');
    expect(domain.record()).toBe('/api/domains/example.org/op');
    expect(domain.stop).toBeUndefined();

    // _server.<id> maps to server route (with stop)
    const server = opEndpoints('_server.worker-1');
    expect(server.record()).toBe('/api/servers/worker-1/op');
    expect(server.stop).toBe('/api/servers/worker-1/op/stop');

    // Instance id maps to instance route
    const instance = opEndpoints('firefly-iii');
    expect(instance.record('op123')).toBe('/api/instances/firefly-iii/op?op_id=op123');
    expect(instance.record()).toBe('/api/instances/firefly-iii/op');
    expect(instance.stop).toBe('/api/instances/firefly-iii/op/stop');
  });

  it('encodes path segments', () => {
    const folderWithSpace = opEndpoints('_folder.my folder');
    expect(folderWithSpace.record()).toBe('/api/folders/my%20folder/op');

    const domainWithSpecialChars = opEndpoints('_domain.sub.example.org');
    expect(domainWithSpecialChars.record()).toBe('/api/domains/sub.example.org/op');

    const instanceWithSpecialChars = opEndpoints('my-app/test');
    expect(instanceWithSpecialChars.record('op/123')).toBe('/api/instances/my-app%2Ftest/op?op_id=op%2F123');
  });
});

describe('useOpRecordAt', () => {
  it('a foreign poll URL is refused', async () => {
    // Import useOpRecordAt here (it will be defined in queries.ts)
    const { useOpRecordAt } = await import('../../lib/updates/queries');

    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client: queryClient }, children);

    // Test absolute URL with different origin
    const fetchSpy = vi.spyOn(global, 'fetch');

    const { result: result1 } = renderHook(() => useOpRecordAt('https://x/api/op', 'op123'), { wrapper });
    await waitFor(() => expect(result1.current.isError).toBe(true));
    expect(result1.current.error).toBeInstanceOf(Error);
    expect((result1.current.error as Error).message).toContain('Invalid poll URL');
    expect(fetchSpy).not.toHaveBeenCalled();

    cleanup();
    fetchSpy.mockClear();

    // Test path traversal with ..
    const { result: result2 } = renderHook(() => useOpRecordAt('/api/../x', 'op123'), { wrapper });
    await waitFor(() => expect(result2.current.isError).toBe(true));
    expect(result2.current.error).toBeInstanceOf(Error);
    expect((result2.current.error as Error).message).toContain('Invalid poll URL');
    expect(fetchSpy).not.toHaveBeenCalled();

    cleanup();
    fetchSpy.mockClear();

    // Test // path
    const { result: result3 } = renderHook(() => useOpRecordAt('//evil/api/x', 'op123'), { wrapper });
    await waitFor(() => expect(result3.current.isError).toBe(true));
    expect(result3.current.error).toBeInstanceOf(Error);
    expect((result3.current.error as Error).message).toContain('Invalid poll URL');
    expect(fetchSpy).not.toHaveBeenCalled();

    cleanup();
    fetchSpy.mockClear();

    // Test .. in query string
    const { result: result4 } = renderHook(() => useOpRecordAt('/api/x?y=..', 'op123'), { wrapper });
    await waitFor(() => expect(result4.current.isError).toBe(true));
    expect(result4.current.error).toBeInstanceOf(Error);
    expect((result4.current.error as Error).message).toContain('Invalid poll URL');
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
  });
});
