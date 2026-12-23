/**
 * The setup form's resource warnings (contract §11.7; the old
 * setupFormHtml, pinned by TestSetupResourceWarningsNode): the template
 * needs more RAM or free disk than the primary server has. They never
 * block Start. The setup choices' memory hints are 3c's <MemoryHint>,
 * said against the same GET /api/usage.
 */
import type { CatalogEntry, UsageView } from '@portcullis/api';

export interface HostFree {
  /** The primary's memory minus what is in use (null: not known). */
  freeMem: number | null;
  freeDisk: number | null;
}

/** The old hostResources. */
export function hostFree(usage: UsageView | null | undefined): HostFree {
  const p = usage && usage.hosts ? usage.hosts.primary : undefined;
  return {
    freeMem: p && typeof p.memory_bytes === 'number' && typeof p.mem_used_bytes === 'number' ? p.memory_bytes - p.mem_used_bytes : null,
    freeDisk: p && typeof p.disk_free_bytes === 'number' ? p.disk_free_bytes : null,
  };
}

/** GET /api/usage is read only for a template with resources or a setup choice's memory. */
export function setupNeedsUsage(t: CatalogEntry): boolean {
  const m = t.manifest;
  const r = m.resources;
  const opts = (m.settings && m.settings.options) || [];
  return (
    opts.some((o) => o.setup && !!o.profile_memory) ||
    (!!r && (typeof r.min_memory_mib === 'number' || typeof r.min_disk_gib === 'number'))
  );
}

const G = 2 ** 30;
const gib = (n: number, whole: boolean) => n.toFixed(whole ? 0 : 1);

export function setupWarnings(t: CatalogEntry, host: HostFree): string[] {
  const r = t.manifest.resources || {};
  const out: string[] = [];
  if (typeof r.min_memory_mib === 'number' && typeof host.freeMem === 'number' && host.freeMem < r.min_memory_mib * 1048576) {
    const hostGiB = gib(host.freeMem / G, host.freeMem % G === 0);
    const needGiB = gib(r.min_memory_mib / 1024, r.min_memory_mib % 1024 === 0);
    out.push('This app needs about ' + needGiB + ' GiB of RAM; this server has ' + hostGiB + ' GiB. It may not start or may slow other apps.');
  }
  if (typeof r.min_disk_gib === 'number' && typeof host.freeDisk === 'number' && host.freeDisk < r.min_disk_gib * G) {
    const hostGiB = gib(host.freeDisk / G, host.freeDisk % G === 0);
    out.push('This app needs about ' + r.min_disk_gib + ' GiB of free disk; this server has ' + hostGiB + ' GiB free.');
  }
  return out;
}
