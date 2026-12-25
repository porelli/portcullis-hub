'use client';

/**
 * Settings → Network's reads (Plan 7b Task 5): the domains (with the
 * domains service's 503 last known list), the DNS providers' credential
 * fields, each domain's DNS plan and the main one, the local networks and
 * their debounced per-line check. Each card reads on mount and after each
 * write; nothing polls (no refetchInterval, and the app's QueryClient
 * never refetches on focus).
 *
 * No credential ever goes through here: the add and token sheets call
 * api.POST from their own handlers (creds.ts).
 */
import * as React from 'react';
import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query';
import {
  api,
  unwrap,
  type DNSPlan,
  type DNSProvider,
  type DomainView,
  type DomainsUnavailable,
  type LocalNetNote,
  type LocalNetworksView,
} from '@portcullis/api';
import { invalidateSettingsCounts } from '../attention';

/**
 * The domains list. It sits under ['domains'] (so invalidating ['domains']
 * reaches it) but not at ['domains'] itself: the instance page's useDomains
 * caches a plain DomainView[] there, and one key can't hold two shapes.
 */
export const DOMAINS_KEY = ['domains', '@list'] as const;
export const DNS_PROVIDERS_KEY = ['domains', 'providers'] as const;
export const LOCAL_NETWORKS_KEY = ['local-networks'] as const;

/** GET /api/domains as the card shows it: on a 503, the last known list and the service's error. */
export type DomainsRead = { list: DomainView[]; problem?: string; disabled: boolean };

const isUnavailable = (b: unknown): b is DomainsUnavailable =>
  !!b && typeof b === 'object' && Array.isArray((b as DomainsUnavailable).domains);

/** GET /api/domains. A 503 with {error, disabled?, domains} resolves (never throws); any other failure is an error. */
export function useDomains() {
  return useQuery({
    queryKey: DOMAINS_KEY,
    queryFn: async (): Promise<DomainsRead> => {
      const r = await api.GET('/api/domains', {});
      if (r.response.status === 503 && isUnavailable(r.error)) {
        const b = r.error;
        return {
          list: b.domains,
          problem: typeof b.error === 'string' ? b.error : '',
          disabled: b.disabled === true,
        };
      }
      return { list: ((await unwrap<DomainView[] | null>(r)) ?? []) as DomainView[], disabled: false };
    },
  });
}

/** GET /api/domains/providers ({providers}): each provider's credential fields (never values); 5 minutes fresh. */
export function useDNSProviders() {
  return useQuery({
    queryKey: DNS_PROVIDERS_KEY,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const r = await unwrap<{ providers: DNSProvider[] | null } | null>(await api.GET('/api/domains/providers', {}));
      return (r && Array.isArray(r.providers) ? r.providers : []) as DNSProvider[];
    },
  });
}

/**
 * A domain's DNS plan (GET /api/domains/{name}/dns) or the main domain's
 * ('main': GET /api/dns/main). Bumping `refresh` (Check again, after a Fix)
 * reads a new key, and refresh > 0 sends ?refresh=1. The plan read before
 * stays shown (placeholderData) while the new key loads, so the panel and
 * focus stay put; isPlaceholderData tells writes to wait.
 */
export function useDNSPlan(name: string | 'main', refresh: number) {
  return useQuery({
    queryKey: ['dns', name, refresh],
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<DNSPlan> => {
      const query = refresh > 0 ? { refresh: '1' as const } : undefined;
      if (name === 'main') return unwrap<DNSPlan>(await api.GET('/api/dns/main', { params: { query } }));
      return unwrap<DNSPlan>(await api.GET('/api/domains/{name}/dns', { params: { path: { name }, query } }));
    },
  });
}

/** GET /api/settings/local-networks: the list, whether it is the default, and its notes. */
export function useLocalNetworks() {
  return useQuery({
    queryKey: LOCAL_NETWORKS_KEY,
    queryFn: async () => unwrap<LocalNetworksView>(await api.GET('/api/settings/local-networks', {})),
  });
}

/** The newest check's notes; `pending` until it answers; `error` when it was refused (403 while impersonating, 400). */
export type LocalNetsCheck = { notes: LocalNetNote[]; pending: boolean; error?: Error };

/** How long the text must stay unchanged before it is checked. */
export const CHECK_DEBOUNCE_MS = 300;

/**
 * POST /api/settings/local-networks/check, 300 ms after the lines last
 * changed. Each line is trimmed (nothing else is dropped: the server
 * judges), so a note's line matches what the textarea shows. Every check
 * takes a sequence number and only the newest one's answer is kept: an
 * older answer arriving late is dropped. A refusal gives no notes and its
 * error; it never throws. Not TanStack: nothing is cached or retried.
 */
export function useLocalNetsCheck(lines: string[], enabled = true): LocalNetsCheck {
  const key = JSON.stringify(lines.map((l) => String(l).trim()));
  const seq = React.useRef(0);
  // The newest answer and the lines it judged: pending while they differ.
  const [answer, setAnswer] = React.useState<{ key: string | null; notes: LocalNetNote[]; error?: Error }>({
    key: null,
    notes: [],
  });

  React.useEffect(() => {
    const mine = ++seq.current;
    if (!enabled) return;
    const networks = JSON.parse(key) as string[];
    const timer = setTimeout(() => {
      void (async () => {
        let notes: LocalNetNote[] = [];
        let error: Error | undefined;
        try {
          const r = await unwrap<{ notes: LocalNetNote[] | null }>(
            await api.POST('/api/settings/local-networks/check', { body: { networks } })
          );
          notes = (r && Array.isArray(r.notes) ? r.notes : []) as LocalNetNote[];
        } catch (e) {
          error = e instanceof Error ? e : new Error(String(e));
        }
        if (mine === seq.current) setAnswer({ key, notes, error });
      })();
    }, CHECK_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [key, enabled]);

  return React.useMemo(() => {
    if (!enabled) return { notes: [], pending: false };
    const out: LocalNetsCheck = { notes: answer.notes, pending: answer.key !== key };
    if (answer.error) out.error = answer.error;
    return out;
  }, [enabled, answer, key]);
}

/**
 * After a write on one DNS plan that the plan already reads again itself
 * (its refresh bump): everything invalidateNetwork reaches but the plans,
 * so the plan isn't read twice.
 */
export function invalidateNetworkButPlans(qc: QueryClient): Promise<void> {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ['domains'] }),
    qc.invalidateQueries({ queryKey: LOCAL_NETWORKS_KEY }),
    qc.invalidateQueries({ queryKey: ['vpn'] }),
    invalidateSettingsCounts(qc),
  ]).then(() => undefined);
}

/**
 * After any Network write: the domains (and providers), every DNS plan, the
 * local networks, the VPN view and 7.0's Settings counts.
 */
export function invalidateNetwork(qc: QueryClient): Promise<void> {
  return Promise.all([
    qc.invalidateQueries({ queryKey: ['domains'] }),
    qc.invalidateQueries({ queryKey: ['dns'] }),
    qc.invalidateQueries({ queryKey: LOCAL_NETWORKS_KEY }),
    qc.invalidateQueries({ queryKey: ['vpn'] }),
    invalidateSettingsCounts(qc),
  ]).then(() => undefined);
}
