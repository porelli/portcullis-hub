/**
 * The Certificates mockup's data (access-ssh-certs.html): four issued
 * certificates (plus anna's first key again on db, so the selection has a
 * duplicate fingerprint to dedupe), two revoked keys and one fingerprint
 * the Hub never saw.
 */
import type { IssuedRecord, SSHCertificatesView, SSHRevokedView } from '@portcullis/api';

export const FP_Q8 = 'SHA256:q8XbN3vR1mT6yW0aLs4Hd9JkP2cE5uGf7iOz8x7fK2';
export const FP_LD = 'SHA256:Ld0cV7bQ2nM5xZ8wRt1Ys4Ug6Ih3Jk9Pl0OepQ1z';
export const FP_M3 = 'SHA256:m3TtA9sD2fG5hJ8kL1zX4cV7bN0mQ3wE6rT9y9wAa';
export const FP_HN = 'SHA256:Hn2eR5tY8uI1oP4aS7dF0gH3jK6lZ9xC2vB5nMcC0d';
export const FP_ZZ = 'SHA256:Zz91kT0qWb4mE7sLx2Ncr8YvJ5hDf3Ug6Pa0Pq';
export const FP_KE = 'SHA256:Ke77pL3mN6bV9cX2zA5sD8fG1hJ4kQ7wE0rTyu3Ld';

function issued(over: Partial<IssuedRecord>): IssuedRecord {
  return {
    time: '2026-12-22T11:40:00Z',
    user: 'anna',
    host_group: 'web',
    serial: '1',
    key_fp: FP_Q8,
    principals: ['anna'],
    valid_before: '2026-12-22T19:40:00Z',
    flow: 'pkce',
    addr: '198.51.100.23',
    ...over,
  };
}

export function mockIssued(): IssuedRecord[] {
  return [
    issued({ serial: '41', principals: ['anna', 'deploy'], own: true }),
    issued({
      serial: '40',
      time: '2026-12-22T11:02:00Z',
      key_fp: FP_LD,
      valid_before: '2026-12-22T19:02:00Z',
      flow: 'device',
      addr: '10.8.0.4',
    }),
    issued({
      serial: '39',
      time: '2026-12-22T10:30:00Z',
      host_group: 'db',
      valid_before: '2026-12-22T18:30:00Z',
      own: true,
    }),
    issued({
      serial: '38',
      time: '2026-12-22T09:12:00Z',
      user: 'bob',
      key_fp: FP_M3,
      principals: ['bob'],
      valid_before: '2026-12-22T17:12:00Z',
      addr: '192.0.2.44',
    }),
    issued({
      serial: '37',
      time: '2026-12-22T05:02:00Z',
      user: 'admin',
      host_group: 'all',
      key_fp: FP_HN,
      principals: ['root'],
      valid_before: '2026-12-22T06:02:00Z',
      addr: '10.8.0.2',
    }),
  ];
}

export function mockRevoked(): SSHRevokedView[] {
  return [
    { fp: FP_ZZ, reason: 'lost laptop', actor: 'anna', added: '2026-12-18T10:20:00Z', until: '2026-12-25T10:20:00Z' },
    { fp: FP_KE, reason: 'grant deleted', actor: 'admin@example.org', added: '2026-12-20T14:05:00Z', no_key: true },
  ];
}

export function mockCerts(over: Partial<SSHCertificatesView> = {}): SSHCertificatesView {
  return { issued: mockIssued(), revoked: mockRevoked(), incomplete: [FP_KE], host_keys: [], ...over };
}
