/**
 * Plan 5 Task 12: the Usage page's fixture, as usage.html's By app and By
 * container frames draw it: seven apps (a limit near, over 80 % and over
 * 90 %; no limit; a failed setup job with a lower bound; one not
 * measured; one stopped), an unknown project and core, on a fixed clock.
 */
import type { InstanceUsage, UsageView } from '@portcullis/api';
import { ctr, sample } from './usage';

export const PAGE_NOW = new Date('2026-12-22T12:00:00Z');
export const GiB = 1024 ** 3;
export const MiB = 1024 ** 2;
export const KiB = 1024;

/** A usage group (InstanceUsage is the API's UsageGroup). */
type G = InstanceUsage;

function group(instance: string, name: string, o: Partial<G> = {}): G {
  return {
    instance,
    template: instance.split('-')[0]!,
    name,
    status: 'running',
    server: 'primary',
    jobs_done: 0,
    jobs_failed: 0,
    totals: sample(),
    partial: false,
    containers: [],
    ...o,
  };
}

const lim = (mem: number, cpu: number | null, pids: number) => ({ mem_bytes: mem, cpu_cores: cpu, pids });

/** A fresh copy of the page's usage view (tests mutate their own). */
export function pageView(o: Partial<UsageView> = {}): UsageView {
  const v: UsageView = {
    sampled_at: new Date(PAGE_NOW.getTime() - 8000).toISOString(),
    interval_s: 15,
    stale: false,
    window: 'last',
    engine: { runtime: 'docker', verified: true },
    hosts: {
      primary: {
        name: 'hub-1',
        cpus: 8,
        memory_bytes: 31.3 * GiB,
        disk_free_bytes: 400 * GiB,
        cpu_used_cores: 1.8,
        mem_used_bytes: 16 * GiB,
        blk_read_bps: 0,
        blk_write_bps: 0,
      },
    },
    apps: [
      group('nextcloud-family', 'Nextcloud · Family', {
        jobs_done: 3,
        totals: sample({
          cpu_cores: 0.62,
          mem_bytes: 2.6 * GiB,
          mem_limit_bytes: 4 * GiB,
          net_rx_bps: 1.2 * MiB,
          net_tx_bps: 610 * KiB,
          blk_read_bps: 1.1 * MiB,
          blk_write_bps: 980 * KiB,
          pids: 143,
          pids_limit: 2048,
        }),
        containers: [
          ctr('app', 0.41, 1.4 * GiB, {
            id12: '3f9a1c0d2e7b',
            sample: sample({ cpu_cores: 0.41, mem_bytes: 1.4 * GiB, mem_limit_bytes: 2 * GiB, cpu_limit_cores: 4, pids: 96, pids_limit: 1024 }),
            limits: lim(2 * GiB, 4, 1024),
          }),
          ctr('db', 0.18, 1.1 * GiB, {
            sample: sample({ cpu_cores: 0.18, mem_bytes: 1.1 * GiB, mem_limit_bytes: 2 * GiB, pids: 41, pids_limit: 512 }),
            limits: lim(2 * GiB, null, 512),
          }),
          ctr('setup', 0, 0, { number: 3, helper: true, state: 'exited', job: true, job_state: 'done', limits: lim(0, null, 0) }),
        ],
      }),
      group('immich', 'Immich', {
        totals: sample({ cpu_cores: 0.48, mem_bytes: 5 * GiB, mem_limit_bytes: 6 * GiB, net_rx_bps: 410 * KiB, net_tx_bps: 220 * KiB, pids: 212, pids_limit: 4096 }),
        containers: [
          ctr('immich-server', 0.31, 1.4 * GiB, {
            id12: '81bb0e4a77c2',
            sample: sample({ cpu_cores: 0.31, mem_bytes: 1.4 * GiB, mem_limit_bytes: 2 * GiB }),
            limits: lim(2 * GiB, 2, 2048),
          }),
          ctr('immich-machine-learning', 0.14, 3.1 * GiB, {
            id12: 'c0de1e55aa10',
            oom_killed: true,
            sample: sample({ cpu_cores: 0.14, mem_bytes: 3.1 * GiB, mem_limit_bytes: 4 * GiB }),
            limits: lim(4 * GiB, null, 1024),
          }),
        ],
      }),
      group('jellyfin', 'Jellyfin', {
        totals: sample({ cpu_cores: 0.09, mem_bytes: 1.4 * GiB, mem_limit_bytes: 0, net_rx_bps: 30 * KiB, net_tx_bps: 4.2 * MiB, pids: 38 }),
        containers: [ctr('jellyfin', 0.09, 1.4 * GiB, { limits: lim(0, null, 0) })],
      }),
      group('paperless', 'Paperless', {
        status: 'job_failed',
        why: 'migrate.1 exited 1',
        partial: true,
        totals: sample({ cpu_cores: 0.05, mem_bytes: 610 * MiB, mem_limit_bytes: 2 * GiB, net_rx_bps: 2 * KiB, net_tx_bps: 1 * KiB, pids: 22 }),
        containers: [
          ctr('migrate', 0, 0, { state: 'exited', job: true, job_state: 'failed', error: 'exited 1', limits: lim(0, null, 0) }),
        ],
      }),
      group('vaultwarden', 'Vaultwarden', {
        totals: sample({ cpu_cores: 0.01, mem_bytes: 950 * MiB, mem_limit_bytes: 1 * GiB }),
        containers: [ctr('vaultwarden', 0.01, 950 * MiB, { limits: lim(1 * GiB, null, 0) })],
      }),
      group('gitea', 'Gitea', {
        status: 'not_measured',
        why: "the engine didn't answer for this project",
        containers: [],
      }),
      group('wiki', 'Wiki', { status: 'stopped', containers: [ctr('wiki', 0, 0, { state: 'exited', limits: lim(0, null, 0) })] }),
    ],
    unknown_projects: [
      group('', 'old-wordpress', {
        template: '',
        totals: sample({ cpu_cores: 0.02, mem_bytes: 180 * MiB, mem_limit_bytes: 0, pids: 9 }),
        containers: [ctr('wordpress', 0.02, 180 * MiB, { limits: lim(0, null, 0) })],
      }),
    ],
    core: group('core', 'Core', {
      template: '',
      totals: sample({ cpu_cores: 0.31, mem_bytes: 3.4 * GiB, mem_limit_bytes: 0, pids: 412 }),
      containers: [ctr('hub', 0.2, 1 * GiB, { limits: lim(0, null, 0) }), ctr('keycloak', 0.11, 2.4 * GiB, { limits: lim(0, null, 0) })],
    }),
    not_shown: 3,
    over_limit: 0,
    metrics_scraped: true,
    ...o,
  };
  return JSON.parse(JSON.stringify(v)) as UsageView;
}
