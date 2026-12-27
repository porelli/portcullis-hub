'use client';

/**
 * The VPN page's reads and writes, all under /vpn/api/ (the off-VPN rule).
 *
 * Add and Renew answer the configuration's server half (VPNDeviceConfig).
 * It is never written into a query: the mutations have gcTime 0 and no
 * cache write, and the caller reads the result once from mutateAsync and
 * then calls reset() (so no mutation in the cache holds it either).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  api,
  unwrap,
  type ApiError,
  type VPNAddBody,
  type VPNDeviceConfig,
  type VPNDevicesPage,
  type VPNDeviceView,
  type VPNRenewBody,
} from '@portcullis/api';
import { VPN_SESSION_KEY } from './session';

export type { VPNDeviceView };
export type VPNDevicesView = VPNDevicesPage;

export const VPN_DEVICES_KEY = ['vpn', 'me'] as const;

export function useMyVPNDevices() {
  return useQuery({
    queryKey: VPN_DEVICES_KEY,
    queryFn: async () => unwrap<VPNDevicesView>(await api.GET('/vpn/api/devices')),
  });
}

function useInvalidateDevices() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: VPN_DEVICES_KEY });
}

// Add and Remove change the device count, so the session's vpn hint
// (can_add / why: device_limit) is read again with the list.
function useInvalidateDevicesAndHint() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: VPN_DEVICES_KEY });
    void qc.invalidateQueries({ queryKey: VPN_SESSION_KEY });
  };
}

export function useAddDevice() {
  const invalidate = useInvalidateDevicesAndHint();
  return useMutation<VPNDeviceConfig, ApiError, VPNAddBody>({
    mutationFn: async (body) => unwrap<VPNDeviceConfig>(await api.POST('/vpn/api/devices', { body })),
    gcTime: 0,
    onSettled: invalidate,
  });
}

export function useRenewDevice() {
  const invalidate = useInvalidateDevices();
  return useMutation<VPNDeviceConfig, ApiError, { id: string; body: VPNRenewBody }>({
    mutationFn: async ({ id, body }) =>
      unwrap<VPNDeviceConfig>(await api.POST('/vpn/api/devices/{id}/renew', { params: { path: { id } }, body })),
    gcTime: 0,
    onSettled: invalidate,
  });
}

export function useRenameDevice() {
  const invalidate = useInvalidateDevices();
  return useMutation<void, ApiError, { id: string; name: string }>({
    mutationFn: async ({ id, name }) =>
      unwrap<void>(await api.PUT('/vpn/api/devices/{id}', { params: { path: { id } }, body: { name } })),
    onSuccess: invalidate,
  });
}

export function useRemoveDevice() {
  const invalidate = useInvalidateDevicesAndHint();
  return useMutation<void, ApiError, string>({
    mutationFn: async (id) => unwrap<void>(await api.DELETE('/vpn/api/devices/{id}', { params: { path: { id } } })),
    onSuccess: invalidate,
  });
}
