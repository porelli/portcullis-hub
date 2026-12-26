'use client';

/**
 * The Apps list's data (contract §11, §13), at today's cadences:
 * instances, drift and the op summaries every 15 s, missing groups and
 * the user sweep every 60 s; the catalog, runtime, Hub status and
 * directory once. Polls pause while the tab is hidden (usePoll).
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  api,
  unwrap,
  type AsyncOp,
  type CatalogEntry,
  type DirectoryView,
  type DriftReport,
  type DriftResolved,
  type HubStatus,
  type InstanceView,
  type MissingGroups,
  type MissingGroupsCreated,
  type OpSummary,
  type RuntimeInfo,
  type UsageView,
  type UserSweepStatus,
} from '@portcullis/api';
import { usePoll } from '@portcullis/ui';
import type { CatalogMap } from './model';

export const INSTANCES_MS = 15_000;
export const DRIFT_MS = 15_000;
export const MISSING_GROUPS_MS = 60_000;
export const USER_SWEEP_MS = 60_000;

/** GET /api/instances (the ['instances'] read; also used without a poll by Settings → Mail). */
export const readInstances = async () => unwrap<InstanceView[]>(await api.GET('/api/instances', {}));

export function useInstances() {
  return usePoll(['instances'], readInstances, INSTANCES_MS);
}

/** Each instance's last operation (GET /api/instances/ops), at the instances' pace. */
export function useInstanceOps() {
  return usePoll(
    ['instance-ops'],
    async () => unwrap<Record<string, OpSummary>>(await api.GET('/api/instances/ops', {})),
    INSTANCES_MS
  );
}

/** GET /api/templates keyed by id (the old catalogCache). */
export function useCatalog() {
  return useQuery({
    queryKey: ['templates'],
    queryFn: async (): Promise<CatalogMap> => {
      const list = await unwrap<CatalogEntry[]>(await api.GET('/api/templates', {}));
      return Object.fromEntries((list || []).map((t) => [t.id, t]));
    },
  });
}

export function useRuntime() {
  return useQuery({
    queryKey: ['runtime'],
    queryFn: async () => unwrap<RuntimeInfo>(await api.GET('/api/runtime', {})),
    staleTime: Infinity,
  });
}

/** GET /api/usage, read once when the Marketplace drawer opens (the host's RAM and free disk). */
export function useUsage(enabled = true) {
  return useQuery({
    queryKey: ['usage'],
    queryFn: async () => unwrap<UsageView>(await api.GET('/api/usage', {})),
    enabled,
    staleTime: Infinity,
  });
}

export function useHubStatus() {
  return useQuery({
    queryKey: ['status'],
    queryFn: async () => unwrap<HubStatus>(await api.GET('/api/status', {})),
  });
}

export function useDrift() {
  return usePoll(['drift'], async () => unwrap<DriftReport>(await api.GET('/api/drift', {})), DRIFT_MS);
}

export function useMissingGroups() {
  return usePoll(
    ['missing-groups'],
    async () => unwrap<MissingGroups>(await api.GET('/api/instances/missing-groups', {})),
    MISSING_GROUPS_MS
  );
}

export function useUserSweep() {
  return usePoll(
    ['user-sweep'],
    async () => unwrap<UserSweepStatus>(await api.GET('/api/keycloak/user-sweep', {})),
    USER_SWEEP_MS
  );
}

/** The administrator's directory (DirectoryView), not people.<domain>'s narrower answer. */
export function isDirectoryView(d: unknown): d is DirectoryView {
  return !!d && typeof d === 'object' && 'password_on' in d && 'suggestions' in d;
}

/**
 * GET /api/directory: the users groups' members and names; null when it
 * isn't the admin view. enabled: false reads nothing yet (a picker reads
 * it once first used).
 */
export function useDirectory(enabled = true) {
  return useQuery({
    queryKey: ['directory'],
    enabled,
    queryFn: async (): Promise<DirectoryView | null> => {
      const d: unknown = await unwrap<unknown>(await api.GET('/api/directory', {}));
      return isDirectoryView(d) ? d : null;
    },
  });
}

function invalidate(qc: QueryClient, ...keys: string[]) {
  for (const k of keys) qc.invalidateQueries({ queryKey: [k] });
}

export type DriftAction = 'start' | 'apply' | 'restart' | 'disable' | 'stop' | 'adopt';

export function useResolveDrift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; action: DriftAction }) =>
      unwrap<DriftResolved>(await api.POST('/api/drift/resolve', { body: { id: v.id, action: v.action } })),
    // Settled, not success: a refused resolve (404/409, resolved elsewhere)
    // refreshes the instances and ops too. The report itself: refetched on
    // success; after a refusal the caller re-checks (POST /api/drift
    // answers the new report), so it isn't read twice.
    onSuccess: () => invalidate(qc, 'drift'),
    onSettled: () => invalidate(qc, 'instances', 'instance-ops'),
  });
}

/** Re-check: POST /api/drift (no body) answers the new report. */
export function useRecheckDrift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (_?: void) => unwrap<DriftReport>(await api.POST('/api/drift', {})),
    onSuccess: (report) => {
      qc.setQueryData(['drift'], report);
      // The op summaries poll on their own: refresh them with the instances.
      invalidate(qc, 'instances', 'instance-ops');
    },
  });
}

/** Creates id's missing groups, or every instance's when id is undefined. */
export function useCreateMissingGroups() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id?: string) =>
      unwrap<MissingGroupsCreated>(await api.POST('/api/instances/missing-groups', { body: id ? { ids: [id] } : {} })),
    onSettled: () => invalidate(qc, 'missing-groups', 'directory'),
  });
}

/** Resume cleanup with the word the admin typed (the Hub checks it again). */
export function useResumeUserSweep() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (confirm: 'resume') =>
      unwrap<UserSweepStatus>(await api.POST('/api/keycloak/user-sweep/resume', { body: { confirm } })),
    onSuccess: (st) => qc.setQueryData(['user-sweep'], st),
  });
}

const AFTER_TOGGLE = ['instances', 'instance-ops', 'drift', 'missing-groups'];

export function useEnable() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap<AsyncOp>(await api.POST('/api/templates/enable', { body: { id } })),
    onSettled: () => invalidate(qc, ...AFTER_TOGGLE),
  });
}

export function useDisable() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => unwrap<AsyncOp>(await api.POST('/api/templates/disable', { body: { id } })),
    onSettled: () => invalidate(qc, ...AFTER_TOGGLE),
  });
}
