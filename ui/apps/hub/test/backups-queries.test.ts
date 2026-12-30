import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { BackupEntry, BackupScheduleView, DoctorFinding, NavCounts } from '@portcullis/api';
import {
  useCoreBackup,
  useBackupSchedules,
  useBackups,
  useBackupsList,
  useBackupDoctorFindings,
  invalidateBackups,
} from '../lib/backups/queries';
import { useNavCounts } from '../lib/nav/queries';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';

const SCHED: BackupScheduleView = {
  server: 'local',
  name: 'This server',
  state: 'ready',
  schedule: { mode: 'daily', hour: 3, weekday: 0 },
  next_run: '2026-12-23T02:00:00Z',
  instances: 4,
  skipped: false,
};
const ENTRY: BackupEntry = {
  archive: 'a/20261222T013000Z.tar',
  instance: 'a',
  template: 'nextcloud',
  created_at: '2026-12-22T01:30:00Z',
  reason: 'manual',
  size: 2048,
  instance_exists: true,
  in_core: 'local',
};
const NAV: NavCounts = {
  backups: { core_stale: true, core_overdue: false, skipped_schedules: 0, items: [] },
  doctor: { problems: 1, warnings: 3 },
  settings: null,
};

function finding(over: Partial<DoctorFinding>): DoctorFinding {
  return { fp: 'x', kind: 'backup_stale', severity: 'warning', title: 't', why: 'w', token: 'k', ...over };
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return { client, wrapper };
}

describe('backups queries', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('each section fails on its own', async () => {
    mockApi({
      'GET /api/backups/core': () => json({ error: 'boom' }, 500),
      'GET /api/backups/schedules': () => json([SCHED]),
      'GET /api/backups': () => json([ENTRY]),
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => ({ core: useCoreBackup(), scheds: useBackupSchedules(), list: useBackups() }), {
      wrapper,
    });
    await waitFor(() => {
      expect(result.current.core.isError).toBe(true);
      expect(result.current.scheds.isSuccess).toBe(true);
      expect(result.current.list.isSuccess).toBe(true);
    });
    expect(result.current.scheds.data).toEqual([SCHED]);
    expect(result.current.list.data).toEqual([ENTRY]);
  });

  it('a null list reads as empty', async () => {
    mockApi({ 'GET /api/backups': () => json(null), 'GET /api/backups/schedules': () => json(null) });
    const { wrapper } = setup();
    const { result } = renderHook(() => ({ list: useBackups(), scheds: useBackupSchedules() }), { wrapper });
    await waitFor(() => expect(result.current.list.isSuccess && result.current.scheds.isSuccess).toBe(true));
    expect(result.current.list.data).toEqual([]);
    expect(result.current.scheds.data).toEqual([]);
  });

  it("the doctor's unmuted backup findings, and [] on an error", async () => {
    mockApi({
      'GET /api/doctor': () =>
        json({
          findings: [
            finding({ fp: '1', kind: 'backup_stale' }),
            finding({ fp: '2', kind: 'server_no_recent_backup' }),
            finding({ fp: '3', kind: 'server_no_recent_backup', muted: { actor: 'x', at: '2026-12-22T01:30:00Z', reason: 'z' } }),
            finding({ fp: '4', kind: 'disk_full' }),
          ],
          counts: {},
          muted: 1,
          scans: [],
        }),
    });
    const { wrapper } = setup();
    const { result } = renderHook(() => useBackupDoctorFindings(), { wrapper });
    await waitFor(() => expect(result.current.map((x) => x.fp)).toEqual(['1', '2']));
    vi.unstubAllGlobals();

    mockApi({ 'GET /api/doctor': () => json({ error: 'no' }, 500) });
    const other = setup();
    const { result: failed } = renderHook(() => useBackupDoctorFindings(), { wrapper: other.wrapper });
    await waitFor(() => expect(other.client.getQueryState(['doctor'])?.status).toBe('error'));
    expect(failed.current).toEqual([]);
  });

  it('invalidateBackups refreshes the page, the per-instance lists and the nav counts', async () => {
    const fetchMock = mockApi({
      'GET /api/backups/core': () => json({ error: 'boom' }, 500),
      'GET /api/backups/schedules': () => json([SCHED]),
      'GET /api/backups': () => json([ENTRY]),
      'GET /api/instances/a/backups': () => json([ENTRY]),
      'GET /api/nav-counts': () => json(NAV),
    });
    const { client, wrapper } = setup();
    renderHook(
      () => {
        useCoreBackup();
        useBackupSchedules();
        useBackups();
        useBackupsList('a');
        useNavCounts();
      },
      { wrapper }
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));
    await act(async () => {
      await invalidateBackups(client);
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(10));
    const paths = fetchMock.mock.calls.slice(5).map(([req]) => new URL((req as Request).url).pathname).sort();
    expect(paths).toEqual([
      '/api/backups',
      '/api/backups/core',
      '/api/backups/schedules',
      '/api/instances/a/backups',
      '/api/nav-counts',
    ]);
  });

  it('nav counts read once', async () => {
    vi.useFakeTimers();
    const fetchMock = mockApi({ 'GET /api/nav-counts': () => json(NAV) });
    const { wrapper } = setup();
    const { result } = renderHook(() => useNavCounts(), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.data).toEqual(NAV);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
