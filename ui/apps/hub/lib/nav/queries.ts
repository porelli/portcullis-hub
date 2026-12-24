'use client';

/**
 * The sidebar's counts (GET /api/nav-counts): the Backups and Doctor
 * states in one read, once per page load, with no interval. A write that
 * changes them invalidates ['nav-counts'].
 */
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type NavCounts } from '@portcullis/api';

export const NAV_COUNTS_KEY = ['nav-counts'] as const;

export function useNavCounts() {
  return useQuery({
    queryKey: NAV_COUNTS_KEY,
    queryFn: async () => unwrap<NavCounts>(await api.GET('/api/nav-counts', {})),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
