'use client';

/**
 * Host care, the data hooks (contract §21.16):
 * - one server's status, every 60 s while the tab is visible;
 * - a settings save and a reboot request, each followed by a new read.
 */
import { useCallback } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from '@portcullis/api';
import { FreshAuthError, usePoll } from '@portcullis/ui';
import { useFreshThen, type FreshOptions } from '../access/fresh';
import type { HostCareSettingsInput, HostCareView, HostCareWhen } from './model';

export const HOSTCARE_POLL_MS = 60_000;
export const SIGN_IN_CANCELLED = 'Sign-in cancelled';
export const hostCareKey = (serverId: string) => ['hostcare', serverId] as const;
/** Every server's host-care read (a prefix of each hostCareKey). */
export const HOSTCARE_ALL_KEY = ['hostcare'] as const;

/** GET /api/servers/{id}/hostcare. */
export function useHostCare(serverId: string) {
  const read = useCallback(
    async () =>
      unwrap<HostCareView>(await api.GET('/api/servers/{id}/hostcare', { params: { path: { id: serverId } } })),
    [serverId]
  );
  return usePoll(hostCareKey(serverId), read, HOSTCARE_POLL_MS);
}

/**
 * PUT /api/servers/{id}/hostcare/settings. cluster (Kubernetes: the
 * settings are the cluster's, §21.16) refreshes every server's card, not
 * only this one's.
 */
export function useSaveHostSettings(serverId: string, cluster = false) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: HostCareSettingsInput) =>
      unwrap<{ seq: number }>(
        await api.PUT('/api/servers/{id}/hostcare/settings', { params: { path: { id: serverId } }, body })
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: cluster ? HOSTCARE_ALL_KEY : hostCareKey(serverId) }),
  });
}

/**
 * PUT /api/servers/{id}/hostcare/node {"enabled": false}: a Kubernetes
 * node's host care off (§21.16). There is no "on" (U2).
 */
export async function turnOffHostCare(serverId: string): Promise<void> {
  await unwrap<void>(
    await api.PUT('/api/servers/{id}/hostcare/node', { params: { path: { id: serverId } }, body: { enabled: false } })
  );
}

/**
 * POST /api/servers/{id}/hostcare/reboot, always with a fresh sign-in. Call
 * the returned function from the click itself: the sign-in popup opens before
 * any await (so this is no useMutation, which starts its function later).
 * A cancelled sign-in rejects with a FreshAuthError of reason 'cancelled'
 * and SIGN_IN_CANCELLED as its text.
 */
export function useRequestReboot(serverId: string) {
  const qc = useQueryClient();
  const freshThen = useFreshThen();
  return useCallback(
    (when: HostCareWhen, opts?: FreshOptions) =>
      freshThen(async (proof) => {
        const accepted = await unwrap<{ request_id: string }>(
          await api.POST('/api/servers/{id}/hostcare/reboot', {
            params: { path: { id: serverId } },
            body: { when, ...proof },
          })
        );
        await qc.invalidateQueries({ queryKey: hostCareKey(serverId) });
        return accepted;
      }, opts).catch((err: unknown) => {
        // The shared flow's cancel has no text: give the caller some to show.
        if (err instanceof FreshAuthError && err.reason === 'cancelled') {
          throw new FreshAuthError('cancelled', SIGN_IN_CANCELLED);
        }
        throw err;
      }),
    [freshThen, qc, serverId]
  );
}
