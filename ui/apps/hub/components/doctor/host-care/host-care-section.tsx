'use client';

/**
 * <HostCareSection>: the Doctor page's "Host care" (host care plan 03,
 * contract §21.16; admins only, as the page): one <ServerHostCard> per
 * server of GET /api/servers. A server the Hub has no host care for yet
 * (404) shows no card, and the section (data-hc-section) is hidden while
 * no card shows. If the server list can't be read, the primary's card
 * still shows.
 */
import * as React from 'react';
import { useServers } from '../../../lib/hub-settings/servers/queries';
import { ServerHostCard } from './server-host-card';

export function HostCareSection() {
  const q = useServers();
  const titleId = React.useId();
  const servers = q.data ? q.data.servers || [] : q.isError ? [{ id: 'primary', name: 'primary' }] : [];
  return (
    <section
      data-hc-section=""
      aria-labelledby={titleId}
      className="space-y-3 [&:not(:has([data-hc-card]))]:hidden"
    >
      <h2 id={titleId} className="text-base font-semibold">
        Host care
      </h2>
      <p className="max-w-3xl text-sm text-text-muted">
        What host care reports from each server&apos;s operating system: updates, reboots, disks and kernel errors.
      </p>
      {servers.map((s) => (
        <ServerHostCard key={s.id} id={s.id} name={s.name || s.id} />
      ))}
    </section>
  );
}
