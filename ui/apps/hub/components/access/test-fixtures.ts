/**
 * Access page test fixtures: SSH settings, hosts, host groups, grants and
 * VPN devices with the fields the views always carry.
 */
import type { HostDeviceView, SSHGrantView, SSHHostGroupView, SSHHostView, SSHSettingsView } from '@portcullis/api';

export function sshSettings(over: Partial<SSHSettingsView> = {}): SSHSettingsView {
  return {
    enabled: true,
    default_ttl_hours: 8,
    user_cas: [],
    host_cas: [],
    user_ca_fp: '',
    host_ca_fp: '',
    problems: [],
    cli_client_ready: true,
    ...over,
  };
}

export function sshHost(over: Partial<SSHHostView> = {}): SSHHostView {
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

export function hostGroup(over: Partial<SSHHostGroupView> = {}): SSHHostGroupView {
  return {
    id: 'web',
    host_certs: true,
    hosts: [],
    names: [],
    grants: 0,
    hints: [],
    trust_command: '',
    builtin: false,
    editable: { host_certs: true },
    grant_ids: [],
    ...over,
  };
}

export function sshGrant(over: Partial<SSHGrantView> = {}): SSHGrantView {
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

export function vpnDevice(over: Partial<HostDeviceView> = {}): HostDeviceView {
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
