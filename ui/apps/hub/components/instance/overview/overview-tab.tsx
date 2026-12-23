'use client';

/**
 * <OverviewTab inst>: the Overview's cards (instance-overview.html). On
 * desktop two columns as drawn: Instance and Addresses on the left;
 * Containers, Last operation, Server (when shown), Sign-in notes and
 * Delete this instance on the right. On the phone one column, with
 * Containers first (the thing you check on a phone). Each layout is its
 * own order in the DOM, so the reading and focus order follow what shows;
 * the drafts (the label, the host editor) live in <OverviewDrafts> above
 * both, so switching layouts keeps them (ruling R12).
 */
import * as React from 'react';
import type { InstanceView } from '@portcullis/api';
import { useMediaQuery } from '@portcullis/ui';
import { useCatalog } from '../../../lib/apps/queries';
import { useServers } from '../../../lib/instance/queries';
import { AddressesCard } from './addresses-card';
import { ContainersCard } from './containers-card';
import { DangerZone } from './danger-zone';
import { OverviewDrafts } from './drafts';
import { InstanceCard } from './instance-card';
import { LastOpCard } from './last-op-card';
import { ServerCard } from './server-card';
import { SignInNotes } from './signin-notes';

const STACK = 'flex min-w-0 flex-col gap-4';

export function OverviewTab({ inst }: { inst: InstanceView }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const { data: catalog } = useCatalog();
  const t = catalog?.[inst.template];
  const { data: servers } = useServers();

  const instance = <InstanceCard inst={inst} />;
  const addresses = <AddressesCard inst={inst} />;
  const containers = <ContainersCard inst={inst} />;
  const lastOp = <LastOpCard id={inst.id} />;
  const server = <ServerCard inst={inst} servers={servers} />;
  const notes = <SignInNotes t={t} />;
  const danger = <DangerZone id={inst.id} />;

  // The drafts sit above both layouts: a 768 px crossing remounts the cards, not what is typed (ruling R12).
  return (
    <OverviewDrafts>
      {!wide ? (
        <div data-overview="" className={STACK}>
          {containers}
          {instance}
          {addresses}
          {lastOp}
          {server}
          {notes}
          {danger}
        </div>
      ) : (
        <div data-overview="" className="grid grid-cols-2 items-start gap-4">
          <div data-overview-col="" className={STACK}>
            {instance}
            {addresses}
          </div>
          <div data-overview-col="" className={STACK}>
            {containers}
            {lastOp}
            {server}
            {notes}
            {danger}
          </div>
        </div>
      )}
    </OverviewDrafts>
  );
}
