'use client';

/**
 * <ContainersCard inst>: the instance's containers (GET
 * /api/templates/status/{id}, read while the Overview shows, again on
 * Refresh): "<n> of <m> running", then a row per container: its mono
 * name, then "<service> · <state>" (a dot beside it, never the colour
 * alone). An instance that isn't running says so and reads nothing.
 */
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { api, unwrap, type ContainerStatus, type InstanceView } from '@portcullis/api';
import { Button, Mono, cn } from '@portcullis/ui';
import type { StatusTone } from '../../../lib/apps/model';
import { instStatus } from '../../../lib/apps/model';
import { containerState, containersSummary, pollsStatus } from '../../../lib/instance/containers';
import { OverviewCard } from './card';

const DOT: Record<StatusTone, string> = {
  success: 'bg-success',
  warn: 'bg-warn',
  danger: 'bg-danger',
  info: 'bg-info',
  accent: 'bg-accent',
  muted: 'bg-text-muted',
};

const MUTED = 'text-sm text-text-muted';

export function useContainers(id: string, enabled: boolean) {
  return useQuery({
    queryKey: ['containers', id],
    queryFn: async () =>
      (await unwrap<ContainerStatus[] | null>(
        await api.GET('/api/templates/status/{id}', { params: { path: { id } } })
      )) ?? [],
    enabled,
  });
}

function Rows({ rows }: { rows: ContainerStatus[] }) {
  if (!rows.length) return <p className={MUTED}>No containers found: the app isn&apos;t running.</p>;
  return (
    <ul className="space-y-1.5">
      {rows.map((s, n) => {
        const st = containerState(s);
        return (
          <li key={(s.name || s.service) + n} data-ctr="" className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm">
            <span data-ctr-tone={st.tone} aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-full', DOT[st.tone])} />
            {s.name ? (
              <Mono className="min-w-0 break-all text-xs">{s.name}</Mono>
            ) : (
              <span className="text-text-muted">(none)</span>
            )}
            <span className={st.tone === 'danger' ? 'text-danger-text' : st.tone === 'warn' ? 'text-warn-text' : 'text-text-muted'}>
              {st.words}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function ContainersCard({ inst }: { inst: InstanceView }) {
  const running = pollsStatus(inst);
  const { data, error, isFetching, refetch } = useContainers(inst.id, running);
  const sum = data && data.length ? containersSummary(data) : null;

  let body: React.ReactNode;
  if (!running) body = <p className={MUTED}>Not running: {instStatus(inst).text}.</p>;
  else if (error)
    body = (
      <div role="alert" className="text-sm text-danger-text">
        {error.message || 'The containers could not be read.'}
      </div>
    );
  else if (!data) body = <p className={MUTED}>Loading…</p>;
  else body = <Rows rows={data} />;

  return (
    <OverviewCard
      title="Containers"
      data-overview-card="containers"
      action={
        <Button
          variant="ghost"
          size="sm"
          data-pg-containers-reload=""
          disabled={!running || isFetching}
          onClick={() => void refetch()}
        >
          <RefreshCw className={cn('h-4 w-4', isFetching && 'motion-safe:animate-spin')} aria-hidden="true" />
          Refresh
        </Button>
      }
    >
      {sum && <p className="-mt-2 mb-3 text-sm text-text-muted">{sum.n + ' of ' + sum.m + ' running'}</p>}
      <div data-pg-containers="">{body}</div>
    </OverviewCard>
  );
}
