'use client';

/**
 * <ContainersCard id>: the containers list (GET /api/templates/status/{id}),
 * refreshed manually with the Refresh button. Shows "<n> of <m> running",
 * then one row per container: <Mono> name, service · state words.
 */
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ContainerStatus } from '@portcullis/api';
import { api, unwrap } from '@portcullis/api';
import { Button, Mono } from '@portcullis/ui';
import { RefreshCw } from 'lucide-react';
import { containerState } from '../../../lib/instance/containers';
import { Card } from './card';

function StatusDot({ tone }: { tone: 'success' | 'warn' | 'danger' | 'muted' | 'info' | 'accent' }) {
  const colors = {
    success: 'bg-success-text',
    warn: 'bg-warn-text',
    danger: 'bg-danger-text',
    muted: 'bg-text-muted',
    info: 'bg-accent',
    accent: 'bg-accent',
  };
  return <span className={`inline-block h-2 w-2 rounded-full ${colors[tone]}`} />;
}

export function ContainersCard({ id }: { id: string }) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['containers', id],
    queryFn: async () => {
      const res = await api.GET('/api/templates/status/{id}', {
        params: { path: { id } },
      });
      return unwrap<ContainerStatus[]>(res);
    },
  });

  const containers = data || [];
  const services = new Map<string, ContainerStatus[]>();
  for (const c of containers) {
    const key = c.service || c.name;
    if (!services.has(key)) services.set(key, []);
    services.get(key)!.push(c);
  }

  const fine = (c: ContainerStatus) => (c.job ? c.job_state === 'done' : c.state === 'running');
  let runningCount = 0;
  services.forEach((cs) => {
    if (cs.every(fine)) runningCount++;
  });

  return (
    <Card data-overview-card="containers">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Containers</h2>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => refetch()}
          disabled={isLoading}
          data-pg-containers-reload
        >
          <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh
        </Button>
      </div>
      <p className="mb-3 text-sm text-text-muted">
        {runningCount} of {services.size} running
      </p>
      {error && (
        <div role="alert" className="text-sm text-danger-text">
          {error.message || 'Failed to load containers'}
        </div>
      )}
      <div data-pg-containers className="space-y-2">
        {containers.length === 0 && !isLoading && <p className="text-sm text-text-muted">No containers found.</p>}
        {containers.map((c) => {
          const state = containerState(c);
          return (
            <div key={c.name} className="flex items-start gap-2 text-sm">
              <StatusDot tone={state.tone} />
              <Mono className="min-w-0 flex-1 truncate text-xs">{c.name}</Mono>
              <span className="text-text-muted">{state.words}</span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
