/** The Who can reach web-1 mockup's rows (access-ssh-hosts.html). */
import type { AccessRow } from '@portcullis/api';

export const ACCESS_ROWS: AccessRow[] = [
  { person: 'anna', account: 'anna', host: 'web-1', root: false, sudo: true, via: ['grant web-admins'], until: '2026-12-22T19:40:00Z', status: 'ok' },
  { person: 'anna', account: 'deploy', host: 'web-1', root: false, sudo: false, via: ['grant deployers'], until: '2026-12-22T19:40:00Z', status: 'ok' },
  { person: 'bob', account: 'bob', host: 'web-1', root: false, sudo: false, via: ['grant family-ssh'], status: 'no certificate yet' },
  { person: 'carla', account: 'carla', host: 'web-1', root: false, sudo: false, via: ['grant family-ssh'], status: 'needs a stronger sign-in' },
  { person: 'admin', account: 'root', host: 'web-1', root: true, sudo: true, via: ['grant admins-root'], until: '2026-12-22T13:02:00Z', status: 'ok' },
];
