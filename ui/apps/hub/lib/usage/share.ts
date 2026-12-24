/**
 * Plan 5 Task 10: the Share view's model, ported from web/donut.js (the
 * data → slices half) and web/share.js's pure helpers. Who uses how much of
 * each server: CPU, memory and disk IO against the host, network of the
 * apps' measured traffic, and one donut per disk. A figure that isn't
 * measured is a `missing` row with its reason, never 0. The slices of a
 * donut sum to its total.
 *
 * Two changes from the old client: "Other used"'s hint is built from the
 * server's DiskView.other_includes, and the reclaim list is the server's
 * DiskView.reclaim (no client rules).
 */
import type { DiskView, ImageGroup, Reclaim, StorageItem, StorageView, UsageView } from '@portcullis/api';
import { fmtBytes, OTHER_WORDS } from './format';

type UsageGroup = UsageView['apps'][number];
type UsageHost = UsageView['hosts'][string];
type UsageSample = UsageGroup['totals'];
type UsageContainer = UsageGroup['containers'][number];

export type Metric = 'cpu' | 'mem' | 'io' | 'net';
export type Unit = 'cores' | 'bytes' | 'bps';

/**
 * One slice. cls is the colour class: cat-1…cat-7 (an app or a container,
 * by memory; the page re-maps apps through colours.ts' assignSlots),
 * cat-core, cat-more, cat-other, cat-free, or a disk category
 * (disk-backups, disk-shared, disk-folders, disk-images, disk-core-images,
 * disk-other-images, disk-unused-images: hatched over the images slot).
 */
export interface Slice {
  key: string;
  label: string;
  value: number;
  cls: string;
  /** The app's instance id (its slice opens its containers). */
  app?: string;
  /** What the slice holds (plain text). */
  hint?: string;
  /** An upper bound in bytes for a lower-bound figure. */
  upTo?: number;
}

export interface Donut {
  slices: Slice[];
  /** The ring's whole (null: nothing to measure against). */
  total: number | null;
  unit: Unit;
  /** What the donut shows: a metric of slices(), 'storage' for diskDonut (drill donuts carry none). */
  metric?: Metric | 'storage';
  caption: string;
  missing: { label: string; why: string }[];
  /** Why there is no donut (the host's figures are not measured, no such server). */
  why?: string;
  /** The listed items read above the host's or the disk's own figure. */
  note?: string;
  /** The host commands that free space on this disk (the server's list; the Hub runs none). */
  reclaim?: Reclaim[];
}

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);
/** Named apps (and containers) per server: slots cat-1…cat-7. */
export const APPS_SHOWN = 7;

type Sampled = Partial<Record<keyof UsageSample, number | null>> | null | undefined;
function sumOf(s: Sampled, ks: readonly (keyof UsageSample)[]): number | null {
  let any = false;
  let t = 0;
  for (const k of ks) {
    const v = s?.[k];
    if (isNum(v)) {
      any = true;
      t += v;
    }
  }
  return any ? t : null;
}

const FIELDS: Record<Metric, { ks: (keyof UsageSample)[]; used: 'cpu_used_cores' | 'mem_used_bytes' | null; cap: 'cpus' | 'memory_bytes' | null; unit: Unit }> = {
  cpu: { ks: ['cpu_cores'], used: 'cpu_used_cores', cap: 'cpus', unit: 'cores' },
  mem: { ks: ['mem_bytes'], used: 'mem_used_bytes', cap: 'memory_bytes', unit: 'bytes' },
  io: { ks: ['blk_read_bps', 'blk_write_bps'], used: null, cap: null, unit: 'bps' },
  net: { ks: ['net_rx_bps', 'net_tx_bps'], used: null, cap: null, unit: 'bps' },
};
const OVER_NOTE = "apps and core read above the host's own figure (samples taken at different moments)";
const DISK_OVER_NOTE = "the listed items read above the disk's own used figure (measured at different times)";

const serverOf = (x: { server?: string | null }) => x.server || 'primary';
const nameOf = (g: { name?: string | null; instance: string }) => g.name || g.instance;
const moreLabel = (n: number) => n + (n === 1 ? ' more app' : ' more apps');

function appsOn(view: UsageView, server: string): UsageGroup[] {
  return (view.apps ?? []).filter((g) => serverOf(g) === server);
}

/**
 * The server's apps by memory (largest first, then name): the first seven
 * are named (cat-1…cat-7 by that order) in every donut of the view; the
 * rest fold into "<n> more apps".
 */
function named(view: UsageView, server: string): Map<string, string> {
  const mem = (g: UsageGroup) => (isNum(g.totals?.mem_bytes) ? g.totals.mem_bytes : -1);
  const apps = appsOn(view, server)
    .slice()
    .sort((x, y) => mem(y) - mem(x) || nameOf(x).localeCompare(nameOf(y)));
  const m = new Map<string, string>();
  apps.slice(0, APPS_SHOWN).forEach((g, i) => m.set(g.instance, 'cat-' + (i + 1)));
  return m;
}

function whyOf(g: { why?: string; containers?: UsageContainer[] }, ks: readonly string[]): string {
  if (g.why) return g.why;
  for (const c of g.containers ?? []) {
    for (const k of ks) if (c.not_measured?.[k]) return c.not_measured[k];
    if (c.why) return c.why;
  }
  return 'no figure';
}

function appSlices(view: UsageView, server: string, ks: (keyof UsageSample)[]) {
  const col = named(view, server);
  const out: Slice[] = [];
  const missing: Donut['missing'] = [];
  let more = 0;
  let moreN = 0;
  for (const g of appsOn(view, server)) {
    const v = sumOf(g.totals, ks);
    if (!isNum(v)) {
      missing.push({ label: nameOf(g), why: whyOf(g, ks) });
      continue;
    }
    const cls = col.get(g.instance);
    if (cls) out.push({ key: 'app:' + g.instance, label: nameOf(g), value: Math.max(0, v), cls, app: g.instance });
    else {
      more += Math.max(0, v);
      moreN++;
    }
  }
  out.sort((a, b) => b.value - a.value);
  if (moreN) out.push({ key: 'more', label: moreLabel(moreN), value: more, cls: 'cat-more' });
  return { out, missing };
}

/**
 * One metric's donut on a server: the named apps, "<n> more apps",
 * "Portcullis core" (not for network), then "Other use on the host" /
 * "Other disk IO on the host" (the host's use beyond the listed sum) and
 * "Free" (CPU and memory: capacity less the larger of the host's use and
 * the listed sum). Network has no host-wide figure.
 */
export function slices(view: UsageView, metric: Metric, server = 'primary'): Donut {
  const f = FIELDS[metric];
  const host: UsageHost | undefined = view.hosts?.[server];
  const d: Donut = { slices: [], total: null, unit: f.unit, metric, caption: '', missing: [] };
  if (!host) {
    d.why = 'no such server';
    return d;
  }
  const { out, missing } = appSlices(view, server, f.ks);
  d.slices = out;
  d.missing = missing;
  const core = view.core && serverOf(view.core) === server ? view.core : null;
  if (metric !== 'net' && core) {
    const v = sumOf(core.totals, f.ks);
    if (isNum(v)) d.slices.push({ key: 'core', label: 'Portcullis core', value: Math.max(0, v), cls: 'cat-core' });
    else d.missing.push({ label: 'Portcullis core', why: core.why || whyOf(core, f.ks) });
  }
  const sum = d.slices.reduce((a, s) => a + s.value, 0);
  if (metric === 'net') {
    d.caption = 'of measured app traffic (no host-wide figure)';
    d.total = sum;
    return d;
  }
  const used = metric === 'io' ? sumOf(host as Sampled, ['blk_read_bps', 'blk_write_bps']) : host[f.used!];
  const cap = f.cap ? host[f.cap] : null;
  if (!isNum(used) || (f.cap && !isNum(cap))) {
    d.why = host.why || "the host's figure is not measured";
    d.total = sum;
    return d;
  }
  if (sum > used) d.note = OVER_NOTE;
  d.slices.push({ key: 'other', label: metric === 'io' ? 'Other disk IO on the host' : 'Other use on the host', value: Math.max(0, used - sum), cls: 'cat-other' });
  if (f.cap && isNum(cap)) {
    d.slices.push({ key: 'free', label: 'Free', value: Math.max(0, cap - Math.max(used, sum)), cls: 'cat-free' });
    d.total = Math.max(cap, sum);
    d.caption = metric === 'cpu' ? "of the host's CPUs" : "of the host's memory";
  } else {
    d.total = Math.max(used, sum);
    d.caption = "of the host's disk IO";
  }
  return d;
}

// ── storage ────────────────────────────────────────────────

/** That server's disks, in the storage view's order. */
export function disks(storage: StorageView | null | undefined, server = 'primary'): DiskView[] {
  return (storage?.disks ?? []).filter((k) => serverOf(k) === server);
}

/** An item's filesystem; writable layers and images carry none: they are on the engine's data disk. */
function onDisk(it: StorageItem, disk: DiskView): boolean {
  if (isNum(it.dev)) return it.dev === disk.dev;
  return (it.kind === 'layer' || it.kind === 'image') && disk.role === 'docker_data';
}

/** Why an item has no (whole) figure: the server's why (no prefix), else its error. */
function itemWhy(it: StorageItem): string {
  return it.why || it.error || (it.partial && it.partial_reason) || 'not measured yet';
}

/** "a, b and c". */
function andList(xs: string[]): string {
  return xs.slice(0, -1).join(', ') + (xs.length > 1 ? ' and ' : '') + xs[xs.length - 1];
}

/** "Other used"'s hint, from the server's other_includes (an unknown word is left out). */
function otherHint(disk: DiskView): string | undefined {
  const rest: string[] = [];
  for (const k of disk.other_includes ?? []) {
    const w = OTHER_WORDS[k];
    if (!w) continue;
    rest.push(k === 'core_backups' && disk.core_backups ? w + ' (' + disk.core_backups + ')' : w);
  }
  return rest.length ? 'Not measured by the Hub: ' + andList(rest) : undefined;
}

/**
 * One disk's donut: the named apps (their in-total items on this disk),
 * "<n> more apps", "Portcullis core" (less the backups inside its volume),
 * "App backups", "Shared between apps", "Shared folders", on the engine's
 * data disk "App images", "Core images", "Other containers' images" and
 * "Unused images" (a lower bound with upTo), then "Other used" and "Free".
 * The storage view names each app's server (contract §11.11): never
 * guessed from the usage view, whose read may be older or newer.
 */
export function diskDonut(view: UsageView, storage: StorageView, disk: DiskView): Donut {
  const server = serverOf(disk);
  const d: Donut = { slices: [], total: null, unit: 'bytes', metric: 'storage', caption: '', missing: [] };
  const col = named(view, server);
  const mine = (g: { server?: string }) => serverOf(g) === server;
  const groups = (storage.apps ?? []).filter(mine);
  let more = 0;
  let moreN = 0;
  const apps: Slice[] = [];
  for (const g of groups) {
    let v: number | null = null;
    const nmItems: StorageItem[] = [];
    for (const it of g.items ?? []) {
      if (!it.in_total || !onDisk(it, disk)) continue;
      if (!isNum(it.alloc_bytes)) {
        nmItems.push(it);
        continue;
      }
      v = (v ?? 0) + it.alloc_bytes;
      if (it.partial) nmItems.push(it);
    }
    const first = nmItems[0];
    if (first) {
      d.missing.push({
        label: nameOf(g) + ' · ' + first.target + (nmItems.length > 1 ? ' (+' + (nmItems.length - 1) + ' more)' : ''),
        why: (isNum(first.alloc_bytes) ? 'only partly measured: ' : '') + itemWhy(first),
      });
    }
    if (v === null) continue;
    const cls = col.get(g.instance);
    if (cls) apps.push({ key: 'app:' + g.instance, label: nameOf(g), value: v, cls, app: g.instance });
    else {
      more += v;
      moreN++;
    }
  }
  apps.sort((a, b) => b.value - a.value);
  d.slices = apps;
  if (moreN) d.slices.push({ key: 'more', label: moreLabel(moreN), value: more, cls: 'cat-more' });

  // The Hub's instance backups (primary only), on the disk they are on;
  // inside the Hub's data volume they come out of core's figure: once.
  const bk = server === 'primary' ? storage.backups : null;
  const bkHere = !!bk && isNum(bk.alloc_bytes) && isNum(bk.dev) && bk.dev === disk.dev;
  if (server === 'primary') {
    let core: number | null = null;
    for (const it of storage.core ?? []) {
      if (!it.in_total || !onDisk(it, disk)) continue;
      if (!isNum(it.alloc_bytes)) {
        d.missing.push({ label: 'Portcullis core · ' + it.target, why: itemWhy(it) });
        continue;
      }
      const inBk = bkHere && it.kind === 'volume' && !!bk.inside && it.target === bk.inside;
      core = (core ?? 0) + (inBk ? Math.max(0, it.alloc_bytes - (bk.alloc_bytes ?? 0)) : it.alloc_bytes);
    }
    if (core !== null) d.slices.push({ key: 'core', label: 'Portcullis core', value: core, cls: 'cat-core' });
  }
  if (bkHere && isNum(bk.alloc_bytes)) {
    const n = bk.archives || 0;
    d.slices.push({
      key: 'backups',
      label: 'App backups',
      value: bk.alloc_bytes,
      cls: 'disk-backups',
      hint: n + (n === 1 ? ' backup' : ' backups') + ' of app instances, kept by the Hub' + (bk.partial ? ' (partly measured)' : ''),
    });
  } else if (bk?.error && disk.role === 'docker_data') d.missing.push({ label: 'App backups', why: bk.error });

  // Volumes and paths several apps use: in no app's total, once each.
  const shared = new Map<string, StorageItem>();
  for (const g of groups) {
    for (const it of g.items ?? []) {
      const id = it.kind + ':' + it.target;
      if ((it.kind !== 'volume' && it.kind !== 'bind') || !(it.shared_with ?? []).length || !onDisk(it, disk) || shared.has(id)) continue;
      shared.set(id, it);
    }
  }
  let sharedSum: number | null = null;
  for (const it of shared.values()) {
    if (isNum(it.alloc_bytes)) sharedSum = (sharedSum ?? 0) + it.alloc_bytes;
    else d.missing.push({ label: 'Shared between apps · ' + it.target, why: itemWhy(it) });
  }
  if (sharedSum !== null) d.slices.push({ key: 'shared', label: 'Shared between apps', value: sharedSum, cls: 'disk-shared' });

  // Folders: by the dev their items name (the doctor's scan).
  const folderDev = new Map<string, number>();
  for (const g of groups) for (const it of g.items ?? []) if (it.kind === 'folder' && isNum(it.dev)) folderDev.set(it.target, it.dev);
  let folders: number | null = null;
  for (const f of storage.folders ?? []) {
    if (serverOf(f) !== server || folderDev.get(f.id) !== disk.dev) continue;
    if (isNum(f.alloc_bytes)) folders = (folders ?? 0) + f.alloc_bytes;
    else d.missing.push({ label: 'Shared folder · ' + (f.name || f.id), why: f.note || 'not measured yet' });
  }
  if (folders !== null) d.slices.push({ key: 'folders', label: 'Shared folders', value: folders, cls: 'disk-folders' });

  // Images, on the engine's data disk: the apps' (each image once), then the
  // engine's list (§11.11 "Images"): core's, other containers' and unused ones.
  if (disk.role === 'docker_data') {
    const seen = new Map<string, number>();
    const add = (it: StorageItem) => {
      if (it.kind === 'image' && isNum(it.alloc_bytes) && !seen.has(it.target)) seen.set(it.target, it.alloc_bytes);
    };
    if (server === 'primary') (storage.core ?? []).forEach(add);
    for (const g of groups) (g.items ?? []).forEach(add);
    if (seen.size) {
      d.slices.push({
        key: 'images',
        label: 'App images',
        value: [...seen.values()].reduce((x, y) => x + y, 0),
        cls: 'disk-images',
        hint: seen.size + (seen.size === 1 ? ' image' : ' images') + " the apps' containers use",
      });
    }
    const im = (storage.images ?? []).find((x) => serverOf(x) === server);
    if (!im) d.missing.push({ label: 'Unused images', why: server === 'primary' ? 'not measured yet' : 'not measured on workers yet' });
    else if (im.error) d.missing.push({ label: 'Unused images', why: im.error });
    else {
      // bytes: each image's own layers (a lower bound); null: the engine gave
      // no shared sizes, its sizes summed instead.
      const group = (key: string, label: string, cls: string, g: ImageGroup | undefined, what: string) => {
        if (!g || !(g.count > 0)) return;
        const exact = isNum(g.bytes);
        const v = exact ? g.bytes : g.bytes_max;
        if (!isNum(v)) return;
        const s: Slice = { key, label, value: Math.max(0, v), cls, hint: g.count + (g.count === 1 ? ' image' : ' images') + ' ' + what };
        if (exact && isNum(g.bytes_max) && g.bytes_max > (g.bytes as number)) {
          s.hint += "; at least this much: layers shared with other images aren't counted";
          s.upTo = g.bytes_max;
        } else if (!exact) s.hint += '; layers they share may be counted more than once';
        d.slices.push(s);
      };
      group('core-images', 'Core images', 'disk-core-images', im.core, "Portcullis core's containers use");
      group('other-images', "Other containers' images", 'disk-other-images', im.other, "used only by containers Portcullis doesn't list");
      const u = im.unused;
      const untagged = u && u.untagged > 0 ? ', ' + u.untagged + ' without a tag' : '';
      group('unused-images', 'Unused images', 'disk-unused-images', u, 'no container uses (old versions left by updates, apps turned off or removed' + untagged + ')');
    }
  }

  const sum = d.slices.reduce((x, s) => x + s.value, 0);
  const used = Math.max(0, disk.total_bytes - disk.free_bytes);
  if (sum > used) d.note = DISK_OVER_NOTE;
  const other: Slice = { key: 'other', label: 'Other used', value: Math.max(0, used - sum), cls: 'cat-other' };
  const hint = otherHint(disk);
  if (hint) other.hint = hint;
  d.slices.push(other);
  if (disk.reclaim?.length) d.reclaim = disk.reclaim.map((r) => ({ ...r }));
  d.slices.push({ key: 'free', label: 'Free', value: Math.max(0, disk.total_bytes - Math.max(used, sum)), cls: 'cat-free' });
  d.total = Math.max(disk.total_bytes, sum);
  d.caption = 'of this disk';
  return d;
}

/** A disk's card title, by its role (contract §11.11 "Disk roles"). */
export function diskTitle(disk: DiskView, server: string, runtime: string | null | undefined): string {
  const where = disk.path ? ' (' + disk.path + ')' : '';
  const name = diskRoleWords(disk, server, runtime) || diskName(disk);
  return name + where + ' · ' + fmtBytes(disk.total_bytes).text;
}

/** A disk's role in words ("Docker data", "Shared folders", "Portcullis data"); '' for another disk. */
export function diskRoleWords(disk: DiskView, server: string, runtime: string | null | undefined): string {
  switch (disk.role) {
    case 'docker_data':
      return server !== 'primary' ? 'Engine data' : runtime === 'podman' ? 'Podman data' : 'Docker data';
    case 'folder_root':
      return 'Shared folders';
    case 'agent_data':
      return 'Portcullis data';
    default:
      return '';
  }
}

/** A disk without a role's name: "Disk 8:17". */
export function diskName(disk: DiskView): string {
  return 'Disk ' + (disk.device || disk.dev);
}

/** The view's servers for the picker, the primary first; a host's why (no host figures) with it. */
export function servers(view: UsageView): { key: string; label: string; why?: string }[] {
  const hosts = view.hosts ?? {};
  return Object.keys(hosts)
    .sort((a, b) => (a === 'primary' ? -1 : b === 'primary' ? 1 : a.localeCompare(b)))
    .map((key) => {
      const h = hosts[key];
      const s: { key: string; label: string; why?: string } = { key, label: (h?.name || key) + (key === 'primary' ? ' (primary)' : '') };
      if (h?.why) s.why = h.why;
      return s;
    });
}

// ── one app's containers ───────────────────────────────────

const ckey = (c: UsageContainer) => c.service + '.' + c.number;

/** The app's containers by memory (then key), one colour each in all its donuts; past seven: "N more". */
function containerColours(g: UsageGroup): Map<string, string> {
  const mem = (c: UsageContainer) => (isNum(c.sample?.mem_bytes) ? c.sample.mem_bytes : -1);
  const cs = (g.containers ?? []).slice().sort((x, y) => mem(y) - mem(x) || ckey(x).localeCompare(ckey(y)));
  const m = new Map<string, string>();
  cs.slice(0, APPS_SHOWN).forEach((c, i) => m.set(ckey(c), 'cat-' + (i + 1)));
  return m;
}

type Draft = Omit<Slice, 'cls'> & { cls?: string };
function byColour(list: Draft[], col: Map<string, string>): Slice[] {
  const shown: Slice[] = [];
  const rest: Draft[] = [];
  for (const s of list) {
    const cls = s.cls || col.get(s.key);
    if (cls) shown.push({ ...s, cls });
    else rest.push(s);
  }
  shown.sort((a, b) => b.value - a.value);
  if (rest.length) shown.push({ key: 'more', label: rest.length + ' more', value: rest.reduce((a, s) => a + s.value, 0), cls: 'cat-more' });
  return shown;
}

/**
 * One app's containers ("<service>.<number>", one colour each in every
 * metric); storage: its items by the containers mounting them (a volume
 * several mount is its own "shared by …" slice).
 */
export function drill(view: UsageView, app: string, metric: Metric | 'storage', storage?: StorageView | null): Donut {
  const g = (view.apps ?? []).find((x) => x.instance === app) || (view.core && view.core.instance === app ? view.core : null);
  const d: Donut = { slices: [], total: null, unit: metric === 'storage' ? 'bytes' : FIELDS[metric].unit, caption: "of the app's total", missing: [] };
  if (!g) {
    d.why = 'no such app';
    return d;
  }
  const col = containerColours(g);
  if (metric === 'storage') {
    const sg = (storage?.apps ?? []).find((x) => x.instance === app);
    const by = new Map<string, Draft>();
    for (const it of sg?.items ?? []) {
      if (!it.in_total) continue;
      if (!isNum(it.alloc_bytes)) {
        d.missing.push({ label: it.target, why: itemWhy(it) });
        continue;
      }
      const ss = it.kind === 'layer' ? [it.target] : (it.services ?? []);
      let key: string;
      let label: string;
      let cls: string | undefined;
      const only = ss.length === 1 ? ss[0] : undefined;
      if (only !== undefined) {
        key = only;
        label = only;
      } else if (ss.length > 1) {
        key = 'shared:' + ss.join(',');
        label = 'shared by ' + ss.join(', ');
        cls = 'disk-shared';
      } else {
        key = 'unmounted';
        label = 'not mounted by a running container';
        cls = 'cat-other';
      }
      const s = by.get(key) ?? { key, label, value: 0, cls };
      s.value += it.alloc_bytes;
      by.set(key, s);
    }
    d.slices = byColour([...by.values()], col);
    d.total = d.slices.reduce((a, s) => a + s.value, 0);
    return d;
  }
  const f = FIELDS[metric];
  const list: Draft[] = [];
  for (const c of g.containers ?? []) {
    const v = sumOf(c.sample, f.ks);
    if (isNum(v)) list.push({ key: ckey(c), label: ckey(c), value: Math.max(0, v) });
    else d.missing.push({ label: ckey(c), why: f.ks.map((k) => c.not_measured?.[k]).find(Boolean) || c.why || c.error || 'no figure' });
  }
  d.slices = byColour(list, col);
  d.total = d.slices.reduce((a, s) => a + s.value, 0);
  return d;
}
