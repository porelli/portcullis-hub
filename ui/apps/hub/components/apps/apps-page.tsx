'use client';

/**
 * <AppsPage>: /apps/ (the old #apps tab, apps.html): the header (its
 * status line and Add app, which opens the Marketplace), the server-wide
 * alerts (the built-in admin hint, the paused user sweep, drift, missing
 * groups), then the installed instances grouped by app in #apps-root.
 * ?filter=<template> (Marketplace → Show in Apps) shows one app's
 * instances under a "Showing <App> only" chip.
 */
import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { Button, EmptyState, Skeleton, useMediaQuery, useQueryParam } from '@portcullis/ui';
import { attentionIds } from '../../lib/apps/attention';
import { appName, groupRows, headerLine } from '../../lib/apps/model';
import { useCatalog, useDrift, useInstanceOps, useInstances, useMissingGroups } from '../../lib/apps/queries';
import { AdminHint } from './admin-hint';
import { AppsTable } from './apps-table';
import { DriftAlert } from './drift-alert';
import { MissingGroupsAlert } from './missing-groups-alert';
import { UserSweepAlert } from './user-sweep-alert';

export const MARKETPLACE_HREF = '/apps/marketplace/';

/** The Apps list showing one template's instances. */
export function appsFilterHref(template: string): string {
  return '/apps/?filter=' + encodeURIComponent(template);
}

/** A link to the Apps list filtered to template (the old data-apps-filter). */
export function AppsFilterLink({
  template,
  className,
  children,
}: {
  template: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Link href={appsFilterHref(template)} data-apps-filter={template} className={className}>
      {children}
    </Link>
  );
}

function AddApp({ hook, grow }: { hook?: boolean; grow?: boolean }) {
  return (
    <Button asChild size={grow ? 'default' : 'sm'} className={grow ? 'flex-1' : undefined}>
      <Link href={MARKETPLACE_HREF} {...(hook ? { 'data-add-app': '' } : {})}>
        Add app
      </Link>
    </Button>
  );
}

export function AppsPage() {
  const wide = useMediaQuery('(min-width: 768px)');
  const router = useRouter();
  const filter = useQueryParam('filter');
  const { data: instances, error } = useInstances();
  const { data: catalog } = useCatalog();
  const { data: drift } = useDrift();
  const { data: missing } = useMissingGroups();
  const { data: ops } = useInstanceOps();

  const all = instances || [];
  const attention = attentionIds(all, drift, missing, ops);
  const runningOps = Object.values(ops || {}).filter((o) => o.running).length;
  const shown = filter ? all.filter((i) => i.template === filter) : all;
  const filterName = filter ? appName(filter, catalog) : '';
  const clear = () => router.replace('/apps/');

  // A filter with nothing to show: the header has no Add app (apps.html).
  const filteredEmpty = !!filter && !!instances && !shown.length;
  let status = '';
  if (instances) {
    status =
      filteredEmpty
        ? 'Showing ' + filterName + ' only'
        : headerLine(all, attention, runningOps, !wide, filter ? shown.length : undefined);
  }

  return (
    <section className="space-y-4 p-4 md:p-6">
      <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Apps</h1>
          {status && <p className="text-sm text-text-muted">{status}</p>}
        </div>
        {!filteredEmpty && (
          <div className="flex items-center gap-2">
            <AddApp hook grow={!wide} />
          </div>
        )}
      </header>

      <AdminHint />
      <UserSweepAlert />
      <DriftAlert />
      <MissingGroupsAlert />

      {filter && instances && (
        <div>
          <span
            data-apps-chip=""
            className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 pl-3 text-sm"
          >
            Showing {filterName} only
            <Button
              variant="ghost"
              size="sm"
              className="rounded-full"
              style={{ minWidth: 'var(--pc-touch)' }}
              aria-label="Show every app"
              data-apps-filter-clear=""
              onClick={clear}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </span>
        </div>
      )}

      <div id="apps-root">
        {instances ? (
          shown.length ? (
            <AppsTable groups={groupRows(shown, catalog)} attention={attention} ops={ops || {}} />
          ) : filter ? (
            <EmptyState title={filterName + ' has no instances any more.'}>
              <Button variant="outline" size="sm" onClick={clear}>
                Show every app
              </Button>
            </EmptyState>
          ) : (
            <EmptyState title="No apps installed yet" description="“Add app” opens the Marketplace.">
              <AddApp />
            </EmptyState>
          )
        ) : error ? (
          <p role="alert" className="text-sm text-danger-text">
            {error.message || 'Failed'}
          </p>
        ) : (
          <Skeleton className="h-40 w-full" />
        )}
      </div>
    </section>
  );
}
