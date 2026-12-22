'use client';

import { useQuery } from '@tanstack/react-query';
import { api, unwrap } from '@portcullis/api';
import { EmptyState, Mono, NotFound, Skeleton, useQueryParam } from '@portcullis/ui';
import { InstanceUpdatesCard } from '../../../components/updates/instance-updates-card';

/** Instance data from GET /api/instances (hub.InstanceView, contract §11.7). */
interface InstanceData {
  id: string;
  template: string;
  label?: string;
  name?: string;
  [key: string]: unknown;
}

/** useInstance: fetches one instance's data from /api/instances. */
function useInstance(id: string | null) {
  return useQuery({
    queryKey: ['instances', id],
    queryFn: async () => {
      if (!id) return undefined;
      const res = await api.GET('/api/instances', {});
      const instances = (await unwrap<InstanceData[]>(res)) || [];
      return instances.find((i) => i.id === id);
    },
    enabled: !!id,
    staleTime: 30_000, // 30s: the name rarely changes
  });
}

export function Instance() {
  const id = useQueryParam('id');
  const tab = useQueryParam('tab');
  const instance = useInstance(id);

  if (!id) return <NotFound what="instance" />;

  // The display name: instance.name when available, otherwise the id.
  // While loading, show the id as a fallback (never an empty h1).
  const displayName = instance.data?.name || id;
  const isLoading = instance.isPending && !instance.data;

  return (
    <section className="p-4 md:p-6">
      <div className="mb-4">
        <h1 className="truncate text-xl font-semibold" title={displayName}>
          {isLoading ? <Skeleton className="h-7 w-64" /> : displayName}
        </h1>
        <Mono className="mt-1 text-sm text-text-muted">{id}</Mono>
      </div>
      {/* Plan 3 moves the card into the instance page's tab bar. */}
      {tab === 'updates' ? (
        <InstanceUpdatesCard id={id} />
      ) : (
        <EmptyState title="Instance page is coming" description="This page is not built yet." />
      )}
    </section>
  );
}
