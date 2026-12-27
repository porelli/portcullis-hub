'use client';

/**
 * My apps' reads: GET /api/me/apps (['me-apps']) and GET /api/me/ai
 * (['me-ai']), both staleTime 0 and never polled (the old tab didn't
 * poll); refetched on Refresh and after each write. A newer read cancels
 * an older one in flight, so only the newest answer draws.
 */
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type MyAIView, type MyAppsView } from '@portcullis/api';

export const ME_APPS_KEY = ['me-apps'] as const;
export const ME_AI_KEY = ['me-ai'] as const;

export function useMyApps() {
  return useQuery({
    queryKey: ME_APPS_KEY,
    queryFn: async ({ signal }) => unwrap<MyAppsView>(await api.GET('/api/me/apps', { signal })),
    staleTime: 0,
    retry: false,
    // Never on focus: coming back from the Keychain must not drop a shown password.
    refetchOnWindowFocus: false,
  });
}

export function useMyAI(enabled = true) {
  return useQuery({
    queryKey: ME_AI_KEY,
    queryFn: async ({ signal }) => unwrap<MyAIView>(await api.GET('/api/me/ai', { signal })),
    staleTime: 0,
    retry: false,
    // Never on focus: coming back from the Keychain must not drop a shown password.
    refetchOnWindowFocus: false,
    enabled,
  });
}

/** The Hub's text of a refusal, without a final period (a sentence follows it). */
export function refusalText(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err ?? '');
  return m.trim().replace(/\.$/, '');
}
