'use client';

/**
 * <HostCareSection>: the Doctor page's "Host care" (host care plan 03,
 * contract §21.16; admins only, as the page): one <ServerHostCard> per
 * server of GET /api/servers that has host care, the primary and the ready
 * or offline workers (a cluster node is not read until plan 05). A 404 still
 * shows no card, and the section (data-hc-section) is hidden while no card
 * shows. If the server list can't be read, the primary's card still shows.
 */
import * as React from 'react';
import { hasHostCare, isWorker } from '../../../lib/host-care/model';
import { useServers } from '../../../lib/hub-settings/servers/queries';
import { ServerHostCard } from './server-host-card';

export function HostCareSection() {
  const q = useServers();
  const titleId = React.useId();
  type Row = { id: string; name: string; kind?: string; state?: string };
  const listed: Row[] = q.data ? q.data.servers || [] : q.isError ? [{ id: 'primary', name: 'primary' }] : [];
  const servers = listed.filter(hasHostCare);
  return (
    <section
      data-hc-section=""
      aria-labelledby={titleId}
      className="space-y-3 [&:not(:has([data-hc-card]))]:hidden"
    >
      <h2 id={titleId} className="text-base font-semibold">
        Host care
      </h2>
      {/* Off is one line per server: no intro while every card is off. */}
      <p data-hc-intro="" className="max-w-3xl text-sm text-text-muted [section:not(:has([data-hc-card]:not([data-hc-off])))>&]:hidden">
        What host care reports from each server&apos;s operating system: updates, reboots, disks and kernel errors.
      </p>
      {servers.map((s) => (
        <ServerHostCard key={s.id} id={s.id} name={s.name || s.id} offline={isWorker(s.id) && s.state === 'offline'} />
      ))}
    </section>
  );
}
