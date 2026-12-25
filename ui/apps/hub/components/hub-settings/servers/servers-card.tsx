'use client';

/**
 * <ServersCard page error onRetry kube flash …actions> (was web/servers.js
 * listHtml; Servers mockup, servers_card): Settings → Servers' one card
 * (id "servers", data-servers).
 *
 * - The title: "Servers" with Add a server…, or "Cluster nodes" with Add a
 *   cluster node… on Kubernetes (data-srv-act="add", the lock icon: a
 *   fresh sign-in follows in Task 6), and the mockup's sub line.
 * - Docker / Podman: a DataTable of Server (bold name, <Mono> id, the
 *   engine line, the problem line), State, "CPUs · memory · free space",
 *   #Instances, Last contact, Scheduled backups and the actions.
 * - Kubernetes: Node, State, "Role · class · site", "CPUs · memory",
 *   #Instances and the actions.
 * - Each row is data-server="<id>" and holds a hidden
 *   <span data-server-detail="<id>"> (the old detail row's hook, kept as
 *   the Settings sheet's anchor).
 * - The actions: Settings… (data-srv-act="details") on every row, then
 *   Stop enrolment (data-srv-act="stop-enrol") on an enrolling row (as
 *   the old listHtml; ruling R15), and the ⋯ <ServerMenu> on every server
 *   but the primary.
 * - Below md each server is a card as drawn, every action visible.
 * - A failed read: "The servers couldn't be loaded: <status> <message>."
 *   with Try again (role="alert").
 *
 * The problem line is problemWords() of problem.code, with the alert
 * icon. Without a problem, a non-empty error (enrolling, removing,
 * revoked) is a plain muted note (ruling R14): shown, never read. Every
 * server value is a text node (Review Focus 3) and every line wraps.
 *
 * Stop enrolment is a write (no fresh sign-in): POST
 * /api/servers/{id}/op/stop, then the servers are read again
 * (invalidateServers); a refusal stays under that row. The other actions
 * are the caller's callbacks (Tasks 5–7).
 */
import * as React from 'react';
import { AlertTriangle, Lock, Plus } from 'lucide-react';
import type { ColumnDef } from '@tanstack/react-table';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type ServerView, type ServersPage } from '@portcullis/api';
import { Badge, Button, DataTable, Mono, cn } from '@portcullis/ui';
import {
  bytes,
  clusterMode,
  engineText,
  freeText,
  isPrimary,
  lastContactText,
  problemWords,
  scheduleText,
  serverActions,
  stateBadge,
} from '../../../lib/hub-settings/servers/model';
import { invalidateServers } from '../../../lib/hub-settings/servers/queries';
import { shownRefusal } from '../../../lib/hub-settings/refusal';
import { useHubTime, useNow } from '../../../lib/time/hub-time';
import { SectionError } from '../../access/section-error';
import { SettingsCard } from '../settings-card';
import { ServerMenu } from './server-menu';

export const SERVERS_SUB = 'The primary and the worker servers your apps can run on.';
export const NODES_SUB = 'Kubernetes: every machine is a cluster node. Adding, revoking and removing a node need a fresh sign-in.';
export const SERVERS_FOOT =
  'A server’s Settings… has its name, Local networks and scheduled backups. Adding, revoking and removing a server need a fresh sign-in.';

const WRAP = '[overflow-wrap:anywhere]';

export interface ServerActions {
  onAdd?: () => void;
  onSettings?: (id: string) => void;
  onRevoke?: (s: ServerView) => void;
  onRemove?: (s: ServerView) => void;
}

export interface ServersCardProps extends ServerActions {
  page?: ServersPage;
  error?: Error | null;
  onRetry?: () => void;
  /** Kubernetes (the runtime): the cluster nodes' words before the list is read. */
  kube?: boolean;
}

type Short = (iso: string) => string;

function StateBadge({ state }: { state: string }) {
  const b = stateBadge(state);
  return (
    <Badge variant={b.tone} className="align-middle">
      {b.word}
    </Badge>
  );
}

/** The problem line (with the alert icon), or R14's muted note, or nothing. */
function Problem({ s, short }: { s: ServerView; short: Short }) {
  const now = useNow();
  const words = problemWords(s, short, now);
  if (words) {
    return (
      <div data-srv-problem="" data-srv-line="" className={cn('mt-1 flex items-start gap-1 text-xs text-warn-text', WRAP)}>
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0">{words}</span>
      </div>
    );
  }
  if (!s.problem && s.error) {
    return (
      <div data-srv-note="" data-srv-line="" className={cn('mt-1 text-xs text-text-muted', WRAP)}>
        {s.error}
      </div>
    );
  }
  return null;
}

/** The Stop enrolment write and its refusals, per server. */
function useStopEnrol() {
  const qc = useQueryClient();
  const [refused, setRefused] = React.useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: async (id: string) => unwrap(await api.POST('/api/servers/{id}/op/stop', { params: { path: { id } }, body: {} })),
    onMutate: (id) => setRefused(({ [id]: _gone, ...rest }) => rest),
    onError: (err, id) => {
      const r = shownRefusal(err);
      if (r) setRefused((cur) => ({ ...cur, [id]: r.text }));
    },
    onSettled: () => invalidateServers(qc),
  });
  return { stop: (id: string) => m.mutate(id), busy: m.isPending ? m.variables : undefined, refused };
}

type Stop = ReturnType<typeof useStopEnrol>;

function Refusal({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <p data-srv-refusal="" role="alert" className={cn('mt-1 text-xs text-danger-text', WRAP)}>
      {text}
    </p>
  );
}

/** Settings…, Stop enrolment while enrolling, the ⋯ menu, and the detail anchor. */
function Actions({ s, actions, stop, sm }: { s: ServerView; actions: ServerActions; stop: Stop; sm?: boolean }) {
  const can = serverActions(s);
  const size = sm ? 'sm' : 'default';
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Button type="button" variant="outline" size={size} data-srv-act="details" onClick={() => actions.onSettings?.(s.id)}>
        Settings…
      </Button>
      {can.stopEnrol ? (
        <Button
          write
          type="button"
          variant="outline"
          size={size}
          data-srv-act="stop-enrol"
          disabled={stop.busy === s.id}
          onClick={() => stop.stop(s.id)}
        >
          Stop enrolment
        </Button>
      ) : null}
      {isPrimary(s) ? null : <ServerMenu server={s} onRevoke={() => actions.onRevoke?.(s)} onRemove={() => actions.onRemove?.(s)} />}
      <span data-server-detail={s.id} hidden />
    </span>
  );
}

function NameCell({ s, short, stop, engine }: { s: ServerView; short: Short; stop: Stop; engine: boolean }) {
  return (
    <div className={cn('min-w-[12rem] max-w-[22rem]', WRAP)}>
      <b>{s.name}</b> <Mono className="text-xs text-text-muted">{s.id}</Mono>
      {engine ? <div className="mt-0.5 text-xs text-text-muted">{engineText(s)}</div> : null}
      <Problem s={s} short={short} />
      <Refusal text={stop.refused[s.id]} />
    </div>
  );
}

const count = (n: number, one: string, many: string) => n + ' ' + (n === 1 ? one : many);
const cpuMem = (s: ServerView) => (s.cpus ? s.cpus + ' · ' + bytes(s.mem_bytes) : '');

/** One server as a phone card (the mockup's srow). */
function ServerCardRow({ s, kube, actions, stop }: { s: ServerView; kube: boolean; actions: ServerActions; stop: Stop }) {
  const { short, date } = useHubTime();
  const n = (s.instances || []).length;
  const lines: string[] = [engineText(s)];
  if (kube) {
    lines.push([cpuMem(s), count(n, 'instance', 'instances')].filter(Boolean).join(' · '));
  } else {
    const free = freeText(s);
    if (free.length) lines.push(free.join(' · '));
    const lc = lastContactText(s, short, date);
    const contact = !isPrimary(s) && lc.main !== '—' && lc.main !== 'waiting for the join' ? ' · last contact ' + lc.main : '';
    lines.push(count(n, 'instance', 'instances') + ' · backups ' + scheduleText(s.backup_schedule) + contact);
  }
  return (
    <div data-srv-card="" className="min-w-0 space-y-1 rounded-lg border border-border bg-surface p-3">
      <div data-srv-line="" className={cn('flex flex-wrap items-center gap-x-1 gap-y-1', WRAP)}>
        <b className="min-w-0">{s.name}</b> <Mono className={cn('min-w-0 text-xs text-text-muted', WRAP)}>{s.id}</Mono> ·{' '}
        <StateBadge state={s.state} />
      </div>
      {lines.map((l, i) => (
        <div key={i} data-srv-line="" className={cn('text-sm text-text-muted', WRAP)}>
          {l}
        </div>
      ))}
      <Problem s={s} short={short} />
      <Refusal text={stop.refused[s.id]} />
      <div className="pt-1">
        <Actions s={s} actions={actions} stop={stop} />
      </div>
    </div>
  );
}

export function ServersCard({ page, error, onRetry, kube: kubeHint, ...actions }: ServersCardProps) {
  const { short, date } = useHubTime();
  const stop = useStopEnrol();
  const kube = page ? clusterMode(page) || !!kubeHint : !!kubeHint;
  const list = page?.servers ?? [];

  const name: ColumnDef<ServerView> = {
    id: 'name',
    header: kube ? 'Node' : 'Server',
    cell: ({ row: { original: s } }) => <NameCell s={s} short={short} stop={stop} engine={!kube} />,
  };
  const state: ColumnDef<ServerView> = {
    id: 'state',
    header: 'State',
    cell: ({ row: { original: s } }) => <StateBadge state={s.state} />,
  };
  const instances: ColumnDef<ServerView> = {
    id: 'instances',
    header: '#Instances',
    cell: ({ row: { original: s } }) => <span className="tabular-nums">{(s.instances || []).length}</span>,
  };
  const acts: ColumnDef<ServerView> = {
    id: 'actions',
    header: () => <span className="sr-only">Actions</span>,
    cell: ({ row: { original: s } }) => <Actions s={s} actions={actions} stop={stop} sm />,
  };
  const columns: ColumnDef<ServerView>[] = kube
    ? [
        name,
        state,
        {
          id: 'placement',
          header: 'Role · class · site',
          cell: ({ row: { original: s } }) => <span className={cn('text-xs', WRAP)}>{engineText(s)}</span>,
        },
        {
          id: 'cpu',
          header: 'CPUs · memory',
          cell: ({ row: { original: s } }) => <span className="whitespace-nowrap tabular-nums">{cpuMem(s) || '—'}</span>,
        },
        instances,
        acts,
      ]
    : [
        name,
        state,
        {
          id: 'resources',
          header: 'CPUs · memory · free space',
          cell: ({ row: { original: s } }) => {
            const [first, ...rest] = freeText(s);
            if (!first) return <span>—</span>;
            return (
              <div className="whitespace-nowrap text-xs">
                <div>{first}</div>
                {rest.map((l) => (
                  <div key={l} className="text-text-muted">
                    {l}
                  </div>
                ))}
              </div>
            );
          },
        },
        instances,
        {
          id: 'contact',
          header: 'Last contact',
          cell: ({ row: { original: s } }) => {
            const lc = lastContactText(s, short, date);
            return (
              <div className="text-xs">
                <div className="whitespace-nowrap">{lc.main}</div>
                {lc.sub ? <div className={cn('max-w-[14rem] text-text-muted', WRAP)}>{lc.sub}</div> : null}
              </div>
            );
          },
        },
        {
          id: 'schedule',
          header: 'Scheduled backups',
          cell: ({ row: { original: s } }) => <span className="text-xs">{scheduleText(s.backup_schedule)}</span>,
        },
        acts,
      ];

  let body: React.ReactNode;
  if (error && !page) {
    body = <SectionError what="servers" error={error} onRetry={() => onRetry?.()} />;
  } else if (!page) {
    body = <p className="text-sm text-text-muted">Loading the servers…</p>;
  } else {
    body = (
      <div className="space-y-3">
        <DataTable
          columns={columns}
          data={list}
          rowProps={(s) => ({ 'data-server': s.id })}
          renderCard={(s) => <ServerCardRow s={s} kube={kube} actions={actions} stop={stop} />}
        />
        {kube ? null : <p className="text-xs text-text-muted">{SERVERS_FOOT}</p>}
      </div>
    );
  }

  const add = page ? (
    <Button write type="button" variant="outline" size="sm" data-srv-act="add" onClick={() => actions.onAdd?.()}>
      <Plus className="h-4 w-4" aria-hidden="true" />
      {kube ? 'Add a cluster node…' : 'Add a server…'}
      <Lock className="h-4 w-4" aria-hidden="true" />
    </Button>
  ) : null;

  return (
    <SettingsCard
      id="servers"
      data-servers=""
      title={kube ? 'Cluster nodes' : 'Servers'}
      sub={kube ? NODES_SUB : SERVERS_SUB}
      actions={add}
    >
      {body}
    </SettingsCard>
  );
}
