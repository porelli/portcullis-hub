import { describe, expect, it } from 'vitest';
import { vpnOnlyThrough, leftOutRows } from '../lib/vpn/model';
import type { VPNProviderView } from '@portcullis/api';

describe('vpnOnlyThrough', () => {
  it('returns apps that accept only this provider', () => {
    const reach = {
      app1: { mode: 'vpn' as const, via: ['provider-1'], public_links: false },
      app2: { mode: 'vpn' as const, via: ['*'], public_links: false },
      app3: { mode: 'vpn' as const, via: ['provider-1'], public_links: false },
      app4: { mode: 'internet' as const, via: [], public_links: false },
      app5: { mode: 'vpn' as const, via: ['provider-1', 'provider-2'], public_links: false },
    };
    expect(vpnOnlyThrough(reach, 'provider-1')).toEqual(['app1', 'app3']);
  });

  it('returns empty array when no apps use this provider exclusively', () => {
    const reach = {
      app1: { mode: 'vpn' as const, via: ['*'], public_links: false },
      app2: { mode: 'internet' as const, via: [], public_links: false },
    };
    expect(vpnOnlyThrough(reach, 'provider-1')).toEqual([]);
  });
});

describe('leftOutRows', () => {
  it('returns device and reason for problems', () => {
    const provider: VPNProviderView = {
      id: 'test-provider',
      label: 'Test Provider',
      source: 'hook',
      wired: true,
      stale: false,
      ranges: ['10.0.0.0/24'],
      devices: 10,
      online: 5,
      refreshed_at: '2026-12-23T10:00:00Z',
      last_error: '',
      compat: null,
      problems: [
        { id: 'device1', reason: 'its owner guest1 isn\'t in the VPN users group' },
        { id: 'device2', reason: 'no person matches its NetBird user' },
      ],
      dns_manual: false,
      dns_acked: false,
      dns_error: '',
      dns_records: [],
      static: [],
      refresh: '60s',
    };
    const rows = leftOutRows(provider);
    expect(rows).toEqual([
      { device: 'device1', reason: 'its owner guest1 isn\'t in the VPN users group' },
      { device: 'device2', reason: 'no person matches its NetBird user' },
    ]);
  });

  it('returns empty array when no problems', () => {
    const provider: VPNProviderView = {
      id: 'test-provider',
      label: 'Test Provider',
      source: 'hook',
      wired: true,
      stale: false,
      ranges: ['10.0.0.0/24'],
      devices: 10,
      online: 5,
      refreshed_at: null,
      last_error: '',
      compat: null,
      problems: [],
      dns_manual: false,
      dns_acked: false,
      dns_error: '',
      dns_records: [],
      static: [],
      refresh: '60s',
    };
    const rows = leftOutRows(provider);
    expect(rows).toEqual([]);
  });
});
