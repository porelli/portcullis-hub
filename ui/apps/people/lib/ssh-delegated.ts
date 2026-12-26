'use client';

/**
 * Delegated SSH access (web/myssh.js renderDelegate / grantForm; contract
 * §9.6, §18.12): ssh_access holders and administrators grant groups access
 * to the host groups administrators made delegable. People listener,
 * /api/ssh/delegated/*. The Hub decides: sshDelegate refuses everyone else
 * (403) and the save refuses a privileged grant from a delegate; the page
 * only draws Edit and Delete on the non-privileged grants and always sends
 * sudo "none".
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  api,
  unwrap,
  type AccessRow,
  type ApiError,
  type SSHDelegableGroup,
  type SSHDelegatedGrantsPage,
  type SSHGrant,
  type SSHGrantView,
} from '@portcullis/api';

export type DelegatedGrant = SSHGrantView;
export type DelegableHostGroup = SSHDelegableGroup;
export type { AccessRow };

/** The sheet's fields, as typed. */
export type GrantForm = { group: string; host_group: string; own: boolean; shared: string; ttl: string };

export const OWN = '{username}';
export const TTL_PROBLEM = 'Use 0 to 12 hours.';

/** The old words(): a field split on spaces and commas. */
export function words(s: string | null | undefined): string[] {
  return String(s || '')
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** A grant's accounts in words: {username} is "own account"; joined ", ". */
export function accountsText(accounts: string[] | null | undefined): string {
  return (accounts || []).map((a) => (a === OWN ? 'own account' : a)).join(', ');
}

/** The sheet's start: a grant's fields, or a new one (own account on, the first host group, ttl "0"). */
export function formOf(g: DelegatedGrant | null, hgs: DelegableHostGroup[]): GrantForm {
  if (!g) return { group: '', host_group: hgs[0]?.id ?? '', own: true, shared: '', ttl: '0' };
  const accounts = g.accounts || [];
  return {
    group: g.group,
    host_group: g.host_group,
    own: accounts.includes(OWN),
    shared: accounts.filter((a) => a !== OWN).join(', '),
    ttl: String(g.ttl_hours ?? 0),
  };
}

/** '' for an integer 0–12, else the message. */
export function ttlProblem(ttl: string): '' | typeof TTL_PROBLEM {
  const t = ttl.trim();
  if (!/^\d{1,2}$/.test(t)) return TTL_PROBLEM;
  const n = Number(t);
  return n >= 0 && n <= 12 ? '' : TTL_PROBLEM;
}

/** The body of a save and a preview: own account first, then the shared words; sudo always none. */
export function grantBody(f: GrantForm): {
  group: string;
  host_group: string;
  accounts: string[];
  sudo: 'none';
  ttl_hours: number;
} {
  return {
    group: f.group.trim(),
    host_group: f.host_group,
    accounts: (f.own ? [OWN] : []).concat(words(f.shared)),
    sudo: 'none',
    ttl_hours: Number(f.ttl.trim()) || 0,
  };
}

export const DELEGATED_KEY = ['ssh', 'delegated'] as const;

export function useDelegatedGrants() {
  return useQuery<SSHDelegatedGrantsPage, ApiError>({
    queryKey: DELEGATED_KEY,
    // A 403 is the answer (no ssh_access): never asked again.
    retry: (n, e) => e?.status !== 403 && n < 1,
    queryFn: async () => unwrap<SSHDelegatedGrantsPage>(await api.GET('/api/ssh/delegated/grants')),
  });
}

export function useDelegatedAccess(id: string | null) {
  return useQuery<{ rows: AccessRow[] }, ApiError>({
    queryKey: [...DELEGATED_KEY, 'access', id ?? ''],
    enabled: !!id,
    queryFn: async () =>
      unwrap<{ rows: AccessRow[] }>(
        await api.GET('/api/ssh/delegated/hostgroups/{id}/access', { params: { path: { id: id! } } })
      ),
  });
}

export function usePreviewGrant() {
  return useMutation<{ rows: AccessRow[] }, ApiError, GrantForm>({
    mutationFn: async (f) =>
      unwrap<{ rows: AccessRow[] }>(await api.POST('/api/ssh/delegated/grants/preview', { body: grantBody(f) })),
  });
}

export function useSaveGrant(id?: string) {
  const qc = useQueryClient();
  return useMutation<SSHGrant, ApiError, GrantForm>({
    mutationFn: async (f) =>
      unwrap<SSHGrant>(
        id
          ? await api.PUT('/api/ssh/delegated/grants/{id}', { params: { path: { id } }, body: grantBody(f) })
          : await api.POST('/api/ssh/delegated/grants', { body: grantBody(f) })
      ),
    onSettled: () => void qc.invalidateQueries({ queryKey: DELEGATED_KEY }),
  });
}

export function useDeleteGrant() {
  const qc = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: async (id) =>
      unwrap<void>(await api.DELETE('/api/ssh/delegated/grants/{id}', { params: { path: { id } } })),
    onSettled: () => void qc.invalidateQueries({ queryKey: DELEGATED_KEY }),
  });
}
