'use client';

import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import {
  api,
  unwrap,
  ApiError,
  type UpdatesList,
  type UpdateSettings,
  type UpdatePreview,
  type OpRecord,
  type SourceSyncResult,
  type AsyncOp,
  type DBBatchPreview,
} from '@portcullis/api';
import { usePoll } from '@portcullis/ui';
import { opEndpoints } from '../../components/op/op-endpoints';

/**
 * useUpdatesList: polls the updates list at 3000ms while batch is running
 * or any instance is updating, otherwise no polling.
 * Pass {poll: false} to fetch once without polling (for the shell).
 */
export function useUpdatesList(options: { poll?: boolean } = {}) {
  const poll = options.poll ?? true;

  // Always use usePoll, but with conditional interval function
  return usePoll(
    ['updates'],
    async () => {
      const res = await api.GET('/api/updates', {});
      return unwrap<UpdatesList>(res);
    },
    (data) => {
      if (!poll) return false; // No polling for shell
      if (!data) return false;
      const batchRunning = data.batch?.running || false;
      const anyUpdating = (data.instances || []).some((u) => u.updating);
      return batchRunning || anyUpdating ? 3000 : false;
    }
  );
}

/**
 * useUpdateSettings: fetches the update settings from /api/settings/updates.
 */
export function useUpdateSettings() {
  return useQuery({
    queryKey: ['update-settings'],
    queryFn: async () => {
      const res = await api.GET('/api/settings/updates', {});
      return unwrap<UpdateSettings>(res);
    },
  });
}

/** GET /api/instances/{id}/update: the preview under the query key ['update', id]. */
export async function fetchUpdatePreview(id: string): Promise<UpdatePreview> {
  const res = await api.GET('/api/instances/{id}/update', {
    params: { path: { id } },
  });
  return unwrap<UpdatePreview>(res);
}

/**
 * useUpdatePreview: fetches the update preview for an instance.
 */
export function useUpdatePreview(id: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ['update', id],
    queryFn: () => fetchUpdatePreview(id),
    enabled: options.enabled ?? true,
  });
}

/** GET …/op?op_id=: one record, under the query key ['op-record', instance, opId]. */
export async function fetchOpRecord(instance: string, opId: string): Promise<OpRecord> {
  const endpoints = opEndpoints(instance);
  const path = endpoints.record(opId);
  // Build absolute URL for fetch (required in Node.js test environment)
  const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
  const url = path.startsWith('http') ? path : `${base}${path}`;
  const req = new Request(url, { credentials: 'same-origin' });
  const res = await fetch(req);
  if (!res.ok) {
    const text = await res.text();
    throw new ApiError(text || `${res.status} ${res.statusText}`, res.status);
  }
  return res.json();
}

/** How many failed reads of an op record end a watcher that follows it (the sheet still says why). */
export const OP_WATCH_GIVE_UP_ERRORS = 5;

/**
 * useOpRecord: fetches an operation record with polling based on mode.
 * - 'sheet': polls at 1000ms while running
 * - 'detail': polls at 2000ms while running
 * - 'once': no polling
 * Ended records have staleTime: Infinity and are only refetched when reopened.
 */
export function useOpRecord(
  instance: string,
  opId: string | undefined,
  mode: 'sheet' | 'detail' | 'once'
) {
  const baseInterval = mode === 'sheet' ? 1000 : mode === 'detail' ? 2000 : false;

  // Always use usePoll, with conditional interval and options
  return usePoll(
    ['op-record', instance, opId],
    async () => {
      if (!opId) throw new Error('No operation ID');
      return fetchOpRecord(instance, opId);
    },
    (data) => {
      if (mode === 'once' || baseInterval === false) return false;
      if (!data) return baseInterval;
      return data.running ? baseInterval : false;
    },
    {
      enabled: !!opId,
      staleTime: (data) => (data && !data.running ? Infinity : 0),
      refetchOnMount: 'always', // Ended records refetch when reopened
    }
  );
}

/**
 * useOpRecordAt: fetches an operation record at a poll URL, with polling at 1000ms while running.
 * Only accepts poll URLs starting with /api/ and containing no .. (refuses external or traversal URLs).
 */
export function useOpRecordAt(poll: string | undefined, opId: string | undefined) {
  return usePoll(
    ['op-record-at', poll, opId],
    async () => {
      if (!poll || !opId) throw new Error('No poll URL or operation ID');

      // Security: refuse any poll URL that doesn't start with /api/ or contains ..
      if (!poll.startsWith('/api/') || poll.includes('..')) {
        throw new Error('Invalid poll URL: must start with /api/ and contain no ..');
      }

      // Build absolute URL for fetch (required in Node.js test environment)
      const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
      const url = poll.startsWith('http') ? poll : `${base}${poll}`;
      const req = new Request(url, { credentials: 'same-origin' });
      const res = await fetch(req);
      if (!res.ok) {
        const text = await res.text();
        throw new ApiError(text || `${res.status} ${res.statusText}`, res.status);
      }
      return res.json();
    },
    (data) => {
      if (!data) return 1000;
      return data.running ? 1000 : false;
    },
    {
      enabled: !!(poll && opId),
      staleTime: (data) => (data && !data.running ? Infinity : 0),
      refetchOnMount: 'always',
    }
  );
}

/**
 * useLastOpRecord: an instance's last operation record (GET …/op without
 * op_id), fetched once, for a progress sheet opened without an op id: its
 * op_id then names the record useOpRecord polls.
 */
export function useLastOpRecord(instance: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ['op-record', instance, 'last'],
    queryFn: async () => {
      const endpoints = opEndpoints(instance);
      const path = endpoints.record();
      // Build absolute URL for fetch (required in Node.js test environment)
      const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
      const url = path.startsWith('http') ? path : `${base}${path}`;
      const req = new Request(url, { credentials: 'same-origin' });
      const res = await fetch(req);
      if (!res.ok) {
        const text = await res.text();
        throw new ApiError(text || `${res.status} ${res.statusText}`, res.status);
      }
      return res.json();
    },
    enabled: options.enabled ?? true,
    staleTime: 0,
    refetchOnMount: 'always',
  });
}

/**
 * useStopOp: Stop for the operation opId of instance (contract §11.7): 202
 * with its record (stopping), or 409 with the record when it can't be
 * stopped (refused: true). The record of that same operation replaces the
 * cached one; another operation's record (a newer one runs) is never shown
 * as this one's.
 */
export function useStopOp(instance: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (opId: string): Promise<{ refused: boolean; record: OpRecord }> => {
      const endpoints = opEndpoints(instance);
      const stopPath = endpoints.stop;
      if (!stopPath) {
        throw new Error('This operation cannot be stopped');
      }

      // Build absolute URL for fetch (required in Node.js test environment)
      const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
      const url = stopPath.startsWith('http') ? stopPath : `${base}${stopPath}`;
      const req = new Request(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op_id: opId }),
      });
      const res = await fetch(req);

      if (res.status === 409) {
        const body = await res.json();
        if (body && typeof body === 'object' && 'op' in body) {
          return { refused: true, record: body as OpRecord };
        }
      }

      if (!res.ok) {
        const text = await res.text();
        throw new ApiError(text || `${res.status} ${res.statusText}`, res.status);
      }

      return { refused: false, record: await res.json() };
    },
    onSuccess: ({ record }, opId) => {
      if (record.op_id === opId) queryClient.setQueryData(['op-record', instance, opId], record);
      queryClient.invalidateQueries({ queryKey: ['updates'] });
    },
  });
}

/**
 * useStartUpdate: starts an update for an instance.
 */
export function useStartUpdate() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, plan_hash }: { id: string; plan_hash?: string }) => {
      const res = await api.POST('/api/instances/{id}/update', {
        params: { path: { id } },
        body: { plan_hash: plan_hash || '' },
      });
      return unwrap<AsyncOp>(res);
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['updates'] });
      queryClient.invalidateQueries({ queryKey: ['update', variables.id] });
    },
    // A refused start (409: the plan changed, or it already runs): the
    // preview it named is stale, so it is read again.
    onError: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['update', variables.id] });
    },
  });
}

/**
 * useSetUpdateMode: changes the update mode for an instance.
 */
export function useSetUpdateMode() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      mode,
    }: {
      id: string;
      mode: 'manual' | 'auto_minor' | 'auto_all';
    }) => {
      const res = await api.PUT('/api/instances/{id}/update-mode', {
        params: { path: { id } },
        body: { mode },
      });
      return unwrap(res);
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['updates'] });
      queryClient.invalidateQueries({ queryKey: ['update', variables.id] });
    },
  });
}

/**
 * useResumeUpdates: resumes automatic updates for an instance after a failure.
 */
export function useResumeUpdates() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.POST('/api/instances/{id}/update/resume', {
        params: { path: { id } },
        body: {},
      });
      return unwrap(res);
    },
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ['updates'] });
      queryClient.invalidateQueries({ queryKey: ['update', id] });
    },
  });
}

/**
 * useApplyBatch: starts a batch update (all minors or majors).
 */
export function useApplyBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind }: { kind: 'minor' | 'major' }) => {
      const res = await api.POST('/api/updates/apply', {
        body: { kind },
      });
      return unwrap<AsyncOp>(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['updates'] });
    },
  });
}

/**
 * useStopBatch: stops the running batch update.
 */
export function useStopBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params?: { op_id?: string }) => {
      const res = await api.POST('/api/updates/stop', {
        body: params?.op_id ? { op_id: params.op_id } : {},
      });
      return unwrap(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['updates'] });
    },
  });
}

/**
 * useSaveUpdateSettings: saves the update settings (window and security delay).
 */
export function useSaveUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (settings: { window_start: string; window_end: string; security_days: number }) => {
      const res = await api.PUT('/api/settings/updates', {
        body: settings,
      });
      return unwrap(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['updates'] });
      queryClient.invalidateQueries({ queryKey: ['update-settings'] });
    },
  });
}

/**
 * useSyncSources: syncs the template sources.
 */
export function useSyncSources() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await api.POST('/api/sources/sync', {
        body: {},
      });
      return unwrap<SourceSyncResult>(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['updates'] });
    },
  });
}

/**
 * GET /api/updates/db-upgrades: what Upgrade all databases would run (each
 * app's plan or refusals, the plan_hash, the typed line) and the fresh
 * sign-in's client. Fetched fresh on each click, never cached.
 */
export async function fetchDBBatchPreview(): Promise<DBBatchPreview> {
  const res = await api.GET('/api/updates/db-upgrades', {});
  return unwrap<DBBatchPreview>(res);
}

/**
 * useStartDBBatch: starts a database upgrade batch.
 */
export function useStartDBBatch() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      plan_hash: string;
      typed: string;
      code: string;
      code_verifier: string;
      nonce: string;
    }) => {
      const res = await api.POST('/api/updates/db-upgrades', {
        body: params,
      });
      return unwrap<AsyncOp>(res);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['updates'] });
    },
  });
}
