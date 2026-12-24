import { describe, it, expect } from 'vitest';
import type { HostDeviceView, SSHGrantView, SSHHostView, SSHSettingsView } from '@portcullis/api';
import {
  ACCOUNT_WORDS,
  HOST_STATE,
  SECTIONS,
  SSH_SUBS,
  USER_RE,
  bundleText,
  grantRights,
  hostState,
  httpsURL,
  needsAttention,
  personHref,
  sectionOf,
  shortFP,
  sshHeaderStatus,
  subOf,
  vpnHeaderStatus,
  words,
} from '../lib/access/model';

function host(over: Partial<SSHHostView> = {}): SSHHostView {
  return {
    id: 'web-1',
    names: [],
    addrs: [],
    host_groups: [],
    managed: true,
    enrolled: true,
    removed: false,
    state: 'ready',
    serial: 14,
    applied: 14,
    findings: [],
    enrol_open: false,
    behind: false,
    accounts: [],
    notes: [],
    ...over,
  };
}

const settings = (over: Partial<SSHSettingsView> = {}): SSHSettingsView => ({
  enabled: true,
  default_ttl_hours: 8,
  user_cas: [],
  host_cas: [],
  user_ca_fp: '',
  host_ca_fp: '',
  problems: [],
  cli_client_ready: true,
  ...over,
});

function grant(over: Partial<SSHGrantView> = {}): SSHGrantView {
  return {
    id: 'g',
    group: 'devs',
    group_id: 1,
    host_group: 'web',
    accounts: ['{username}'],
    sudo: 'none',
    privileged: false,
    effective_ttl_hours: 8,
    ...over,
  };
}

function device(over: Partial<HostDeviceView> = {}): HostDeviceView {
  return {
    user: 'alice',
    id: 'd1',
    provider: 'builtin',
    provider_label: 'Built-in',
    name: 'Laptop',
    address: '10.8.0.2',
    last_seen: null,
    expires: null,
    online: false,
    managed: true,
    ...over,
  };
}

describe('access model', () => {
  it('section and sub fall back', () => {
    expect(SECTIONS).toEqual([
      ['ssh', 'SSH access'],
      ['vpn', 'VPN devices'],
      ['signins', 'Sign-in history'],
    ]);
    expect(SSH_SUBS.map(([k]) => k)).toEqual(['hosts', 'hostgroups', 'grants', 'access', 'certs']);
    expect(SSH_SUBS[3]).toEqual(['access', 'Access preview']);
    expect(sectionOf('vpn')).toBe('vpn');
    expect(sectionOf('signins')).toBe('signins');
    for (const bad of [null, undefined, '', 'nope', 'constructor', '__proto__']) {
      expect(sectionOf(bad)).toBe('ssh');
      expect(subOf(bad)).toBe('hosts');
    }
    expect(subOf('certs')).toBe('certs');
    expect(subOf('hostgroups')).toBe('hostgroups');
  });

  it('host states in words with their variants', () => {
    expect(HOST_STATE).toEqual({
      ready: { word: 'ok', variant: 'success' },
      problem: { word: 'problem', variant: 'danger' },
      stale: { word: 'stale', variant: 'warn' },
      'waiting for enrolment': { word: 'not enrolled', variant: 'warn' },
      removed: { word: 'removal pending', variant: 'secondary' },
      unmanaged: { word: 'unmanaged', variant: 'secondary' },
    });
    expect(hostState('ready')).toEqual({ word: 'ok', variant: 'success' });
    expect(hostState('rebooting')).toEqual({ word: 'rebooting', variant: 'secondary' });
    expect(hostState('constructor')).toEqual({ word: 'constructor', variant: 'secondary' });
    const states = ['ready', 'problem', 'stale', 'waiting for enrolment', 'removed', 'unmanaged'] as const;
    expect(states.filter((s) => needsAttention(host({ state: s })))).toEqual([
      'problem',
      'stale',
      'waiting for enrolment',
    ]);
  });

  it('bundle and header status words', () => {
    expect(bundleText(host())).toBe('14 / 14');
    expect(bundleText(host({ applied: 12, behind: true }))).toBe('12 / 14 behind');
    expect(bundleText(host({ managed: false, state: 'unmanaged' }))).toBe('—');
    const six = [
      host(),
      host({ state: 'stale' }),
      host({ state: 'problem' }),
      host(),
      host({ state: 'unmanaged', managed: false }),
      host({ state: 'removed' }),
    ];
    expect(sshHeaderStatus(settings(), six)).toBe(
      'SSH access is on · 6 hosts, 2 need attention · certificates last 8 h by default'
    );
    expect(sshHeaderStatus(settings({ default_ttl_hours: 4 }), [host(), host()])).toBe(
      'SSH access is on · 2 hosts · certificates last 4 h by default'
    );
    expect(sshHeaderStatus(settings(), [host({ state: 'stale' })])).toBe(
      'SSH access is on · 1 host, 1 needs attention · certificates last 8 h by default'
    );
    expect(sshHeaderStatus(settings(), [])).toBe('SSH access is on · no hosts yet');
    expect(sshHeaderStatus(settings({ enabled: false }), six)).toBe('SSH access is off');
    expect(sshHeaderStatus(undefined, undefined)).toBe('');
  });

  it('grant rights, account words and short fingerprints', () => {
    expect(ACCOUNT_WORDS('{username}')).toBe('own account');
    expect(ACCOUNT_WORDS('deploy')).toBe('deploy');
    expect(grantRights(grant({ sudo: 'full', ttl_hours: 2, effective_ttl_hours: 2 }))).toBe(
      'own account · sudo · 2 h'
    );
    expect(grantRights(grant({ accounts: ['root'], ttl_hours: 1, effective_ttl_hours: 1, agent_forwarding: true }))).toBe(
      'root · 1 h · forwarding: agent'
    );
    expect(grantRights(grant({ accounts: ['{username}', 'builder'], port_forwarding: true }))).toBe(
      'own account, builder · 8 h (default) · forwarding: ports'
    );
    expect(grantRights(grant({ port_forwarding: true, agent_forwarding: true, ttl_hours: 3, effective_ttl_hours: 3 }))).toBe(
      'own account · 3 h · forwarding: ports, agent'
    );
    expect(words(' a, b  c,,d\n')).toEqual(['a', 'b', 'c', 'd']);
    expect(words('')).toEqual([]);
    expect(words(undefined)).toEqual([]);
    expect(shortFP('SHA256:Ke77abcdefghijklmnopu3Ld')).toBe('SHA256:Ke77…u3Ld');
    expect(shortFP('SHA256:abcdefgh')).toBe('SHA256:abcdefgh');
    expect(shortFP('')).toBe('');
    expect(USER_RE.test('alice.b_c-1')).toBe(true);
    expect(USER_RE.test('Alice!')).toBe(false);
    expect(USER_RE.test('a'.repeat(65))).toBe(false);
  });

  it('https download only', () => {
    expect(httpsURL('https://example.org/portcullis-ssh')).toBe('https://example.org/portcullis-ssh');
    for (const bad of ['javascript:alert(1)', 'http://x', 'not a url', '', 'data:text/html,x']) {
      expect(httpsURL(bad)).toBe('');
    }
    expect(httpsURL(undefined)).toBe('');
  });

  it('vpn header status and person links', () => {
    const list = [
      device({ online: true }),
      device({ online: true }),
      device({ online: true, provider: 'netbird', provider_label: 'NetBird' }),
      device(),
      device({ provider: 'netbird' }),
      device(),
    ];
    expect(vpnHeaderStatus(list)).toBe('6 devices on 2 providers · 3 online now');
    expect(vpnHeaderStatus([device()])).toBe('1 device on 1 provider · 0 online now');
    expect(vpnHeaderStatus([])).toBe('No devices yet');
    expect(personHref({ people_url: 'https://people.example.org/' }, 'a&b c')).toBe(
      'https://people.example.org/people/?name=a%26b%20c'
    );
    expect(personHref({ people_url: 'https://people.example.org' }, 'bob')).toBe(
      'https://people.example.org/people/?name=bob'
    );
  });
});
