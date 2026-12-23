import type { CatalogEntry, RuntimeInfo, UsageView } from '@portcullis/api';

/**
 * Marketplace model: search, categories, filters, badges, compat, resources.
 * Pure functions; no React, no DOM.
 */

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
 * matches: t passes the search and the filters ("Works here" reads the
 * template's own verdict, which the Hub judged for its runtime).
 * The search is a trimmed, case-insensitive plain substring over name, description, id and tags.
 * Never a RegExp built from input (Review Focus 4).
 */
export function matches(t: CatalogEntry, q: string, filters: MktFilters, installed: Set<string>): boolean {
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
 * categoryCounts: every category of list, in order (the Hub's
 * category_rank, then label; Other last), each with the count of its
 * templates that pass the search and filters (0 when none does).
 */
export function categoryCounts(
  list: CatalogEntry[],
  q: string,
  filters: MktFilters,
  installed: Set<string>
): Array<{ slug: string; count: number }> {
  const cats = new Map<string, { rank: number; label: string; count: number }>();
  for (const t of list) {
    const slug = categoryOf(t);
    let c = cats.get(slug);
    if (!c) {
      c = { rank: t.category_rank, label: t.category_label || slug, count: 0 };
      cats.set(slug, c);
    }
    if (matches(t, q, filters, installed)) c.count++;
  }
  return Array.from(cats.entries())
    .sort(([slugA, a], [slugB, b]) => {
      if (slugA === 'other') return 1;
      if (slugB === 'other') return -1;
      return a.rank - b.rank || a.label.localeCompare(b.label);
    })
    .map(([slug, c]) => ({ slug, count: c.count }));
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
 * Returns {verdict, words, reasons}; verdict is the Hub's own status
 * (internal/templates: ok | degraded | refused), degraded in the
 * mockup's words "works, with limits".
 *
 * Fails closed: while the runtime is unknown (GET /api/runtime hasn't
 * answered, or failed: undefined, null or an empty runtime), the template's
 * own compat (its runtime and verdict) is authoritative, so a refused
 * template stays refused. Only a known, different runtime makes it moot.
 */
export function compatLine(
  t: CatalogEntry,
  runtime: RuntimeInfo | null | undefined
): { verdict: 'ok' | 'degraded' | 'refused'; words: string; reasons: string[] } {
  const c = t.compat;
  if (!c || (runtime?.runtime && c.runtime !== runtime.runtime)) {
    return { verdict: 'ok', words: '', reasons: [] };
  }

  if (c.status === 'refused') {
    return { verdict: 'refused', words: "can't run here", reasons: c.reasons || [] };
  }

  if (c.status === 'degraded') {
    return { verdict: 'degraded', words: 'works, with limits', reasons: c.reasons || [] };
  }

  return { verdict: 'ok', words: 'works', reasons: [] };
}

/**
 * A resource need ("needs ≥ 4 GiB RAM") and, when this server falls short,
 * its warning ("more than this server has (3 GiB)"; '' otherwise). The
 * sentence the old UI showed is need + ' ' + warn.
 */
export type ResourceNeed = { need: string; warn: string };

/**
 * resourceNeeds: each resource the template declares, in the old order
 * (RAM, then free disk), with its warning when host (GET /api/usage; not
 * read yet = undefined, no warning) has less.
 */
export function resourceNeeds(t: CatalogEntry, host: UsageView | undefined): ResourceNeed[] {
  const r = t.manifest.resources;
  if (!r) return [];
  const primary = host?.hosts.primary;
  const out: ResourceNeed[] = [];

  if (typeof r.min_memory_mib === 'number') {
    const mem = primary?.memory_bytes;
    const short = typeof mem === 'number' && mem < r.min_memory_mib * 1048576;
    out.push({
      need: `needs ≥ ${fmtMiB(r.min_memory_mib)} RAM`,
      warn: short ? `more than this server has (${fmtMiB(Math.round(mem / 1048576))})` : '',
    });
  }

  if (typeof r.min_disk_gib === 'number') {
    const free = primary?.disk_free_bytes;
    const short = typeof free === 'number' && free < r.min_disk_gib * (1 << 30);
    out.push({
      need: `needs ≥ ${r.min_disk_gib} GiB free disk`,
      warn: short ? `more than this server has free (${fmtGiB(free)})` : '',
    });
  }

  return out;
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

/** fmtMiB (web/marketplace.js): format MiB as "X MiB" or "X.Y GiB". */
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
