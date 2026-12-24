'use client';

/**
 * The Doctor page's reads and writes (contract §14.5–14.6): the report
 * (no polling: read on page load and after each action, a 10 s
 * staleTime, the old CACHE_MS), the shared folders' names for the facts
 * line, and the fix preview and apply, mute, unmute, dismiss and the disk
 * scan. Every write ends, done or failed, by reading the report and the
 * sidebar's counts again: a refused write (a 409) means the finding
 * changed since it was shown.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  api,
  unwrap,
  type AIDismissBody,
  type DoctorReport,
  type FixPlan,
  type FolderView,
  type FoldersList,
  type OpAccepted,
} from '@portcullis/api';
import { NAV_COUNTS_KEY } from '../nav/queries';

export const DOCTOR_KEY = ['doctor'] as const;

/** GET /api/doctor: every finding, the counts and the cached disk scans. */
export function useDoctorReport() {
  return useQuery({
    queryKey: DOCTOR_KEY,
    queryFn: async () => unwrap<DoctorReport>(await api.GET('/api/doctor', {})),
    staleTime: 10_000,
  });
}

/**
 * GET /api/folders as id → name (the facts line's "Folders:"). The
 * ['folders'] key and value are the Settings folder picker's; a failed
 * read gives no names (the ids show).
 */
export function useFolderNames(): Record<string, string> {
  const { data } = useQuery({
    queryKey: ['folders'],
    queryFn: async (): Promise<FolderView[]> =>
      (await unwrap<FoldersList>(await api.GET('/api/folders', {}))).folders || [],
    select: (folders: FolderView[]) => Object.fromEntries(folders.map((f) => [f.id, f.name])),
  });
  return data || EMPTY;
}

const EMPTY: Record<string, string> = {};

/** After any Doctor write, done or failed: the report and the sidebar's counts. */
export function invalidateDoctor(qc: QueryClient): Promise<void> {
  return Promise.all([
    qc.invalidateQueries({ queryKey: DOCTOR_KEY }),
    qc.invalidateQueries({ queryKey: NAV_COUNTS_KEY }),
  ]).then(() => undefined);
}

/**
 * POST /api/doctor/findings/{fp}/preview: what the fix would do (nothing
 * changes) and the plan_hash Apply needs. params.fix picks the fix kind.
 */
export function usePreviewFix() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ fp, params }: { fp: string; params: Record<string, string> }) =>
      unwrap<FixPlan>(
        await api.POST('/api/doctor/findings/{fp}/preview', { params: { path: { fp } }, body: { params } })
      ),
    onSettled: () => invalidateDoctor(qc),
  });
}

/** POST /api/doctor/findings/{fp}/apply {plan_hash, params}: 202, where to poll. */
export function useApplyFix() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ fp, plan_hash, params }: { fp: string; plan_hash: string; params: Record<string, string> }) =>
      unwrap<OpAccepted>(
        await api.POST('/api/doctor/findings/{fp}/apply', { params: { path: { fp } }, body: { plan_hash, params } })
      ),
    onSettled: () => invalidateDoctor(qc),
  });
}

/** POST /api/doctor/findings/{fp}/mute {reason, token}: 204 (409: the finding changed since). */
export function useMute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ fp, reason, token }: { fp: string; reason: string; token: string }) =>
      unwrap<void>(
        await api.POST('/api/doctor/findings/{fp}/mute', { params: { path: { fp } }, body: { reason, token } })
      ),
    onSettled: () => invalidateDoctor(qc),
  });
}

/** DELETE /api/doctor/findings/{fp}/mute: 204. */
export function useUnmute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (fp: string) =>
      unwrap<void>(await api.DELETE('/api/doctor/findings/{fp}/mute', { params: { path: { fp } } })),
    onSettled: () => invalidateDoctor(qc),
  });
}

/** POST /api/instances/{id}/ai/dismiss {user, companion}: an app leaver the Hub couldn't match (T27). */
export function useDismiss() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ instance, user, companion }: { instance: string } & AIDismissBody) =>
      unwrap(
        await api.POST('/api/instances/{id}/ai/dismiss', {
          params: { path: { id: instance } },
          body: companion ? { user, companion } : { user },
        })
      ),
    onSettled: () => invalidateDoctor(qc),
  });
}

/** POST /api/doctor/scan: 202, polled at /api/doctor/op. */
export function useScan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => unwrap<OpAccepted>(await api.POST('/api/doctor/scan', { body: {} })),
    onSettled: () => invalidateDoctor(qc),
  });
}
