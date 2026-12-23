import type { CatalogEntry, RuntimeInfo, UsageView } from '@portcullis/api';

/**
 * Marketplace model: search, categories, filters, badges, compat, resources.
 * Pure functions; no React, no DOM.
 */

/** The category order from web/marketplace.js, with Other last. */
export const CATEGORY_ORDER: string[] = [
  'mail',
  'storage',
  'media',
  'vpn',
  'weird-thing',
  'other',
];

/** The category of a template: its manifest's category slug, or 'other' when it names none. */
export function categoryOf(t: CatalogEntry): string {
  const slug = t.manifest.category || '';
  return slug ? slug : 'other';
}

/** Filters (each is a checkbox; works is hidden when no compat). */
export type MktFilters = {
  works: boolean;
  sso: boolean;
  ai: boolean;
  multi: boolean;
  noweb: boolean;
  installed: boolean;
};

/**
 * matches: t passes the search, the filters and the runtime.
 * The search is a trimmed, case-insensitive plain substring over name, description, id and tags.
 * Never a RegExp built from input (Review Focus 4).
 */
export function matches(
  t: CatalogEntry,
  q: string,
  filters: MktFilters,
  installed: Set<string>,
  runtime: RuntimeInfo
): boolean {
  // Search: a plain substring, normalized (NFKC, lowercase).
  const query = norm(q.trim());
  if (query) {
    const m = t.manifest;
    const hay = norm([m.name, t.id, m.description].concat(m.tags || []).join(' '));
    if (hay.indexOf(query) < 0) return false;
  }

  // Filters (AND logic)
  if (filters.works && t.compat && t.compat.status === 'refused') return false;
  if (filters.sso) {
    const sso = t.manifest.auth.sso;
    if (sso !== true && sso !== 'partial') return false;
  }
  if (filters.ai && !(t.manifest.ai && (t.manifest.ai.mcp || []).length)) return false;
  if (filters.multi && t.manifest.instances !== 'multi') return false;
  if (filters.noweb && !t.routerless) return false;
  if (filters.installed && !installed.has(t.id)) return false;

  return true;
}

/**
 * categoryCounts: the count of templates in each category, following the search and filters.
 * Returns a Record<string, number> where keys are category slugs and values are counts.
 */
export function categoryCounts(
  list: CatalogEntry[],
  q: string,
  filters: MktFilters,
  installed: Set<string>,
  runtime: RuntimeInfo
): Record<string, number> {
  const counts: Record<string, number> = {};

  for (const t of list) {
    if (matches(t, q, filters, installed, runtime)) {
      const cat = categoryOf(t);
      counts[cat] = (counts[cat] || 0) + 1;
    }
  }

  // Sort by category_rank, then label (from CATEGORY_ORDER)
  const sorted: Record<string, number> = {};
  const categories = new Map<string, { rank: number; label: string }>();

  for (const t of list) {
    const cat = categoryOf(t);
    if (!categories.has(cat)) {
      categories.set(cat, { rank: t.category_rank, label: t.category_label || cat });
    }
  }

  // Sort categories by rank, then label
  const sortedCats = Array.from(categories.entries())
    .sort(([slugA, a], [slugB, b]) => {
      if (slugA === 'other') return 1;
      if (slugB === 'other') return -1;
      return a.rank - b.rank || a.label.localeCompare(b.label);
    });

  for (const [slug] of sortedCats) {
    if (counts[slug] !== undefined) {
      sorted[slug] = counts[slug];
    }
  }

  return sorted;
}

/**
 * cardBadges: the badges shown on a template's card and in the drawer.
 * Returns an array of {label, meaning} pairs.
 */
export function cardBadges(t: CatalogEntry): Array<{ label: string; meaning: string }> {
  const a = t.manifest.auth;
  const badges: Array<{ label: string; meaning: string }> = [];

  if (a.sso === true) {
    badges.push({ label: 'SSO', meaning: 'Full Single Sign-On support' });
  } else if (a.sso === 'partial') {
    badges.push({ label: 'SSO*', meaning: 'Partial SSO via proxy auth header' });
  }

  if (t.mail_provider) {
    badges.push({
      label: 'Managed by Portcullis',
      meaning: "Mail is managed in Portcullis (Settings → Mail and the instance's Mail tab), so Portcullis's mail safeguards always apply. A full administrator can open the mail server's own admin screen read-only.",
    });
  } else if (t.routerless) {
    badges.push({
      label: 'No web page',
      meaning: 'This app has no web page: people use it with its own client (see My apps)',
    });
  }

  if (a.group_access) {
    badges.push({ label: 'Group Access', meaning: 'Access restricted by LLDAP group' });
  }
  if (a.group_admin) {
    badges.push({ label: 'Group Admin', meaning: 'Admin role assigned by LLDAP group' });
  }

  if (a.method === 'public') {
    badges.push({ label: 'Public', meaning: 'Public access' });
  } else if (a.method) {
    const noteTitle = noteOf(a);
    badges.push({ label: a.method, meaning: noteTitle || '' });
  }

  if (t.manifest.ai && (t.manifest.ai.mcp || []).length) {
    badges.push({ label: 'AI support', meaning: 'AI support' });
  }

  return badges;
}

/**
 * compatLine: the compat verdict and words for a template.
 * Returns {verdict: 'ok' | 'limited' | 'refused', words: string, reasons: string[]}.
 *
 * Fails closed: while the runtime is unknown (GET /api/runtime hasn't
 * answered, or failed: undefined, null or an empty runtime), the template's
 * own compat (its runtime and verdict) is authoritative, so a refused
 * template stays refused. Only a known, different runtime makes it moot.
 */
export function compatLine(
  t: CatalogEntry,
  runtime: RuntimeInfo | null | undefined
): { verdict: 'ok' | 'limited' | 'refused'; words: string; reasons: string[] } {
  const c = t.compat;
  if (!c || (runtime?.runtime && c.runtime !== runtime.runtime)) {
    return { verdict: 'ok', words: '', reasons: [] };
  }

  if (c.status === 'refused') {
    return { verdict: 'refused', words: "can't run here", reasons: c.reasons || [] };
  }

  if (c.status === 'degraded') {
    return { verdict: 'limited', words: 'works, with limits', reasons: c.reasons || [] };
  }

  return { verdict: 'ok', words: 'works', reasons: [] };
}

/**
 * resourceWarnings: the warnings for a template's resource requirements.
 * Returns an array of warning strings.
 */
export function resourceWarnings(t: CatalogEntry, host: UsageView): string[] {
  const r = t.manifest.resources;
  if (!r) return [];

  const warnings: string[] = [];
  const primary = host.hosts.primary;
  if (!primary) return [];

  if (typeof r.min_memory_mib === 'number' && primary.memory_bytes !== null) {
    const minBytes = r.min_memory_mib * 1048576;
    if (primary.memory_bytes < minBytes) {
      warnings.push(
        `needs ≥ ${fmtMiB(r.min_memory_mib)} RAM more than this server has (${fmtMiB(Math.round(primary.memory_bytes / 1048576))})`
      );
    }
  }

  if (typeof r.min_disk_gib === 'number' && primary.disk_free_bytes !== null) {
    const minBytes = r.min_disk_gib * (1 << 30);
    if (primary.disk_free_bytes < minBytes) {
      warnings.push(
        `needs ≥ ${r.min_disk_gib} GiB free disk more than this server has free (${fmtGiB(primary.disk_free_bytes)})`
      );
    }
  }

  return warnings;
}

/**
 * deepLink: interprets ?filter= and ?id= query params.
 * Returns {category?, id?, note?} where note is the error message for unknown values.
 */
export function deepLink(
  params: { filter?: string; id?: string },
  catalog: CatalogEntry[]
): { category?: string; id?: string; note?: string } {
  if (params.filter) {
    const known = catalog.some(t => categoryOf(t) === params.filter);
    if (known) {
      return { category: params.filter };
    }
    return { note: `No category ${params.filter}: showing all` };
  }

  if (params.id) {
    const known = catalog.some(t => t.id === params.id);
    if (known) {
      return { id: params.id };
    }
    return { note: `No app ${params.id}: showing all` };
  }

  return {};
}

/**
 * isStale: the catalog is stale after 30 minutes.
 */
export function isStale(fetchedAt: number, now: number): boolean {
  return now - fetchedAt > 30 * 60 * 1000;
}

// ── helpers ───────────────────────────────────────────────

/** norm: NFKC, lowercase (a decomposed é matches a precomposed one). */
function norm(v: string): string {
  return v.normalize('NFKC').toLowerCase();
}

/** noteTitle: the sign-in notes' first paragraph, as plain text (the method badge's tooltip). */
function noteOf(a: { notes: string }): string | null {
  const first = (a.notes || '').split(/\n\s*\n/)[0];
  const plain = first ? first.replace(/\s+/g, ' ').trim() : '';
  return plain || null;
}

/** fmtMiB: format MiB as "X MiB" or "X.Y GiB". */
function fmtMiB(mib: number): string {
  if (mib < 1024) return mib + ' MiB';
  const g = mib / 1024;
  return (Number.isInteger(g) ? String(g) : g.toFixed(1)) + ' GiB';
}

/** fmtGiB: format bytes as "X GiB" or "X.Y GiB". */
function fmtGiB(bytes: number): string {
  const g = bytes / (1 << 30);
  return (Number.isInteger(g) ? String(g) : g.toFixed(1)) + ' GiB';
}
