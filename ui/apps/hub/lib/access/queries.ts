'use client';

/**
 * The Access page's reads (contract §18.13, §18.16, §9.7, §16). No
 * polling: the old Access tab didn't poll, so every list is read on open
 * and again after each write (invalidateSSH) and on Try again.
 */
import { useInfiniteQuery, useQuery, type QueryClient } from '@tanstack/react-query';
import {
  api,
  unwrap,
  type HistoryPage,
  type HostDeviceView,
  type SSHCertificatesView,
  type SSHGrantView,
  type SSHHostGroupView,
  type SSHHostView,
  type SSHSettingsView,
} from '@portcullis/api';
import { HISTORY_PAGE } from './history';
import { USER_RE } from './model';

export const SSH_KEY = ['ssh'] as const;

/** GET /api/ssh/settings. */
export function useSSHSettings() {
  return useQuery({
    queryKey: ['ssh', 'settings'],
    queryFn: async () => unwrap<SSHSettingsView>(await api.GET('/api/ssh/settings', {})),
  });
}

/** A read that waits (enabled: false), e.g. the SSH lists until the settings say SSH is on. */
export interface ReadOptions {
  enabled?: boolean;
}

/** GET /api/ssh/hosts' hosts. */
export function useSSHHosts(opts: ReadOptions = {}) {
  return useQuery({
    enabled: opts.enabled ?? true,
    queryKey: ['ssh', 'hosts'],
    queryFn: async (): Promise<SSHHostView[]> =>
      (await unwrap<{ hosts: SSHHostView[] }>(await api.GET('/api/ssh/hosts', {}))).hosts || [],
  });
}

/** GET /api/ssh/hostgroups' host groups. */
export function useHostGroups(opts: ReadOptions = {}) {
  return useQuery({
    enabled: opts.enabled ?? true,
    queryKey: ['ssh', 'hostgroups'],
    queryFn: async (): Promise<SSHHostGroupView[]> =>
      (await unwrap<{ host_groups: SSHHostGroupView[] }>(await api.GET('/api/ssh/hostgroups', {}))).host_groups ||
      [],
  });
}

/** GET /api/ssh/grants' grants. */
export function useGrants(opts: ReadOptions = {}) {
  return useQuery({
    enabled: opts.enabled ?? true,
    queryKey: ['ssh', 'grants'],
    queryFn: async (): Promise<SSHGrantView[]> =>
      (await unwrap<{ grants: SSHGrantView[] }>(await api.GET('/api/ssh/grants', {}))).grants || [],
  });
}

/** GET /api/ssh/certificates[?user=]: one person's, or everyone's when user is ''. */
export function useCertificates(user: string) {
  return useQuery({
    queryKey: ['ssh', 'certs', user],
    queryFn: async () =>
      unwrap<SSHCertificatesView>(
        await api.GET('/api/ssh/certificates', user ? { params: { query: { user } } } : {})
      ),
  });
}

/** GET /api/vpn/devices: every person's devices on every provider. */
export function useVPNDevices(opts: ReadOptions = {}) {
  return useQuery({
    enabled: opts.enabled ?? true,
    queryKey: ['vpn', 'devices'],
    queryFn: async (): Promise<HostDeviceView[]> =>
      (await unwrap<HostDeviceView[]>(await api.GET('/api/vpn/devices', {}))) || [],
  });
}

const NO_NAMES: string[] = [];

/**
 * The usernames of GET /api/directory, for the person fields' datalist:
 * read once (5 min staleTime); a failed read gives [] and the fields stay
 * free text.
 */
export function useDirectoryUsernames(): string[] {
  const { data } = useQuery({
    queryKey: ['directory', 'usernames'],
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<string[]> => {
      try {
        const d = await unwrap<{ users?: { username: string }[] }>(await api.GET('/api/directory', {}));
        return (d?.users || []).map((u) => u.username).filter(Boolean);
      } catch {
        return [];
      }
    },
  });
  return data || NO_NAMES;
}

/**
 * GET /api/directory/users/{user}/signin/history, newest first, a page of
 * HISTORY_PAGE at a time; the next page passes `next` back as `before`,
 * as it came. A name outside USER_RE is never asked.
 */
export function useSignInHistory(user: string) {
  return useInfiniteQuery({
    queryKey: ['signins', user],
    enabled: USER_RE.test(user || ''),
    initialPageParam: '',
    queryFn: async ({ pageParam }: { pageParam: string }) =>
      unwrap<HistoryPage>(
        await api.GET('/api/directory/users/{username}/signin/history', {
          params: {
            path: { username: user },
            query: pageParam ? { limit: HISTORY_PAGE, before: pageParam } : { limit: HISTORY_PAGE },
          },
        })
      ),
    getNextPageParam: (last: HistoryPage) => last.next || undefined,
  });
}

/** After any SSH write, done or failed: every ['ssh', …] read again. */
export function invalidateSSH(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ queryKey: SSH_KEY });
}
