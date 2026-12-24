/**
 * Plan 5 Task 10: the Share view's fixtures, ported verbatim from
 * internal/httpapi/webui_share_test.go (shareFixture) and
 * webui_share_disk_test.go (shareExtras). The API's own fields the old
 * client derived (DiskView.other_includes, DiskView.reclaim) are filled in
 * as the Hub's diskBreakdown writes them for each disk.
 */
import type { DiskView, StorageView, UsageView } from '@portcullis/api';

export const GiB = 1073741824;

/** A fresh copy of the usage view (tests mutate their own). */
export function view(): UsageView {
  return JSON.parse(
    JSON.stringify({
      window: 'last',
      hosts: {
        primary: { name: 'hub-1', cpus: 8, memory_bytes: 16 * GiB, cpu_used_cores: 3, mem_used_bytes: 8 * GiB, blk_read_bps: 1000, blk_write_bps: 1000 },
        w1: { name: 'worker <one>', cpus: 4, memory_bytes: 8 * GiB, cpu_used_cores: 1, mem_used_bytes: 2 * GiB, blk_read_bps: null, blk_write_bps: null },
      },
      apps: [
        {
          instance: 'a', name: 'Alpha <b>', server: 'primary', status: 'running',
          totals: { cpu_cores: 1, mem_bytes: 2 * GiB, net_rx_bps: 100, net_tx_bps: 50, blk_read_bps: 200, blk_write_bps: 100 },
          containers: [
            { service: 'web', number: 1, sample: { cpu_cores: 0.75, mem_bytes: 1.5 * GiB, net_rx_bps: 100, net_tx_bps: 50, blk_read_bps: 200, blk_write_bps: 100 } },
            {
              service: 'worker', number: 1, sample: { cpu_cores: 0.25, mem_bytes: 0.5 * GiB, net_rx_bps: null, net_tx_bps: null, blk_read_bps: 0, blk_write_bps: 0 },
              not_measured: { net_rx_bps: "not measured: the container uses the host's network", net_tx_bps: "not measured: the container uses the host's network" },
            },
          ],
        },
        {
          instance: 'b', name: 'Beta', server: 'primary', status: 'running',
          totals: { cpu_cores: 0.5, mem_bytes: 1 * GiB, net_rx_bps: 10, net_tx_bps: 10, blk_read_bps: 100, blk_write_bps: 0 }, containers: [],
        },
        {
          instance: 'c', name: 'Gamma', server: 'w1', status: 'running',
          totals: { cpu_cores: 0.5, mem_bytes: 1 * GiB, net_rx_bps: 5, net_tx_bps: 5, blk_read_bps: null, blk_write_bps: null }, containers: [],
        },
        {
          instance: 'n', name: 'Nil', server: 'primary', status: 'not_measured', why: 'w2 is unreachable',
          totals: { cpu_cores: null, mem_bytes: null, net_rx_bps: null, net_tx_bps: null, blk_read_bps: null, blk_write_bps: null }, containers: [],
        },
      ],
      core: { instance: 'core', name: 'Core', server: 'primary', totals: { cpu_cores: 0.5, mem_bytes: 1 * GiB, net_rx_bps: 10, net_tx_bps: 10, blk_read_bps: 100, blk_write_bps: 100 }, containers: [] },
    }),
  ) as UsageView;
}

const ENGINE_INCLUDES: DiskView['other_includes'] = ['system', 'container_logs', 'writable_layers', 'build_cache'];
const DOCKER_RECLAIM: DiskView['reclaim'] = [
  { cmd: 'docker image prune -a', what: 'unused_images' },
  { cmd: 'docker builder prune', what: 'build_cache' },
];

/** A fresh copy of the storage view. */
export function storage(): StorageView {
  return JSON.parse(
    JSON.stringify({
      disks: [
        { server: 'primary', dev: 7, device: '0:7', role: 'docker_data', path: '/var/lib/docker', total_bytes: 1000, free_bytes: 300, other_includes: ENGINE_INCLUDES, reclaim: DOCKER_RECLAIM },
        { server: 'primary', dev: 9, device: '0:9', role: 'folder_root', path: '/srv/media', total_bytes: 500, free_bytes: 400, other_includes: ['system'], reclaim: [] },
        { server: 'w1', dev: 7, device: '0:7', role: 'docker_data', total_bytes: 100, free_bytes: 50, other_includes: ENGINE_INCLUDES, reclaim: [] },
        { server: 'primary', dev: 2065, device: '8:17', role: 'other', path: '/mnt/data', total_bytes: 100, free_bytes: 100, other_includes: ['system'], reclaim: [] },
        { server: 'primary', dev: 2081, device: '8:33', role: 'agent_data', total_bytes: 100, free_bytes: 100, other_includes: ['system'], reclaim: [] },
      ],
      apps: [
        {
          instance: 'a', name: 'Alpha <b>', server: 'primary', items: [
            { kind: 'volume', target: 'a_data', dev: 7, alloc_bytes: 100, in_total: true, services: ['web.1'] },
            { kind: 'volume', target: 'a_shared', dev: 7, alloc_bytes: 50, in_total: true, services: ['web.1', 'worker.1'] },
            { kind: 'layer', target: 'web.1', alloc_bytes: 10, in_total: true },
            { kind: 'image', target: 'img:1', alloc_bytes: 200, in_total: false },
            { kind: 'folder', target: 'media', dev: 9, alloc_bytes: 80, in_total: false },
            { kind: 'hub_files', target: 'Hub-managed files', alloc_bytes: null, in_total: false },
          ],
        },
        {
          instance: 'b', name: 'Beta', server: 'primary', items: [
            { kind: 'volume', target: 'b_data', dev: 7, alloc_bytes: 40, in_total: true },
            { kind: 'image', target: 'img:1', alloc_bytes: 200, in_total: false },
            { kind: 'image', target: 'img:2', alloc_bytes: 30, in_total: false },
          ],
        },
        { instance: 'c', name: 'Gamma', server: 'w1', items: [{ kind: 'volume', target: 'c_data', dev: 7, alloc_bytes: 20, in_total: true }] },
      ],
      folders: [{ id: 'media', name: 'Media', server: 'primary', alloc_bytes: 80 }],
      core: [
        { kind: 'volume', target: 'hub_data', dev: 7, alloc_bytes: 60, in_total: true },
        { kind: 'image', target: 'img:core', alloc_bytes: 70, in_total: false },
      ],
    }),
  ) as StorageView;
}

/**
 * shareExtras' ext(): core's backups on the engine disk, the Hub's app
 * backups inside hub_data, and the engine's image list. The server then
 * adds core_backups to that disk's other_includes.
 */
export function ext(st: StorageView): StorageView {
  st = JSON.parse(JSON.stringify(st)) as StorageView;
  const d7 = st.disks[0]!;
  d7.core_backups = '/opt/portcullis/backups';
  d7.other_includes = [...ENGINE_INCLUDES, 'core_backups'];
  st.backups = { alloc_bytes: 25, archives: 3, partial: false, dev: 7, inside: 'hub_data', measured_at: null };
  st.images = [
    {
      server: 'primary', measured_at: null, total: 9,
      core: { count: 1, untagged: 0, bytes: 20, bytes_max: 40 },
      other: { count: 0, untagged: 0, bytes: null, bytes_max: 0 },
      unused: { count: 5, untagged: 2, bytes: 100, bytes_max: 150 },
    },
  ];
  return st;
}

/** The nine apps of the colour tests (Review Focus 3). */
export const NINE = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9'];

/**
 * A poll with nine apps on the primary, memory largest first in `order`
 * (so only the first seven are named in the memory donut); CPU in NINE's
 * order. Each app has a volume on the engine disk (dev 7).
 */
export function nineApps(order: string[]): { v: UsageView; st: StorageView } {
  const v = view();
  const base = v.apps[1]!;
  v.apps = NINE.map((id) => {
    const rank = order.indexOf(id);
    return {
      ...base,
      instance: id,
      name: id.toUpperCase(),
      totals: { ...base.totals, mem_bytes: (100 - rank) * 1_000_000, cpu_cores: 0.01 * (NINE.indexOf(id) + 1) },
    };
  });
  const st = storage();
  st.apps = NINE.map((id, i) => ({
    instance: id,
    name: id.toUpperCase(),
    server: 'primary',
    partial: false,
    total_alloc_bytes: null,
    items: [{ kind: 'volume', target: id + '_data', dev: 7, alloc_bytes: 10 + i, in_total: true } as never],
  }));
  return { v, st };
}

/** "key=value …", the node tests' keys(). */
export const keys = (d: { slices: { key: string; value: number }[] }) => d.slices.map((s) => s.key + '=' + s.value).join(' ');

/** The slices sum to the total, each within [0, total]: the node tests' fits(). */
export const fits = (d: { slices: { value: number }[]; total: number | null }) =>
  d.slices.reduce((a, s) => a + s.value, 0) === d.total && d.slices.every((s) => s.value >= 0 && s.value <= (d.total ?? 0));
