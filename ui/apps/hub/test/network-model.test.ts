import { describe, expect, it } from 'vitest';
import type { DNSPlanItem, DomainView, LocalNetworksView, VPNView } from '@portcullis/api';
import {
  JUMP,
  DOMAIN_STATE,
  SEVERITY,
  DNSSEC_STATE,
  domainState,
  severityVariant,
  dnssecState,
  mainFix,
  mainCommand,
  dsLine,
  networkStatus,
  relaxedWords,
  noteSeverity,
} from '../lib/hub-settings/network/model';

const item = (over: Partial<DNSPlanItem> = {}): DNSPlanItem => ({
  set: 'address',
  name: 'example.org',
  type: 'A',
  want: ['203.0.113.7'],
  live: null,
  status: 'missing',
  severity: 'problem',
  fix: 'auto',
  steps: null,
  can_fix: false,
  ...over,
});

const domain = (name: string, state = 'ready'): DomainView => ({
  name,
  provider: 'porkbun',
  records_ok: true,
  cert_not_after: null,
  last_error: '',
  state,
  caa_ok: true,
  dnssec: '',
});

const nets = (networks: string[]): LocalNetworksView => ({ networks, default: false, notes: [] });

const vpn = (over: Partial<VPNView> = {}): VPNView =>
  ({
    mode: 'apps',
    public_enrol: false,
    wg: { up: true, error: '' },
    builtin: { subnet: '10.8.0.0/24', port: 51820, devices: 6, online: 2 },
    providers: [],
    settings: {},
    failed_closed: [],
    reach: {},
    ...over,
  }) as VPNView;

describe('network model', () => {
  it('states, severities and DNSSEC words', () => {
    expect(JUMP).toEqual([
      ['domains', 'Domains'],
      ['localnets', 'Local networks'],
      ['vpn', 'VPN'],
    ]);

    expect(DOMAIN_STATE.ready).toEqual({ word: 'ready', variant: 'success' });
    expect(domainState('ready')).toEqual({ word: 'ready', variant: 'success' });
    expect(domainState('pending_dns')).toEqual({ word: 'pending_dns', variant: 'warn' });
    expect(domainState('error')).toEqual({ word: 'error', variant: 'warn' });

    expect(SEVERITY).toEqual({ ok: 'success', info: 'secondary', warning: 'warn', problem: 'danger' });
    expect(severityVariant('ok')).toBe('success');
    expect(severityVariant('info')).toBe('secondary');
    expect(severityVariant('warning')).toBe('warn');
    expect(severityVariant('problem')).toBe('danger');
    // The service sends severity unchecked: an unknown one is neutral, never a throw.
    expect(severityVariant('surprising' as never)).toBe('secondary');
    expect(severityVariant('__proto__' as never)).toBe('secondary');

    expect(DNSSEC_STATE.secure).toBe('success');
    expect(dnssecState('secure')).toEqual({ word: 'secure', variant: 'success' });
    expect(dnssecState('unsigned')).toEqual({ word: 'unsigned', variant: 'secondary' });
    expect(dnssecState('ds_missing')).toEqual({ word: 'ds_missing', variant: 'warn' });
    expect(dnssecState('unknown')).toEqual({ word: 'unknown', variant: 'warn' });
    expect(dnssecState('ds_mismatch')).toEqual({ word: 'ds_mismatch', variant: 'danger' });
    expect(dnssecState('bogus')).toEqual({ word: 'bogus', variant: 'danger' });
    expect(dnssecState('' as never)).toEqual({ word: 'not checked yet', variant: 'secondary' });
    expect(dnssecState('weird' as never)).toEqual({ word: 'weird', variant: 'secondary' });

    // Local-net notes: the note's own severity, whatever the code (R7: duplicate is bad).
    expect(noteSeverity({ index: 0, line: 'x', code: 'duplicate', severity: 'bad', text: 'listed twice' })).toBe('bad');
    expect(noteSeverity({ index: 0, line: 'x', code: 'broad', severity: 'warn', text: 'b' })).toBe('warn');
    expect(noteSeverity({ index: 0, line: 'x', code: 'broad', severity: 'odd' as never, text: 'b' })).toBe('bad');
  });

  it('main fix commands', () => {
    expect(mainFix(item())).toBe('On the server: ./portcullis dns setup');
    expect(mainFix(item({ set: 'caa', type: 'CAA' }))).toBe('On the server: ./portcullis dns setup');
    expect(mainFix(item({ set: 'mail', type: 'MX' }))).toBe('On the server: ./portcullis dns setup --only mail');
    expect(mainFix(item({ status: 'ok', severity: 'ok' }))).toBe('');
    expect(mainFix(item({ fix: 'none' }))).toBe('');
    expect(mainCommand('mail')).toBe('./portcullis dns setup --only mail');
    expect(mainCommand('dnssec')).toBe('./portcullis dns setup');
  });

  it('DS line', () => {
    expect(dsLine({ key_tag: 2371, algorithm: 13, digest_type: 2, digest: 'ABCDEF0123' })).toBe('2371 13 2 ABCDEF0123');
  });

  it('status line', () => {
    const three = [domain('team-a.example.org'), domain('team-b.example.org', 'pending_dns')];
    expect(networkStatus('example.org', three, nets(['a', 'b', 'c', 'd']), vpn())).toBe(
      'example.org and 2 added domains, 1 needs attention · 4 local networks · VPN: apps mode, built-in VPN up'
    );
    // 0 attention: the clause is dropped.
    expect(networkStatus('example.org', [domain('team-a.example.org')], nets(['a']), vpn())).toBe(
      'example.org and 1 added domain · 1 local network · VPN: apps mode, built-in VPN up'
    );
    // 2 attention.
    expect(
      networkStatus('example.org', [domain('a.example.org', 'x'), domain('b.example.org', 'y')], nets([]), vpn())
    ).toBe('example.org and 2 added domains, 2 need attention · no local networks · VPN: apps mode, built-in VPN up');
    // None added.
    expect(networkStatus('example.org', [], nets(['a', 'b']), vpn())).toBe(
      'example.org and no added domains · 2 local networks · VPN: apps mode, built-in VPN up'
    );
    // VPN down.
    expect(networkStatus('example.org', [], nets(['a', 'b']), vpn({ wg: { up: false, error: 'boom' } }))).toBe(
      'example.org and no added domains · 2 local networks · VPN: down'
    );
    // No built-in provider.
    expect(networkStatus('example.org', [], nets(['a', 'b']), vpn({ builtin: null }))).toBe(
      'example.org and no added domains · 2 local networks · VPN: apps mode'
    );
    // A failed part is left out.
    expect(networkStatus('example.org', undefined, nets(['a', 'b']), vpn())).toBe(
      '2 local networks · VPN: apps mode, built-in VPN up'
    );
    expect(networkStatus('example.org', three, undefined, undefined)).toBe(
      'example.org and 2 added domains, 1 needs attention'
    );
    expect(networkStatus('example.org', undefined, undefined, undefined)).toBeUndefined();
  });

  it('relaxed CAA words', () => {
    const short = (iso: string) => `S(${iso})`;
    expect(relaxedWords({ issuer: 'letsencrypt.org', relaxed: null }, short)).toBeNull();
    expect(
      relaxedWords({ issuer: 'letsencrypt.org', relaxed: { until: '2026-12-22T11:40:00Z', cause: 'account_switch' } }, short)
    ).toEqual({
      lead: 'Switching to the production CA account.',
      text:
        'CAA is relaxed to “letsencrypt.org, any account” until the old answers expire everywhere: earliest S(2026-12-22T11:40:00Z). ' +
        'Then the next ./portcullis up pins the new account again. Nothing to do here.',
    });
    expect(
      relaxedWords({ issuer: 'letsencrypt.org', relaxed: { until: '2026-12-22T11:40:00Z', cause: 'pin_removed' } }, short)
    ).toEqual({
      lead: '',
      text: "CAA is relaxed to “letsencrypt.org, any account” until the old pin's answers expire everywhere: earliest S(2026-12-22T11:40:00Z).",
    });
    // Unknown cause → the pin words; null until → the server's next check.
    expect(relaxedWords({ issuer: 'letsencrypt.org', relaxed: { until: null, cause: 'unknown' } }, short)).toEqual({
      lead: '',
      text: "CAA is relaxed to “letsencrypt.org, any account” until the server's next check.",
    });
    expect(
      relaxedWords({ issuer: 'letsencrypt.org', relaxed: { until: null, cause: 'something-new' as never } }, short)
    ).toEqual({
      lead: '',
      text: "CAA is relaxed to “letsencrypt.org, any account” until the server's next check.",
    });
    expect(relaxedWords({ issuer: 'letsencrypt.org', relaxed: { until: null, cause: 'account_switch' } }, short)).toEqual({
      lead: 'Switching to the production CA account.',
      text:
        "CAA is relaxed to “letsencrypt.org, any account” until the server's next check. " +
        'Then the next ./portcullis up pins the new account again. Nothing to do here.',
    });
  });
});
