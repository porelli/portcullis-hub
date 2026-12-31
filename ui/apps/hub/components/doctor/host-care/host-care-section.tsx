'use client';

/**
 * <HostCareSection>: the Doctor page's "Host care" (host care plans 03 and
 * 05, contract §21.16; admins only, as the page): one <ServerHostCard> per
 * server of GET /api/servers that has host care: the primary on Docker or
 * Podman (workers come with plan 04), every cluster node on Kubernetes,
 * where the primary is no host (the install host is one of the nodes) and
 * a node still enrolling gets no card yet. A 404 still shows no card, and
 * the section (data-hc-section) is hidden while no card shows. If the
 * server list can't be read, the primary's card still shows.
 */
import * as React from 'react';
import { useServers } from '../../../lib/hub-settings/servers/queries';
import { clusterMode, isClusterNode } from '../../../lib/hub-settings/servers/model';
import { ServerHostCard } from './server-host-card';

export function HostCareSection() {
  const q = useServers();
  const titleId = React.useId();
  const listed = q.data ? q.data.servers || [] : q.isError ? [{ id: 'primary', name: 'primary', kind: undefined, state: undefined }] : [];
  const kube = clusterMode(q.data);
  // A node still enrolling has no host yet: nodeadm doesn't list it.
  const servers = kube
    ? listed.filter((s) => isClusterNode(s) && s.state !== 'enrolling')
    : listed.filter((s) => s.id === 'primary');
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
        <ServerHostCard key={s.id} id={s.id} name={s.name || s.id} kube={kube} nodes={kube ? servers.length : undefined} />
      ))}
    </section>
  );
}
