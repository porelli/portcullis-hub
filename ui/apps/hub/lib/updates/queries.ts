'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  api,
  unwrap,
  type UpdatesList,
  type UpdateSettings,
  type UpdatePreview,
  type OpRecord,
  type SourceSyncResult,
  type AsyncOp,
  type DBBatchPreview,
} from '@portcullis/api';
import { usePoll } from '@portcullis/ui';
import * as React from 'react';

/**
 * useUpdatesList: polls the updates list at 3000ms while batch is running
 * or any instance is updating, otherwise no polling.
 */
export function useUpdatesList() {
  const queryClient = useQueryClient();

  const result = useQuery({
    queryKey: ['updates'],
    queryFn: async () => {
      const res = await api.GET('/api/updates', {});
      return unwrap<UpdatesList>(res);
    },
    refetchInterval: (query) => {
      const data = query.state.data as UpdatesList | undefined;
      if (!data) return false;

      const batchRunning = data.batch?.running || false;
      const anyUpdating = (data.instances || []).some((u) => u.updating);

      return batchRunning || anyUpdating ? 3000 : false;
    },
    refetchIntervalInBackground: false,
  });

  return result;
}

/**
 * useUpdateSettings: fetches the update settings.
 * Note: settings are part of UpdatesList, so we re-use that query.
 */
export function useUpdateSettings() {
  const { data: updatesList } = useUpdatesList();
  return useQuery({
    queryKey: ['update-settings'],
    queryFn: () => {
      if (!updatesList) throw new Error('Updates list not loaded');
      return {
        window: updatesList.window,
        security_days: updatesList.security_days,
      };
    },
    enabled: !!updatesList,
  });
}

/**
 * useUpdatePreview: fetches the update preview for an instance.
 */
export function useUpdatePreview(id: string, options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ['update', id],
    queryFn: async () => {
      const res = await api.GET('/api/instances/{id}/update', {
        params: { path: { id } },
      });
      return unwrap<UpdatePreview>(res);
    },
    enabled: options.enabled ?? true,
  });
}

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
  const pollInterval = mode === 'sheet' ? 1000 : mode === 'detail' ? 2000 : false;

  return useQuery({
    queryKey: ['op-record', instance, opId],
    queryFn: async () => {
      if (!opId) throw new Error('No operation ID');
      const res = await api.GET('/api/instances/{id}/op', {
        params: { path: { id: instance }, query: { op_id: opId } },
      });
      return unwrap<OpRecord>(res);
    },
    enabled: !!opId,
    refetchInterval: (query) => {
      if (mode === 'once') return false;
      const data = query.state.data as OpRecord | undefined;
      const isRunning = data?.running || false;
      return isRunning ? (pollInterval as number) : false;
    },
    staleTime: (query) => {
      const data = query.state.data as OpRecord | undefined;
      return data && !data.running ? Infinity : 0;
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
    mutationFn: async ({ kind, force }: { kind: 'minor' | 'major'; force?: boolean }) => {
      const res = await api.POST('/api/updates/apply', {
        body: { kind, force },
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
    mutationFn: async () => {
      const res = await api.POST('/api/updates/stop', {
        body: {},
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
 * Note: This may not have a dedicated endpoint yet - stubbed for now.
 */
export function useSaveUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (_settings: { start: string; end: string; security_days: number }) => {
      // TODO: Implement when API endpoint is available
      throw new Error('Not yet implemented');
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
