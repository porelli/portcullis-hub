/**
 * The AI tab's reads and writes (internal/httpapi/ai.go): the tab, the
 * PUT (200 InstanceAIResult, or 202 when an enabled instance's switch
 * runs in the background), revoke and dismiss.
 */
import { useQuery } from '@tanstack/react-query';
import {
  api,
  unwrap,
  type AIDismissBody,
  type AIProvidersResponse,
  type AIRevokeBody,
  type AsyncOp,
  type InstanceAIResult,
  type InstanceAIUpdate,
  type InstanceAIView,
} from '@portcullis/api';

export const aiKey = (id: string) => ['instance-ai', id] as const;

export function useInstanceAI(id: string) {
  return useQuery({
    queryKey: aiKey(id),
    queryFn: async () =>
      unwrap<InstanceAIView>(await api.GET('/api/instances/{id}/ai', { params: { path: { id } } })),
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useAIProviders(enabled: boolean) {
  return useQuery({
    queryKey: ['ai-providers'],
    queryFn: async () => (await unwrap<AIProvidersResponse>(await api.GET('/api/ai/providers'))).providers || [],
    enabled,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
}

export type PutResult = { kind: 'op'; op: AsyncOp } | { kind: 'done'; res: InstanceAIResult };

/**
 * PUT /api/instances/{id}/ai with exactly the body given: `{companions:
 * {<name>: {enabled, mode}}}` or `{providers}` (Go's InstanceAIUpdate
 * takes either alone; the generated type lists both).
 */
export async function putAI(
  id: string,
  body: { companions: InstanceAIUpdate['companions'] } | { providers: string[] }
): Promise<PutResult> {
  const r = await api.PUT('/api/instances/{id}/ai', {
    params: { path: { id } },
    body: body as InstanceAIUpdate,
  });
  const data = await unwrap<InstanceAIResult | AsyncOp>(r);
  if (r.response.status === 202 || (data && 'op_id' in data)) return { kind: 'op', op: data as AsyncOp };
  return { kind: 'done', res: data as InstanceAIResult };
}

/** POST …/ai/revoke: one person's credentials (user), or everyone's (user omitted). */
export async function revokeAI(id: string, companion: string, user: string): Promise<void> {
  const body: { companion: string; user?: string } = { companion };
  if (user) body.user = user;
  await unwrap(
    await api.POST('/api/instances/{id}/ai/revoke', { params: { path: { id } }, body: body as AIRevokeBody })
  );
}

/** POST …/ai/dismiss: one unmatched leaver of one companion. */
export async function dismissAI(id: string, companion: string, user: string): Promise<void> {
  const body: AIDismissBody = { user, companion };
  await unwrap(await api.POST('/api/instances/{id}/ai/dismiss', { params: { path: { id } }, body }));
}

/** The tab's view out of a PUT's answer (restarts and warnings are the save's, not the tab's). */
export function viewOf(res: InstanceAIResult): InstanceAIView {
  const { restarts: _r, warnings: _w, ...v } = res;
  return v;
}
