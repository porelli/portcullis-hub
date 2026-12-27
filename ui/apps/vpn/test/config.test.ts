import { describe, it, expect } from 'vitest';
import { configText, confFilename, type VPNDeviceConfig } from '../lib/config';

// The contract's VPNDeviceConfig example (§5.1).
const CFG: VPNDeviceConfig = {
  address: '10.213.0.5',
  server_public_key: 'U2VydmVyUHVibGljS2V5U2VydmVyUHVibGljS2V5MDA=',
  endpoint: 'portcullis.example.com:51820',
  allowed_ips: '10.213.0.1/32',
  dns: '10.213.0.1',
  mtu: 1280,
};

describe('configText', () => {
  it('the old config text', () => {
    expect(configText(CFG, 'K')).toBe(
      '[Interface]\nPrivateKey = K\nAddress = 10.213.0.5/32\nDNS = 10.213.0.1\nMTU = 1280\n\n' +
        '[Peer]\nPublicKey = U2VydmVyUHVibGljS2V5U2VydmVyUHVibGljS2V5MDA=\nAllowedIPs = 10.213.0.1/32\n' +
        'Endpoint = portcullis.example.com:51820\nPersistentKeepalive = 25\n'
    );
  });
});

describe('confFilename', () => {
  it('filenames', () => {
    expect(confFilename('bob laptop/../x')).toBe('bob_laptop_.._x.conf');
    expect(confFilename('bob-phone')).toBe('bob-phone.conf');
    expect(confFilename('')).toBe('wireguard.conf');
    expect(confFilename('é')).toBe('_.conf');
    expect(confFilename('a'.repeat(80))).toBe('a'.repeat(64) + '.conf');
  });
});
