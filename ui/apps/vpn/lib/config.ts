/**
 * The device's WireGuard configuration text, built in the page from the
 * Hub's server half (VPNDeviceConfig: never a private key) and the private
 * key made here: the old vpn.js configText, line for line.
 */
import type { VPNDeviceConfig } from '@portcullis/api';

export type { VPNDeviceConfig };

export function configText(cfg: VPNDeviceConfig, privateKey: string): string {
  return (
    '[Interface]\n' +
    'PrivateKey = ' +
    privateKey +
    '\n' +
    'Address = ' +
    cfg.address +
    '/32\n' +
    'DNS = ' +
    cfg.dns +
    '\n' +
    'MTU = ' +
    cfg.mtu +
    '\n\n' +
    '[Peer]\n' +
    'PublicKey = ' +
    cfg.server_public_key +
    '\n' +
    'AllowedIPs = ' +
    cfg.allowed_ips +
    '\n' +
    'Endpoint = ' +
    cfg.endpoint +
    '\n' +
    'PersistentKeepalive = 25\n'
  );
}

/** The download's file name: [A-Za-z0-9._-] kept, anything else "_", at most 64, then ".conf". */
export function confFilename(deviceName: string): string {
  const base = deviceName.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64);
  return (base || 'wireguard') + '.conf';
}
