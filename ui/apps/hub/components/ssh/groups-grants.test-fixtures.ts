/**
 * Plan 6 Task 8 test data: the Host groups and Grants mockup's four groups
 * and five grants (access-ssh-groups-grants.html). Port forwarding alone
 * is privileged on the server (ruling 2026-12-24), so lab-users is.
 */
import type { SSHGrantView, SSHHostGroupView } from '@portcullis/api';
import { hostGroup, sshGrant } from '../access/test-fixtures';
import { LAB_TRUST } from './test-helpers';

export function mockGroups4(): SSHHostGroupView[] {
  return [
    hostGroup({ id: 'all', label: 'Every host', builtin: true, hosts: ['web-1', 'web-2', 'db-1'], editable: { label: 'Every host', host_certs: true } }),
    hostGroup({
      id: 'web',
      label: 'Web servers',
      hosts: ['web-1', 'web-2'],
      // The server gives every group a trust command once user CAs exist.
      trust_command: 'curl -fsS https://hub.example.org/ssh/trust/web | sudo sh -s -- --host-group web',
      delegable: true,
      grants: 3,
      grant_ids: ['deployers', 'family-ssh', 'web-admins'],
      editable: { label: 'Web servers', delegable: true, host_certs: true },
    }),
    hostGroup({
      id: 'db',
      label: 'Databases',
      hosts: ['db-1'],
      trust_command: 'curl -fsS https://hub.example.org/ssh/trust/db | sudo sh -s -- --host-group db',
      source_cidrs: ['10.0.0.0/8'],
      vpn_only: true,
      grants: 1,
      grant_ids: ['db-admins'],
      editable: { label: 'Databases', source_cidrs: ['10.0.0.0/8'], vpn_only: true, host_certs: true },
    }),
    hostGroup({
      id: 'lab',
      label: 'Lab machines',
      hosts: ['build-1', 'nas', 'old-pi'],
      patterns: ['*.lab.example.org'],
      source_cidrs: ['192.0.2.0/24'],
      no_host_certs: true,
      host_certs: false,
      create_shared: true,
      grants: 1,
      grant_ids: ['lab-users'],
      hints: ['anna', 'bob', 'builder'],
      trust_command: LAB_TRUST,
      editable: {
        label: 'Lab machines',
        patterns: ['*.lab.example.org'],
        source_cidrs: ['192.0.2.0/24'],
        create_shared: true,
        host_certs: false,
      },
    }),
  ];
}

export function mockGrants(): SSHGrantView[] {
  return [
    sshGrant({ id: 'family-ssh', group: 'family-ssh', host_group: 'web', ttl_hours: 8, effective_ttl_hours: 8 }),
    sshGrant({ id: 'deployers', group: 'deployers', host_group: 'web', accounts: ['deploy'], ttl_hours: 4, effective_ttl_hours: 4 }),
    sshGrant({
      id: 'web-admins',
      group: 'web-admins',
      host_group: 'web',
      sudo: 'full',
      ttl_hours: 2,
      effective_ttl_hours: 2,
      privileged: true,
      why: 'full sudo',
    }),
    sshGrant({
      id: 'admins-root',
      group: 'admins-root',
      host_group: 'all',
      accounts: ['root'],
      ttl_hours: 1,
      effective_ttl_hours: 1,
      agent_forwarding: true,
      privileged: true,
      why: 'root account, agent forwarding',
    }),
    sshGrant({
      id: 'lab-users',
      group: 'lab-users',
      host_group: 'lab',
      accounts: ['{username}', 'builder'],
      effective_ttl_hours: 8,
      port_forwarding: true,
      privileged: true,
      why: 'port forwarding',
    }),
  ];
}
