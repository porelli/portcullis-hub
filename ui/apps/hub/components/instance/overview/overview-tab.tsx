'use client';

/**
 * <OverviewTab inst>: the Overview's cards (instance-overview.html). On
 * desktop two columns as drawn: Instance (then Task 5's Addresses) on the
 * left; Containers, Last operation (then Task 6's Server), Sign-in notes
 * and Delete this instance on the right. On the phone one column, with
 * Containers first (the thing you check on a phone). Each layout is its
 * own order in the DOM, so the reading and focus order follow what shows.
 */
import * as React from 'react';
import type { InstanceView } from '@portcullis/api';
import { useMediaQuery } from '@portcullis/ui';
import { useCatalog } from '../../../lib/apps/queries';
import { ContainersCard } from './containers-card';
import { DangerZone } from './danger-zone';
import { InstanceCard } from './instance-card';
import { LastOpCard } from './last-op-card';
import { SignInNotes } from './signin-notes';

const STACK = 'flex min-w-0 flex-col gap-4';

export function OverviewTab({ inst }: { inst: InstanceView }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const { data: catalog } = useCatalog();
  const t = catalog?.[inst.template];

  const instance = <InstanceCard inst={inst} />;
  const containers = <ContainersCard inst={inst} />;
  const lastOp = <LastOpCard id={inst.id} />;
  const notes = <SignInNotes t={t} />;
  const danger = <DangerZone id={inst.id} />;

  if (!wide) {
    return (
      <div data-overview="" className={STACK}>
        {containers}
        {instance}
        {lastOp}
        {notes}
        {danger}
      </div>
    );
  }
  return (
    <div data-overview="" className="grid grid-cols-2 items-start gap-4">
      <div data-overview-col="" className={STACK}>
        {instance}
      </div>
      <div data-overview-col="" className={STACK}>
        {containers}
        {lastOp}
        {notes}
        {danger}
      </div>
    </div>
  );
}
