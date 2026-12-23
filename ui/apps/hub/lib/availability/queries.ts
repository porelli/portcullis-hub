'use client';

/**
 * The availability route's calls (contract §20.6): the GET, read while the
 * tab is shown (no poll, as the old tab), and the PUT, whose N−1 refusal
 * resolves {refused} instead of throwing (a plain 409 Error still throws).
 */
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type AvailabilityBody, type AvailabilityRefusal, type AvailabilityView } from '@portcullis/api';
import { isRefusal } from './model';

export const availabilityKey = (id: string) => ['availability', id] as const;

export function useAvailability(id: string) {
  return useQuery({
    queryKey: availabilityKey(id),
    queryFn: async () =>
      unwrap<AvailabilityView>(await api.GET('/api/instances/{id}/availability', { params: { path: { id } } })),
  });
}

export type PutResult = { view: AvailabilityView; refused?: undefined } | { refused: AvailabilityRefusal; view?: undefined };

/** PUT body; a 409 {error, n_minus_1} is {refused}. */
export async function putAvailability(id: string, body: AvailabilityBody): Promise<PutResult> {
  const res = await api.PUT('/api/instances/{id}/availability', { params: { path: { id } }, body });
  if (res.response.status === 409 && isRefusal(res.error)) return { refused: res.error };
  return { view: await unwrap<AvailabilityView>(res) };
}
