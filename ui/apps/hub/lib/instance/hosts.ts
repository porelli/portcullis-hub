/**
 * The host editor's model (contract §11.3, §11.7; the old hostRows,
 * hostProblem and fillHostsForDomain): one row per host router of the
 * template, fixed routers read-only once the instance exists, the
 * hostnames a domain would get, and the checks the old UI made before
 * sending (the Hub checks again). Plain strings only.
 */
import type { CatalogEntry, DomainView } from '@portcullis/api';

/** One DNS label (the old HOST_LABEL_RE). */
export const HOST_LABEL_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export interface HostRow {
  router: string;
  /** The label this instance's default hostname uses on any domain ("" = none fits). */
  subdomain: string;
  /** The hostname the row starts with. */
  value: string;
  /** hosts.immutable names the router. */
  immutable: boolean;
  /** Immutable and the instance exists: read-only. */
  fixed: boolean;
  note?: string;
}

/** A domain the editor offers: the main one, then the added ones (assignable = ready). */
export interface HostDomain {
  name: string;
  main: boolean;
  state?: string;
  assignable: boolean;
}

/** The old normHost: trimmed, lowercase, no trailing dot. */
export function normHost(h: string | undefined | null): string {
  return String(h || '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
}

/**
 * The Hub's default label of router subdomain sub for instance id
 * (hub.DefaultHosts): sub itself for the default instance, else
 * "<sub>-<suffix>" with the suffix cut so the label fits 63 characters
 * ("" when there's no room or it isn't a valid label).
 */
export function defaultLabel(sub: string, templateId: string, id: string): string {
  if (id === templateId) return sub;
  let suffix = id.startsWith(templateId + '-') && id.length > templateId.length + 1 ? id.slice(templateId.length + 1) : id;
  const max = 63 - sub.length - 1;
  if (suffix.length > max) {
    if (max < 1) return '';
    suffix = suffix.slice(0, max).replace(/-+$/, '');
    if (!suffix) return '';
  }
  const label = sub + '-' + suffix;
  return HOST_LABEL_RE.test(label) ? label : '';
}

/** The template's host rows, by router name; id is the instance's (default: the template's own). */
export function hostRows(t: CatalogEntry, hosts: Record<string, string>, existing: boolean, id: string = t.id): HostRow[] {
  const app = t.manifest.name || t.id;
  const immutable = new Set((t.manifest.hosts && t.manifest.hosts.immutable) || []);
  const routers = t.host_routers || {};
  return Object.keys(routers)
    .sort()
    .map((router) => {
      const fixed = immutable.has(router) && existing;
      const row: HostRow = {
        router,
        subdomain: defaultLabel(routers[router]!, t.template || t.id, id),
        value: (hosts && hosts[router]) || '',
        immutable: immutable.has(router),
        fixed,
      };
      if (row.immutable)
        row.note = existing
          ? 'Fixed: ' + app + " binds its data to this hostname; it can't change once the instance exists."
          : 'Choose carefully: ' + app + " binds its data to this hostname; it can't change after creation.";
      return row;
    });
}

/** Each row's hostname on domain: "<subdomain>.<domain>"; fixed rows and rows with no default keep their value. */
export function fillHostnames(rows: HostRow[], domain: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) out[r.router] = r.fixed || !r.subdomain ? r.value : r.subdomain + '.' + normHost(domain);
  return out;
}

/** True when a and b name another hostname for some router (normalised; missing = ""). */
export function diffHosts(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) if (normHost((a || {})[k]) !== normHost((b || {})[k])) return true;
  return false;
}

/** The main domain first, then the added ones by name (hub.InstanceDomains). */
export function hostDomains(main: string, list: DomainView[] | undefined): HostDomain[] {
  const m = normHost(main);
  const out: HostDomain[] = [{ name: m, main: true, assignable: true }];
  const added = (list || [])
    .map((d) => ({ name: normHost(d.name), state: d.state }))
    .filter((d) => d.name && d.name !== m)
    .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
  for (const d of added) out.push({ name: d.name, main: false, state: d.state, assignable: d.state === 'ready' });
  return out;
}

/** An option's words: "example.org (main)", or " — not ready (<state>)" for one that can't take hosts yet. */
export function domainOptionText(d: HostDomain): string {
  return d.name + (d.main ? ' (main)' : d.assignable ? '' : ' — not ready (' + (d.state || '?') + ')');
}

/**
 * A hostname the Hub would refuse, said before sending (the old
 * hostProblem): one label under a domain, added domains only when ready
 * (keep: the instance has it now). "" when fine.
 */
export function hostProblem(router: string, host: string, domains: HostDomain[], keep: boolean): string {
  host = normHost(host);
  if (!host) return router + ': a hostname is required';
  const main = domains.find((d) => d.main);
  const extra = domains.find((d) => !d.main && (host === d.name || host.endsWith('.' + d.name)));
  if (extra) {
    const rest = host === extra.name ? '' : host.slice(0, -extra.name.length - 1);
    if (rest && !HOST_LABEL_RE.test(rest))
      return (
        router + ': ' + host + ' — only ' + extra.name + ' or <label>.' + extra.name +
        " (the domain's website certificate covers one label)"
      );
    if (!extra.assignable && !keep)
      return (
        router + ': ' + host + ' — domain ' + extra.name + ' is not ready yet (' + (extra.state || 'not ready') +
        '): its records or website certificate (HTTPS) are not OK'
      );
    return '';
  }
  if (main && host.endsWith('.' + main.name)) {
    const label = host.slice(0, -main.name.length - 1);
    if (!HOST_LABEL_RE.test(label))
      return router + ': ' + host + ' — only <label>.' + main.name + '; deeper names need an added domain';
    return '';
  }
  return router + ': ' + host + ' is neither <label>.' + (main ? main.name : 'main domain') + ' nor on an added domain';
}
