'use client';

/**
 * Settings → Servers, the data hooks (contract §17.3, §20.1):
 * - the servers list is read on open and after every write
 *   (invalidateServers), and every 5 s only while a row enrols or is
 *   being removed;
 * - one server is read when its Settings sheet opens;
 * - the HA view only on Kubernetes, on open, after a maintenance change
 *   and on Try again (nothing polls it);
 * - the join dialog's enrolment op every 2 s while it runs, 5 s after a
 *   failed read, and only while the dialog is open.
 * Polls pause while the tab is hidden.
 */
import { useQuery, type QueryClient } from '@tanstack/react-query';
import {
  api,
  requestJSON,
  unwrap,
  ReloadRefusedError,
  SessionLostError,
  type HAView,
  type OpRecord,
  type ServerDetail,
  type ServersPage,
} from '@portcullis/api';
import { useDocumentVisible, usePoll } from '@portcullis/ui';
import { isSafePollUrl } from '../../../components/op/op-endpoints';
import { invalidateSettingsCounts } from '../attention';

export const SERVERS_KEY = ['servers'] as const;
export const HA_KEY = ['ha'] as const;
/** The list's pace while a row enrols or is removed. */
export const SERVERS_POLL_MS = 5000;
/** The enrolment op's pace while it runs, and after a failed read. */
export const ENROL_POLL_MS = 2000;
export const ENROL_ERROR_MS = 5000;

/** GET /api/servers. */
export async function readServers(): Promise<ServersPage> {
  return unwrap<ServersPage>(await api.GET('/api/servers', {}));
}

/** A row the list waits on: enrolling or removing. */
export function changing(p?: ServersPage | null): boolean {
  return !!p && (p.servers || []).some((s) => s.state === 'enrolling' || s.state === 'removing');
}

/** GET /api/servers (the same key and read as the instance page's), every 5 s only while a row changes. */
export function useServers(enabled = true) {
  return usePoll<ServersPage>(SERVERS_KEY, readServers, (p) => (changing(p) ? SERVERS_POLL_MS : false), { enabled });
}

/** GET /api/servers/{id}: one server, read when its sheet opens (no id: nothing). */
export function useServer(id: string | undefined | null) {
  return useQuery({
    queryKey: [...SERVERS_KEY, id],
    queryFn: async () => unwrap<ServerDetail>(await api.GET('/api/servers/{id}', { params: { path: { id: id! } } })),
    enabled: !!id,
  });
}

/** GET /api/ha: the HA view, only when enabled (Kubernetes). Not retried: a failure shows at once with Try again. */
export function useHA(enabled: boolean) {
  return useQuery({
    queryKey: HA_KEY,
    queryFn: async () => unwrap<HAView>(await api.GET('/api/ha', {})),
    enabled,
    retry: false,
  });
}

/**
 * The join dialog's enrolment op at poll (the add answer's poll URL; the
 * record never holds the code): read while open, every 2 s while it runs,
 * 5 s after a failed read, until its record has running false. Closed, an
 * unsafe URL or none: nothing is read. Kept only while the dialog shows.
 */
export function useEnrolmentOp(poll: string | undefined | null, open: boolean) {
  const visible = useDocumentVisible();
  const safe = !!poll && isSafePollUrl(poll);
  return useQuery({
    queryKey: ['servers-enrol-op', poll],
    queryFn: () => requestJSON<OpRecord>(poll!),
    // A refused reload is final: an enabled read again (the tab back) would start another.
    enabled: (q) => open && safe && visible && !(q.state.error instanceof ReloadRefusedError),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => {
      if (!open || !visible || q.state.error instanceof SessionLostError) return false;
      if (q.state.error && q.state.errorUpdatedAt >= q.state.dataUpdatedAt) return ENROL_ERROR_MS;
      const rec = q.state.data;
      return rec && !rec.running ? false : ENROL_POLL_MS;
    },
  });
}

/** After every Servers write: the list (and each open server), the HA view and the Settings counts. */
export async function invalidateServers(qc: QueryClient): Promise<void> {
  await Promise.all([
    qc.invalidateQueries({ queryKey: SERVERS_KEY }),
    qc.invalidateQueries({ queryKey: HA_KEY }),
    invalidateSettingsCounts(qc),
  ]);
}
