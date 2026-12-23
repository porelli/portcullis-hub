'use client';

/**
 * <MissingPage id>: no instance id (the old renderMissingPage): a template
 * that isn't installed offers Install…, anything else says there is no
 * such instance, with Back to Apps. It also fires when the instance is
 * deleted elsewhere while its page is open, so it forgets every unsaved
 * draft first: a dirty tab never traps the admin here (Review Focus 1).
 * After a delete from this Hub it shows the delete's result instead.
 */
import * as React from 'react';
import Link from 'next/link';
import { Button, Mono, Skeleton } from '@portcullis/ui';
import { appName } from '../../lib/apps/model';
import { useCatalog } from '../../lib/apps/queries';
import { useSetupLauncher } from '../apps/launchers';
import { DeletedResult, useDeletedResult } from '../delete/deleted-result';
import { useClearLeaveGuards } from './leave-guard';

function Crumbs({ app }: { app?: string }) {
  return (
    <nav aria-label="Breadcrumb" className="text-sm text-text-muted">
      <Link href="/apps/" data-goto-tab="apps" className="text-accent underline-offset-2 hover:underline">
        Apps
      </Link>{' '}
      / {app}
    </nav>
  );
}

export function MissingPage({ id }: { id: string }) {
  const { data: catalog, isPending } = useCatalog();
  const setup = useSetupLauncher();
  const clear = useClearLeaveGuards();
  const { result: deleted } = useDeletedResult(id);
  React.useEffect(() => clear(), [clear]);

  if (deleted) return <DeletedResult id={id} result={deleted} />;

  // Which of the two it is depends on the catalog: wait for it (an
  // unreadable catalog says there is no such instance).
  if (isPending) return <Skeleton className="h-24" />;
  const t = catalog && catalog[id];
  if (t) {
    const name = appName(id, catalog);
    return (
      <div className="space-y-4" data-missing-page="not-installed">
        <Crumbs app={name} />
        <h1 className="text-xl font-semibold">{name} isn&apos;t installed.</h1>
        <Button write size="sm" data-install={id} onClick={() => setup.open(id)}>
          Install…
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-4" data-missing-page="unknown">
      <Crumbs />
      <h1 className="break-words text-xl font-semibold">
        There is no instance <Mono>{id}</Mono>.
      </h1>
      <Button asChild variant="outline" size="sm">
        <Link href="/apps/" data-goto-tab="apps">
          Back to Apps
        </Link>
      </Button>
    </div>
  );
}
