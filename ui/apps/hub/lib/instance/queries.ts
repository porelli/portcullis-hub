'use client';

/**
 * The instance page's own reads (contract §11.7, §17): the instance's last
 * operation (the op banner and the failed notice) and the doctor's report
 * (the doctor line), both only while the page shows the instance; the
 * servers list (the Overview's "Runs on") and the domains (Addresses).
 */
import { useQuery } from '@tanstack/react-query';
import {
  api,
  unwrap,
  type DoctorFinding,
  type DoctorReport,
  type DomainView,
  type DomainsUnavailable,
  type OpRecord,
  type ServersPage,
  type VPNView,
} from '@portcullis/api';
import { usePoll } from '@portcullis/ui';
import { INSTANCES_MS } from '../apps/queries';

/** While an operation runs its record is read every 2 s (Plan 2's 'detail'), else at the instances' pace. */
export const LASTOP_RUNNING_MS = 2_000;

/** GET /api/templates/lastop/{id}: the last lifecycle operation, null when it has none. */
export function useLastOp(id: string, enabled = true) {
  return usePoll(
    ['lastop', id],
    async () =>
      (await unwrap<OpRecord | null>(
        await api.GET('/api/templates/lastop/{id}', { params: { path: { id } } })
      )) ?? null,
    (r) => (r && r.running ? LASTOP_RUNNING_MS : INSTANCES_MS),
    { enabled }
  );
}

/** GET /api/servers: the servers list ("Runs on", the Server card), read once when the page opens. */
export function useServers(enabled = true) {
  return useQuery({
    queryKey: ['servers'],
    queryFn: async () => unwrap<ServersPage>(await api.GET('/api/servers', {})),
    enabled,
  });
}

/**
 * GET /api/domains, read once while the Addresses card shows ("Move to
 * domain"). While the domains service is unavailable (503) its last known
 * list is used; any other failure is an error.
 */
export function useDomains(enabled = true) {
  return useQuery({
    queryKey: ['domains'],
    queryFn: async (): Promise<DomainView[]> => {
      const r = await api.GET('/api/domains', {});
      if (r.response.status === 503) {
        const body = r.error as DomainsUnavailable | undefined;
        if (body && Array.isArray(body.domains)) return body.domains;
      }
      return (await unwrap<DomainView[]>(r)) || [];
    },
    enabled,
  });
}

/** GET /api/doctor, read once when the page opens (the old loadDoctorLine). */
export function useDoctorReport(enabled = true) {
  return useQuery({
    queryKey: ['doctor'],
    queryFn: async () => unwrap<DoctorReport>(await api.GET('/api/doctor', {})),
    enabled,
  });
}

/** GET /api/vpn (the providers and every instance's reach), read while the Access tab shows. */
export function useVPNView(enabled = true) {
  return useQuery({
    queryKey: ['vpn'],
    queryFn: async () => unwrap<VPNView>(await api.GET('/api/vpn', {})),
    enabled,
  });
}

/** The doctor's unmuted findings naming instance id (doctor.js lineFor). */
export function findingsFor(report: DoctorReport | undefined, id: string): DoctorFinding[] {
  return ((report && report.findings) || []).filter((f) => !f.muted && (f.instances || []).includes(id));
}
