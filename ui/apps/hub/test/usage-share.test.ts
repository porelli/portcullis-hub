/**
 * Plan 5 Task 10: the Share model, ported case for case from
 * internal/httpapi/webui_share_test.go and webui_share_disk_test.go (the
 * model half; the markup half is Task 11's React Share view).
 */
import { describe, it, expect } from 'vitest';
import type { DiskView, StorageView, UsageView } from '@portcullis/api';
import { disks, diskDonut, diskTitle, drill, servers, slices, type Donut, type Slice } from '../lib/usage/share';
import { nm } from '../lib/usage/donut';
import { ext, fits, GiB, keys, storage, view } from './fixtures/share';

const STORAGE = storage();
const VIEW = view();

/** The node tests' D.slices(view, 'storage', server, {storage, dev}). */
function disk(v: UsageView, st: StorageView, server: string, dev: number): Donut {
  const k = disks(st, server).find((x) => x.dev === dev);
  if (!k) throw new Error('no disk ' + dev + ' on ' + server);
  return diskDonut(v, st, k);
}

describe('lib/usage/share', () => {
  it('metric slices', () => {
    const want: Record<string, string> = {
      cpu: 'app:a=1 app:b=0.5 core=0.5 other=1 free=5',
      mem: 'app:a=2147483648 app:b=1073741824 core=1073741824 other=4294967296 free=8589934592',
      io: 'app:a=300 app:b=100 core=200 other=1400',
      net: 'app:a=150 app:b=20',
    };
    for (const m of ['cpu', 'mem', 'io', 'net'] as const) expect(keys(slices(VIEW, m, 'primary')), m).toBe(want[m]);
    expect(keys(slices(VIEW, 'cpu', 'w1'))).toBe('app:c=0.5 other=0.5 free=3');
    const w1io = slices(VIEW, 'io', 'w1');
    expect(keys(w1io)).toBe('');
    expect(w1io.why).toBeTruthy();
    expect(keys(disk(VIEW, STORAGE, 'primary', 7))).toBe('app:a=160 app:b=40 core=60 images=300 other=140 free=300');
    expect(keys(disk(VIEW, STORAGE, 'primary', 9))).toBe('folders=80 other=20 free=400');
    expect(keys(disk(VIEW, STORAGE, 'w1', 7))).toBe('app:c=20 other=30 free=50');
    // ux3 final review M2: the storage view's own server decides.
    const LAG = { ...VIEW, apps: VIEW.apps.filter((g) => g.instance !== 'c') };
    expect(keys(disk(LAG, STORAGE, 'primary', 7))).toBe('app:a=160 app:b=40 core=60 images=300 other=140 free=300');
    // Not in the usage view yet: no colour, so "1 more app", on w1.
    const lag = disk(LAG, STORAGE, 'w1', 7);
    expect(keys(lag)).toBe('more=20 other=30 free=50');
    expect(lag.slices[0]!.label).toBe('1 more app');
    expect(disks(STORAGE, 'primary').map((d) => d.dev)).toEqual([7, 9, 2065, 2081]);

    expect(slices(VIEW, 'net', 'primary').caption).toBe('of measured app traffic (no host-wide figure)');
    const cpu = slices(VIEW, 'cpu', 'primary');
    expect(cpu.missing).toEqual([{ label: 'Nil', why: 'w2 is unreachable' }]);
    expect(cpu.total).toBe(8);
    expect(cpu.caption).toBe("of the host's CPUs");
    expect(slices(VIEW, 'mem', 'primary').caption).toBe("of the host's memory");
    expect(slices(VIEW, 'io', 'primary').caption).toBe("of the host's disk IO");
    // Colour follows the app: Alpha cat-1 (most memory), Beta cat-2, core cat-core.
    const cls = Object.fromEntries(cpu.slices.map((s) => [s.key, s.cls]));
    expect(cls).toEqual({ 'app:a': 'cat-1', 'app:b': 'cat-2', core: 'cat-core', other: 'cat-other', free: 'cat-free' });
    expect(cpu.slices.find((s) => s.key === 'app:a')).toMatchObject({ label: 'Alpha <b>', app: 'a' });
    expect(cpu.slices.find((s) => s.key === 'core')?.label).toBe('Portcullis core');
    expect(cpu.slices.find((s) => s.key === 'other')?.label).toBe('Other use on the host');
    expect(slices(VIEW, 'io', 'primary').slices.find((s) => s.key === 'other')?.label).toBe('Other disk IO on the host');
    expect(cpu.slices.find((s) => s.key === 'free')?.label).toBe('Free');
    // Network has no host share: no other, no free.
    expect(slices(VIEW, 'net', 'primary').slices.some((s) => s.key === 'other' || s.key === 'free' || s.key === 'core')).toBe(false);
    // The 1 h view reads the same way.
    const hour = { ...view(), window: '1h' };
    expect(keys(slices(hour, 'cpu', 'primary'))).toBe(want.cpu);
  });

  it('seven named apps, then "<n> more apps"', () => {
    const v = view();
    const beta = v.apps[1]!;
    v.apps = Array.from({ length: 9 }, (_, i) => ({
      ...beta,
      instance: 'x' + i,
      name: 'X' + i,
      totals: { ...beta.totals, cpu_cores: 0.1, mem_bytes: (10 - i) * 1000 },
    }));
    const d = slices(v, 'cpu', 'primary');
    const named = d.slices.filter((s) => s.app);
    expect(named.map((s) => s.app)).toEqual(['x0', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6']);
    expect(named.map((s) => s.cls)).toEqual(['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6', 'cat-7']);
    const more = d.slices.find((s) => s.key === 'more');
    expect(more).toMatchObject({ label: '2 more apps', cls: 'cat-more' });
    expect(more?.value).toBeCloseTo(0.2);
  });

  it('capacity and free', () => {
    const v = {
      hosts: { primary: { cpus: 8, cpu_used_cores: 4, memory_bytes: 100, mem_used_bytes: 50 } },
      apps: [{ instance: 'a', name: 'A', server: 'primary', totals: { cpu_cores: 6, mem_bytes: 10 } }],
      core: null,
    } as unknown as UsageView;
    const d = slices(v, 'cpu', 'primary');
    expect(keys(d)).toBe('app:a=6 other=0 free=2');
    expect(d.total).toBe(8);
    expect(d.note).toBe("apps and core read above the host's own figure (samples taken at different moments)");
    expect(slices(v, 'mem', 'primary').note).toBeUndefined();
  });

  it('storage missing items', () => {
    const st = storage();
    st.apps[1]!.items.push({ kind: 'volume', target: 'b_cache', dev: 7, alloc_bytes: null, in_total: true, error: 'timed out' } as never);
    st.apps[2]!.items = [{ kind: 'volume', target: 'c_broken', dev: 7, alloc_bytes: null, in_total: true } as never];
    st.apps[0]!.items.push({ kind: 'volume', target: 'shared_media', dev: 7, alloc_bytes: 25, in_total: false, shared_with: ['b'] } as never);
    st.apps[1]!.items.push({ kind: 'volume', target: 'shared_media', dev: 7, alloc_bytes: 25, in_total: false, shared_with: ['a'] } as never);
    const v = view();
    v.apps[2]!.server = 'primary';
    st.apps[2]!.server = 'primary';
    const d = disk(v, st, 'primary', 7);
    expect(keys(d)).toBe('app:a=160 app:b=40 core=60 shared=25 images=300 other=115 free=300');
    expect(d.missing).toEqual([
      { label: 'Beta · b_cache', why: 'timed out' },
      { label: 'Gamma · c_broken', why: 'not measured yet' },
      { label: 'Unused images', why: 'not measured yet' },
    ]);
    expect(d.slices.reduce((a, s) => a + s.value, 0)).toBe(d.total);
    expect(d.slices.find((s) => s.key === 'shared')).toMatchObject({ label: 'Shared between apps', cls: 'disk-shared' });
    const dr = drill(VIEW, 'a', 'storage', { apps: [{ instance: 'a', items: [{ kind: 'volume', target: 'x', alloc_bytes: null, in_total: true, partial_reason: '' }] }] } as unknown as StorageView);
    expect(dr.missing).toEqual([{ label: 'x', why: 'not measured yet' }]);
    // The server's why (the error without its "not measured" prefix) is preferred.
    const st2 = storage();
    st2.apps[1]!.items.push({ kind: 'volume', target: 'b_x', dev: 7, alloc_bytes: null, in_total: true, error: 'not measured: timed out', why: 'timed out' } as never);
    expect(disk(VIEW, st2, 'primary', 7).missing[0]).toEqual({ label: 'Beta · b_x', why: 'timed out' });
  });

  it('labels', () => {
    // A container keeps one colour in all of the drill-down's donuts.
    const colourOf: Record<string, Set<string>> = {};
    for (const m of ['cpu', 'mem', 'io', 'net', 'storage'] as const) {
      for (const s of drill(VIEW, 'a', m, STORAGE).slices) (colourOf[s.key] ??= new Set()).add(s.cls);
    }
    for (const [k, cs] of Object.entries(colourOf)) expect(cs.size, k).toBe(1);
    expect([...colourOf['web.1']!]).toEqual(['cat-1']);
    expect([...colourOf['worker.1']!]).toEqual(['cat-2']);
    expect([...colourOf['shared:web.1,worker.1']!]).toEqual(['disk-shared']);
    // Disks titled by role and path.
    const [d7, d9, d2065, d2081] = disks(STORAGE, 'primary') as [DiskView, DiskView, DiskView, DiskView];
    expect(diskTitle(d7, 'primary', 'docker')).toBe('Docker data (/var/lib/docker) · 1000 B');
    expect(diskTitle(d7, 'primary', 'podman')).toBe('Podman data (/var/lib/docker) · 1000 B');
    expect(diskTitle(disks(STORAGE, 'w1')[0]!, 'w1', 'docker')).toBe('Engine data · 100 B');
    expect(diskTitle(d9, 'primary', 'docker')).toBe('Shared folders (/srv/media) · 500 B');
    expect(diskTitle(d2081, 'primary', 'docker')).toBe('Portcullis data · 100 B');
    expect(diskTitle(d2065, 'primary', 'docker')).toBe('Disk 8:17 (/mnt/data) · 100 B');
    // Reasons are "not measured" once.
    const cpu = slices(VIEW, 'cpu', 'primary');
    expect(nm(cpu.missing[0]!.why)).toBe('not measured: w2 is unreachable');
    const net = drill(VIEW, 'a', 'net');
    expect(nm(net.missing[0]!.why)).toBe("not measured: the container uses the host's network");
    expect(nm(net.missing[0]!.why)).not.toContain('not measured: not measured');
  });

  it('drill by container', () => {
    const cpu = drill(VIEW, 'a', 'cpu');
    expect(keys(cpu)).toBe('web.1=0.75 worker.1=0.25');
    expect(cpu.slices.map((s) => s.label)).toEqual(['web.1', 'worker.1']);
    expect(cpu.caption).toBe("of the app's total");
    expect(cpu.unit).toBe('cores');
    const net = drill(VIEW, 'a', 'net');
    expect(keys(net)).toBe('web.1=150');
    expect(net.missing).toEqual([{ label: 'worker.1', why: "not measured: the container uses the host's network" }]);
    const st = drill(VIEW, 'a', 'storage', STORAGE);
    expect(keys(st)).toBe('web.1=110 shared:web.1,worker.1=50');
    expect(st.slices[1]!.label).toBe('shared by web.1, worker.1');
    expect(st.unit).toBe('bytes');
    expect(drill(VIEW, 'zz', 'cpu').why).toBe('no such app');
    // Core drills too.
    expect(drill(VIEW, 'core', 'cpu').why).toBeUndefined();
  });

  it("servers and a worker's why", () => {
    expect(servers(VIEW)).toEqual([
      { key: 'primary', label: 'hub-1 (primary)' },
      { key: 'w1', label: 'worker <one>' },
    ]);
    // Switching shows that server's apps only.
    const p = slices(VIEW, 'cpu', 'primary').slices.map((s) => s.key);
    expect(p).toContain('app:a');
    expect(p).not.toContain('app:c');
    const w = slices(VIEW, 'cpu', 'w1').slices.map((s) => s.key);
    expect(w).toContain('app:c');
    expect(w).not.toContain('app:a');
    expect(slices(VIEW, 'cpu', 'nope').why).toBe('no such server');
    // Kubernetes: every host figure null, a why: it replaces the host donuts;
    // the network donut doesn't need host figures.
    const kube = {
      window: 'last',
      hosts: { primary: { name: 'k', cpus: null, memory_bytes: null, cpu_used_cores: null, mem_used_bytes: null, blk_read_bps: null, blk_write_bps: null, why: 'not measured on Kubernetes' } },
      apps: [{ instance: 'a', name: 'A', server: 'primary', totals: { cpu_cores: 0.2, mem_bytes: 100 }, containers: [] }],
      core: { instance: 'core', server: 'primary', status: 'not_measured', why: 'not measured on Kubernetes yet', totals: {}, containers: [] },
    } as unknown as UsageView;
    expect(servers(kube)).toEqual([{ key: 'primary', label: 'k (primary)', why: 'not measured on Kubernetes' }]);
    for (const m of ['cpu', 'mem', 'io'] as const) expect(slices(kube, m, 'primary').why).toBe('not measured on Kubernetes');
    const net = slices(kube, 'net', 'primary');
    expect(net.why).toBeUndefined();
    expect(keys(net)).toBe('');
    expect(slices(kube, 'cpu', 'primary').missing).toEqual([{ label: 'Portcullis core', why: 'not measured on Kubernetes yet' }]);
    // A worker with a why.
    const v = view();
    v.hosts.w1 = { ...v.hosts.w1!, cpus: null, cpu_used_cores: null, why: 'w1 is unreachable' };
    expect(servers(v)[1]).toEqual({ key: 'w1', label: 'worker <one>', why: 'w1 is unreachable' });
    expect(slices(v, 'cpu', 'w1').why).toBe('w1 is unreachable');
  });

  it('disk breakdown with other_includes and reclaim from the server', () => {
    const st = ext(STORAGE);
    const d = disk(VIEW, st, 'primary', 7);
    expect(keys(d)).toBe('app:a=160 app:b=40 core=35 backups=25 images=300 core-images=20 unused-images=100 other=20 free=300');
    expect(fits(d)).toBe(true);
    expect(d.missing).toEqual([]);
    expect(d.caption).toBe('of this disk');
    const by = Object.fromEntries(d.slices.map((s) => [s.key, s])) as Record<'unused-images' | 'core-images' | 'backups' | 'images' | 'other' | 'free', Slice>;
    expect(by['unused-images'].hint).toBe(
      "5 images no container uses (old versions left by updates, apps turned off or removed, 2 without a tag); at least this much: layers shared with other images aren't counted",
    );
    expect(by['unused-images'].upTo).toBe(150);
    expect(by['unused-images']).toMatchObject({ label: 'Unused images', cls: 'disk-unused-images' });
    expect(by['core-images'].hint).toBe("1 image Portcullis core's containers use; at least this much: layers shared with other images aren't counted");
    expect(by['core-images']).toMatchObject({ label: 'Core images', cls: 'disk-core-images' });
    expect(by.backups.hint).toBe('3 backups of app instances, kept by the Hub');
    expect(by.backups).toMatchObject({ label: 'App backups', cls: 'disk-backups' });
    expect(by.images).toMatchObject({ label: 'App images', cls: 'disk-images', hint: "3 images the apps' containers use" });
    // "Other used" from the server's other_includes.
    expect(by.other.hint).toBe(
      "Not measured by the Hub: the system and files outside Portcullis, container logs, the writable layers of containers Portcullis doesn't list, the engine's build cache and Portcullis core's own backups (/opt/portcullis/backups)",
    );
    expect(by.other).toMatchObject({ label: 'Other used', cls: 'cat-other' });
    expect(by.free).toMatchObject({ label: 'Free', cls: 'cat-free' });
    // The reclaim list is the server's, as it is.
    expect(d.reclaim).toEqual([
      { cmd: 'docker image prune -a', what: 'unused_images' },
      { cmd: 'docker builder prune', what: 'build_cache' },
    ]);

    // The folders disk: no images, no reclaim; "Other used" the system only.
    const f = disk(VIEW, st, 'primary', 9);
    expect(f.slices.find((s) => s.key === 'other')?.hint).toBe('Not measured by the Hub: the system and files outside Portcullis');
    expect(f.reclaim).toBeUndefined();
    expect(keys(f)).toBe('folders=80 other=20 free=400');
    expect(f.slices.find((s) => s.key === 'folders')).toMatchObject({ label: 'Shared folders', cls: 'disk-folders' });

    // Backups on another disk than core's volume: their own disk only, core whole.
    const st2 = ext(STORAGE);
    st2.backups = { alloc_bytes: 10, archives: 1, dev: 2081, partial: false, measured_at: null };
    expect(keys(disk(VIEW, st2, 'primary', 7))).toBe('app:a=160 app:b=40 core=60 images=300 core-images=20 unused-images=100 other=20 free=300');
    const apart = disk(VIEW, st2, 'primary', 2081);
    expect(keys(apart)).toBe('backups=10 other=0 free=90');
    expect(apart.slices[0]!.hint).toBe('1 backup of app instances, kept by the Hub');

    // More backups than the volume read (measured apart): core never below 0.
    const st3 = ext(STORAGE);
    st3.backups!.alloc_bytes = 90;
    const over = disk(VIEW, st3, 'primary', 7);
    expect(keys(over)).toBe('app:a=160 app:b=40 core=0 backups=90 images=300 core-images=20 unused-images=100 other=0 free=290');
    expect(over.note).toBe("the listed items read above the disk's own used figure (measured at different times)");
    expect(d.note).toBeUndefined();

    // No shared sizes (Podman): the sizes summed, said so; the server's Podman list.
    const st4 = ext(STORAGE);
    st4.images[0]!.unused.bytes = null;
    st4.disks[0]!.reclaim = [{ cmd: 'podman image prune -a', what: 'unused_images' }];
    const pod = { ...view(), engine: { runtime: 'podman', verified: true } };
    const p = disk(pod, st4, 'primary', 7);
    const pu = p.slices.find((s) => s.key === 'unused-images');
    expect(pu?.value).toBe(150);
    expect(pu?.hint?.endsWith('; layers they share may be counted more than once')).toBe(true);
    expect(pu?.upTo).toBeUndefined();
    expect(p.reclaim).toEqual([{ cmd: 'podman image prune -a', what: 'unused_images' }]);

    // None unused: no unused row; the reclaim list is whatever the server says.
    const st5 = ext(STORAGE);
    st5.images[0]!.unused = { count: 0, untagged: 0, bytes: null, bytes_max: 0 };
    st5.disks[0]!.reclaim = [{ cmd: 'docker builder prune', what: 'build_cache' }];
    const n = disk(VIEW, st5, 'primary', 7);
    expect(keys(n)).toBe('app:a=160 app:b=40 core=35 backups=25 images=300 core-images=20 other=120 free=300');
    expect(n.reclaim).toEqual([{ cmd: 'docker builder prune', what: 'build_cache' }]);

    // Never client rules: unused images on the disk, but the server lists no command.
    const st5b = ext(STORAGE);
    st5b.disks[0]!.reclaim = [];
    expect(disk(VIEW, st5b, 'primary', 7).reclaim).toBeUndefined();

    // The list failed / Kubernetes: a reason row, never a 0 slice.
    const st6 = ext(STORAGE);
    st6.images = [{ server: 'primary', error: 'not measured on Kubernetes' } as never];
    const k = disk(VIEW, st6, 'primary', 7);
    expect(k.missing).toEqual([{ label: 'Unused images', why: 'not measured on Kubernetes' }]);
    expect(keys(k)).toBe('app:a=160 app:b=40 core=35 backups=25 images=300 other=140 free=300');

    // A worker's engine disk: not measured there; no reclaim, no backups.
    const w = disk(VIEW, st, 'w1', 7);
    expect(w.missing).toEqual([{ label: 'Unused images', why: 'not measured on workers yet' }]);
    expect(keys(w)).toBe('app:c=20 other=30 free=50');
    expect(w.reclaim).toBeUndefined();
    expect(w.slices.find((s) => s.key === 'other')?.hint).toBe(
      "Not measured by the Hub: the system and files outside Portcullis, container logs, the writable layers of containers Portcullis doesn't list and the engine's build cache",
    );
    // An unknown other_includes word is left out, never shown raw.
    const st7 = storage();
    st7.disks[1]!.other_includes = ['system', 'mystery' as never];
    expect(disk(VIEW, st7, 'primary', 9).slices.find((s) => s.key === 'other')?.hint).toBe('Not measured by the Hub: the system and files outside Portcullis');
    // Memory fixture sanity (GiB is the node tests' constant).
    expect(GiB).toBe(1024 ** 3);
  });
});
