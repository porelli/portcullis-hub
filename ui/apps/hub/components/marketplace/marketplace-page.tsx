'use client';

/**
 * <MarketplacePage>: /apps/marketplace/ (the old #marketplace,
 * marketplace.html): the crumbs and header, the search, the category and
 * filter chips, then the cards grouped by category.
 *
 * ?filter=<category> preselects a category chip; an unknown one shows an
 * inline note and all of them. Details sets ?id=<template>, which opens
 * the drawer (<MktDrawer>); closing it removes ?id=. An unknown ?id=
 * shows an inline note and no drawer.
 *
 * Until GET /api/runtime answers (or when it fails, shown inline), each
 * template's own compat verdict stands, so a refused one is never
 * offered (compatLine fails closed).
 *
 * The cards are keyed by template, so the instances' 15 s poll changes
 * their text in place: the nodes, and the focus, stay (the old cardSig).
 */
import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Search } from 'lucide-react';
import type { CatalogEntry, RuntimeInfo } from '@portcullis/api';
import { Button, Input, Skeleton, useQueryParam } from '@portcullis/ui';
import { plural } from '../../lib/updates/format';
import { categoryCounts, categoryOf, deepLink, matches, type MktFilters } from '../../lib/marketplace/model';
import { useCatalog, useHubStatus, useInstances, useRuntime } from '../../lib/apps/queries';
import { CategoryChips, FilterChips, FILTERS, NO_FILTERS, type CategoryChip } from './mkt-chips';
import { MktCard } from './mkt-card';
import { MktDrawer } from './mkt-drawer';

export const MARKETPLACE_PATH = '/apps/marketplace/';

/** Until GET /api/runtime answers: an empty runtime, so compatLine keeps each template's own verdict. */
const UNKNOWN_RUNTIME: RuntimeInfo = {
  runtime: '',
  verified: false,
  engine: '',
  engine_version: '',
  mismatch: '',
  rootless: false,
  uid_map: null,
  gid_map: null,
  unprivileged_port_start: null,
  selinux: false,
};

function categoryLabel(t: CatalogEntry): string {
  return t.manifest.category ? t.category_label || t.manifest.category : 'Other';
}

/** byOrder (web/marketplace.js) within a category: by name, then id. */
function byName(a: CatalogEntry, b: CatalogEntry): number {
  return (
    (a.manifest.name || '').toLowerCase().localeCompare((b.manifest.name || '').toLowerCase()) || a.id.localeCompare(b.id)
  );
}

export function MarketplacePage() {
  const router = useRouter();
  const params = useSearchParams();
  const filterParam = useQueryParam('filter');
  const catalog = useCatalog();
  const idParam = useQueryParam('id');
  const runtimeQuery = useRuntime();
  const runtime = runtimeQuery.data;
  const { data: status } = useHubStatus();
  const { data: instances } = useInstances();

  const [raw, setRaw] = React.useState('');
  // null: no chip picked yet, ?filter= decides.
  const [picked, setPicked] = React.useState<string | null>(null);
  const [filters, setFilters] = React.useState<MktFilters>(NO_FILTERS);
  // The template whose drawer was last open (a reload that drops it closes the drawer).
  const [shown, setShown] = React.useState<string | null>(null);

  const list = React.useMemo(() => Object.values(catalog.data || {}), [catalog.data]);
  const rt = runtime ?? UNKNOWN_RUNTIME;

  // Installed counts: the instances poll, else the catalog's own list.
  const inUse = React.useMemo(() => {
    const n = new Map<string, number>();
    if (instances) for (const i of instances) n.set(i.template, (n.get(i.template) || 0) + 1);
    else for (const t of list) n.set(t.id, (t.instances || []).length);
    return n;
  }, [instances, list]);
  const installed = React.useMemo(
    () => new Set(Array.from(inUse.entries()).filter(([, n]) => n > 0).map(([id]) => id)),
    [inUse]
  );

  // "Works here" shows only when some template has a verdict; hidden, it isn't applied.
  const withCompat = list.some((t) => t.compat);
  const active: MktFilters = withCompat ? filters : { ...filters, works: false };

  const link = catalog.data && filterParam ? deepLink({ filter: filterParam }, list) : {};
  const cat = picked ?? link.category ?? '';
  const note = picked === null ? link.note : undefined;
  const opened = catalog.data && idParam ? deepLink({ id: idParam }, list) : {};

  // Every category in order (rank, then label; Other last), counted with the search and filters.
  const counts = categoryCounts(list, raw, active, installed);
  const labels = new Map(list.map((t) => [categoryOf(t), categoryLabel(t)]));
  const chips: CategoryChip[] = counts.map(({ slug, count }) => ({ slug, label: labels.get(slug) || slug, count }));
  const total = counts.reduce((a, c) => a + c.count, 0);

  const hits = list.filter((t) => (!cat || categoryOf(t) === cat) && matches(t, raw, active, installed));
  const groups = counts
    .map(({ slug }) => ({ slug, label: labels.get(slug) || slug, items: hits.filter((t) => categoryOf(t) === slug).sort(byName) }))
    .filter((g) => g.items.length);

  const query = raw.trim();
  const activeNames = [
    ...(cat ? [labels.get(cat) || cat] : []),
    ...FILTERS.filter(([k]) => active[k]).map(([, label]) => label),
  ];

  const toggle = (k: keyof MktFilters) => setFilters((f) => ({ ...f, [k]: !f[k] }));
  const clearAll = () => {
    setRaw('');
    setPicked('');
    setFilters(NO_FILTERS);
  };
  const setId = React.useCallback(
    (id: string | null) => {
      const next = new URLSearchParams(params.toString());
      if (id) next.set('id', id);
      else next.delete('id');
      const qs = next.toString();
      router.replace(MARKETPLACE_PATH + (qs ? '?' + qs : ''), { scroll: false });
    },
    [params, router]
  );
  const openDetails = (id: string) => setId(id);
  const closeDetails = () => setId(null);

  // A reload that drops the open drawer's template (web/marketplace.js
  // refresh({reload})) closes the drawer and removes ?id=, with no note:
  // only a deep link to an id that never was shows "No app …".
  if (opened.id && opened.id !== shown) setShown(opened.id);
  else if (!idParam && shown !== null) setShown(null);
  const gone = !!idParam && idParam === shown && !opened.id && !!catalog.data;
  React.useEffect(() => {
    if (gone) setId(null);
  }, [gone, setId]);

  return (
    <section className="min-w-0 space-y-3 p-4 md:p-6">
      <nav aria-label="Breadcrumb" className="text-sm text-text-muted">
        <span>
          <Link href="/apps/" data-goto-tab="apps" className="text-accent underline underline-offset-2">
            Apps
          </Link>
          {' / Add an app'}
        </span>
      </nav>
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">Marketplace</h1>
        {status && (
          <p className="text-sm text-text-muted">
            {plural(status.templates, 'app')} from {plural(status.sources, 'source')} · {status.enabled} installed
          </p>
        )}
      </header>

      <div className="relative w-full md:max-w-xl">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" aria-hidden="true" />
        <Input
          type="search"
          data-mkt-search=""
          aria-label="Search apps"
          placeholder="Search apps by name, description or tag"
          autoComplete="off"
          className="pl-9"
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
        />
      </div>

      <CategoryChips cats={chips} total={total} value={cat} onChange={setPicked} />
      <FilterChips value={active} onToggle={toggle} withCompat={withCompat} />

      {note && (
        <p role="status" className="text-sm text-warn-text">
          {note}
        </p>
      )}

      {opened.note && !gone && (
        <p role="status" data-mkt-id-note="" className="text-sm text-warn-text">
          {opened.note}
        </p>
      )}

      {runtimeQuery.error && (
        <div role="alert" data-mkt-runtime-error="" className="flex flex-wrap items-center gap-2 text-sm text-danger-text">
          <span>Couldn’t read the container runtime: {runtimeQuery.error.message}</span>
          <Button variant="outline" size="sm" onClick={() => void runtimeQuery.refetch()}>
            Try again
          </Button>
        </div>
      )}

      {catalog.error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-danger-text">
          <span>Couldn’t read the templates: {catalog.error.message}</span>
          <Button variant="outline" size="sm" onClick={() => void catalog.refetch()}>
            Try again
          </Button>
        </div>
      )}

      <div aria-live="polite" className="space-y-5">
        {catalog.data ? (
          groups.length ? (
            groups.map((g) => (
              <section key={g.slug} data-mkt-for={g.slug} aria-labelledby={'mkt-cat-' + g.slug} className="space-y-2">
                <h2 id={'mkt-cat-' + g.slug} className="text-sm font-semibold text-text-muted">
                  {g.label}
                </h2>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-[repeat(auto-fill,minmax(330px,1fr))]">
                  {g.items.map((t) => (
                    <MktCard key={t.id} t={t} runtime={rt} inUse={inUse.get(t.id) || 0} onOpen={openDetails} />
                  ))}
                </div>
              </section>
            ))
          ) : (
            <div data-mkt-empty="" className="rounded-lg border border-dashed border-border px-5 py-9 text-center">
              <h3 className="text-base font-semibold text-text">
                {query ? 'No app matches “' + query + '” with these filters.' : 'No app matches these filters.'}
              </h3>
              {activeNames.length > 0 && <p className="mb-3 text-sm text-text-muted">{activeNames.join(' · ')}</p>}
              <Button variant="outline" size="sm" data-mkt-clear="" onClick={clearAll}>
                Clear filters
              </Button>
            </div>
          )
        ) : catalog.error ? null : (
          <Skeleton className="h-40 w-full" />
        )}
      </div>

      {opened.id && <MktDrawer key={opened.id} id={opened.id} onClose={closeDetails} />}
    </section>
  );
}
