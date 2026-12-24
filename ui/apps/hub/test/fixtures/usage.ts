/**
 * The Usage tab's fixtures: nextcloud-family as instance-tabs.html's Usage
 * frames draw it (four containers, six storage items), on a fixed clock.
 */
import type { InstanceUsage } from '@portcullis/api';
import type { StorageItem, UsageContainer, UsageHost, UsageSample } from '../../lib/usage/instance';
import { FAMILY } from './instance';

export const USAGE_NOW = new Date('2026-12-22T10:00:00Z');
const GiB = 1024 ** 3;
const MiB = 1024 ** 2;
const TiB = 1024 ** 4;

/** n hours before USAGE_NOW, as the API's RFC 3339. */
export const hoursAgo = (n: number) => new Date(USAGE_NOW.getTime() - n * 3600_000).toISOString();

export function sample(o: Partial<UsageSample> = {}): UsageSample {
  return {
    cpu_cores: null,
    mem_bytes: null,
    mem_limit_bytes: null,
    cpu_limit_cores: null,
    pids: null,
    pids_limit: null,
    net_rx_bps: null,
    net_tx_bps: null,
    blk_read_bps: null,
    blk_write_bps: null,
    ...o,
  };
}

export function ctr(service: string, cpu: number, mem: number, o: Partial<UsageContainer> = {}): UsageContainer {
  return {
    id12: service.padEnd(12, '0'),
    service,
    number: 1,
    state: 'running',
    sample: sample({ cpu_cores: cpu, mem_bytes: mem, mem_limit_bytes: 0 }),
    limits: {} as UsageContainer['limits'],
    oom_killed: false,
    restarts: 0,
    ...o,
  };
}

export function item(kind: string, target: string, bytes: number | null, o: Partial<StorageItem> = {}): StorageItem {
  return {
    target,
    kind,
    owner: FAMILY,
    alloc_bytes: bytes,
    apparent_bytes: bytes,
    partial: false,
    partial_reason: '',
    in_total: true,
    measured_at: hoursAgo(3),
    duration_ms: 1200,
    why: o.error?.replace(/^(not measured:? ?)+/, ''),
    ...o,
  };
}

export const familyHost: UsageHost = {
  name: 'primary',
  cpus: 4,
  memory_bytes: 16 * GiB,
  disk_free_bytes: 400 * GiB,
  cpu_used_cores: 1,
  mem_used_bytes: 6 * GiB,
  blk_read_bps: 0,
  blk_write_bps: 0,
};

export const familyItems: StorageItem[] = [
  item('volume', 'pc-nextcloud-family_data', 201 * GiB),
  item('volume', 'pc-nextcloud-family_db', 11.8 * GiB),
  item('folder', '/srv/photos', 1.2 * TiB, { partial: true, partial_reason: 'time', in_total: false }),
  item('layer', 'app', 412 * MiB),
  item('image', 'nextcloud:30-apache', 1.3 * GiB, { in_total: false }),
  item('hub_files', '/srv/portcullis/apps/nextcloud-family', null, { in_total: false, measured_at: null }),
];

export const familyUsage: InstanceUsage = {
  instance: FAMILY,
  template: 'nextcloud',
  name: 'Nextcloud · Family',
  status: 'running',
  server: 'primary',
  jobs_done: 0,
  jobs_failed: 0,
  // 7 % of 4 cores; 1.9 GiB of a 2.3 GiB limit (82 %).
  totals: sample({ cpu_cores: 0.28, mem_bytes: 1.89 * GiB, mem_limit_bytes: 2.3 * GiB }),
  partial: false,
  containers: [
    ctr('app', 0.164, 820 * MiB),
    ctr('db', 0.072, 610 * MiB),
    ctr('office', 0.036, 402 * MiB),
    ctr('redis', 0.008, 41 * MiB),
  ],
  storage: {
    instance: FAMILY,
    name: 'Nextcloud · Family',
    server: 'primary',
    items: familyItems,
    total_alloc_bytes: 201 * GiB + 11.8 * GiB + 412 * MiB,
    partial: false,
  },
};
