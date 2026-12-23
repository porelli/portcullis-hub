import { describe, it, expect } from 'vitest';
import type { Bypass } from '@portcullis/api';
import { TIER_WORDS, tierWords, bypassPathText, bypassLabel, bypassDetails } from '../lib/apps/bypass';
import { immichBypass, sambaBypass, vaultwardenBypass } from './fixtures/apps';

const b = (o: Partial<Bypass> & { kind: Bypass['kind'] }): Bypass => ({ hosts: [], paths: [], tier: '', reason: '', ...o });

describe('tierWords', () => {
  it('keeps the old table', () => {
    expect(TIER_WORDS).toEqual({
      'protected@file': 'protected — a YubiKey certificate required',
      'protected-any@file': 'protected-any — a certificate required',
      default: 'default — a certificate if the browser has one',
      'public@file': 'public — no certificate asked',
    });
    expect(tierWords('odd@file')).toBe('odd@file');
    expect(tierWords('')).toBe('unknown');
  });
});

describe('bypassPathText', () => {
  it('words exact, prefix and static paths', () => {
    expect(bypassPathText({ path: '/health', match: 'exact' })).toBe('/health');
    expect(bypassPathText({ path: '/share//', match: 'prefix' })).toBe('/share/…');
    expect(bypassPathText({ path: '/assets/', match: 'static' })).toBe('/assets/… (static files)');
  });
});

// TestHubBypassBadgeWords
describe('bypass labels', () => {
  it("words each kind", () => {
    expect(bypassLabel(b({ kind: 'public_paths', paths: [{ path: '/share/', match: 'prefix' }] }))).toBe('Public path: /share/…');
    expect(bypassLabel(immichBypass)).toBe('Public paths: /share/… +1');
    expect(bypassLabel(b({ kind: 'public_paths' }))).toBe('Public path: none');
    expect(bypassLabel(sambaBypass)).toBe('Open on the VPN: whole host');
    expect(bypassLabel(b({ kind: 'open_host' }))).toBe('Open to the internet: whole host');
    expect(bypassLabel(vaultwardenBypass)).toBe('No certificate asked: public TLS');
    expect(
      bypassLabel(b({ kind: 'open_router', paths: [{ path: '/a', match: 'exact' }, { path: '/b', match: 'exact' }] }))
    ).toBe('Open to the internet: /a +1');
    expect(bypassLabel(b({ kind: 'open_router', rule: 'Host(`x`)', router: 'api' }))).toBe('Open to the internet: router api');
    expect(bypassLabel(b({ kind: 'open_router' }))).toBe('Open to the internet: whole host');
  });
});

describe('bypassDetails', () => {
  it('gives the host, paths, tier, why and note', () => {
    expect(bypassDetails(immichBypass)).toEqual({
      hostLabel: 'Host',
      host: 'photos.example.org',
      paths: ['/share/…', '/api/shared-link/…'],
      tier: 'default — a certificate if the browser has one',
      why: "Shared albums open without signing in (the app checks the link's key and password).",
      note: 'Family album links for grandparents',
    });
  });

  it('words what is missing like the old details', () => {
    const d = bypassDetails(b({ kind: 'open_router', rule: 'Host(`x`)', router: 'api', hosts: ['a.example.org', 'b.example.org'] }));
    expect(d.hostLabel).toBe('Hosts');
    expect(d.host).toBe('a.example.org, b.example.org');
    expect(d.paths).toEqual(['rule Host(`x`)']);
    expect(d.router).toBe('api');
    expect(d.tier).toBe('unknown');
    expect(d.note).toBeUndefined();
    expect(bypassDetails(b({ kind: 'open_host' }))).toMatchObject({ host: 'none yet', paths: ['the whole host'] });
  });
});
