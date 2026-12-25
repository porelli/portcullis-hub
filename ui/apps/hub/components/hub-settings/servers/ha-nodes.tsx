'use client';

/**
 * The HA page's Nodes and Sites cards (was web/ha.js nodesHtml and
 * sitesHtml; the mockup's ha_content).
 *
 * - <HANodes v>: the Nodes card (data-ha-nodes). Columns Node (<Mono>),
 *   Role, Class, Site ("no record" without one), Ready (Ready / Not
 *   ready), Fencing (watchdog / none), "If it fails (N−1)"
 *   (data-n1-level="<lv>" with its word: levelOf, so anything outside the
 *   list is red "unknown") and Maintenance (data-ha-maint-cell, the
 *   <HAMaintenance> cell). Each row is data-ha-node="<name>". With HA on,
 *   the footer is the maintenance sentence. Below md, one card per node
 *   as drawn: "<name> · role · class · site", the Ready badge, "fencing:
 *   … · if it fails: … · maintenance until …" and the action.
 * - <HASites sites>: the Sites card (data-ha-sites), on desktop only (the
 *   mockup leaves it off the phone): rows data-ha-site="<name>", the
 *   primary badge, the members as <Mono>, the gateway ("none" in red
 *   without one) and the worst round trip ("—" without one).
 *
 * Every value from the Hub is a text node and wraps (Review Focus 3).
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import type { HANode, HASite, HAView } from '@portcullis/api';
import { Badge, DataTable, Mono, cn, useMediaQuery } from '@portcullis/ui';
import { levelOf } from '../../../lib/hub-settings/servers/ha';
import { useHubTime } from '../../../lib/time/hub-time';
import { SettingsCard } from '../settings-card';
import { HAMaintenance, shortOr } from './ha-maintenance';

const WRAP = '[overflow-wrap:anywhere]';

export const MAINT_FOOT =
  'Maintenance: before a planned reboot. The node is drained and never fenced while it lasts (2 hours at most); turn it off once the node is Ready again.';

const Ready = ({ n }: { n: HANode }) => <Badge variant={n.ready ? 'success' : 'danger'}>{n.ready ? 'Ready' : 'Not ready'}</Badge>;

function Level({ n }: { n: HANode }) {
  const lv = levelOf(n.n_minus_1);
  return (
    <span data-n1-level={lv.level} className="inline-flex">
      <Badge variant={lv.tone}>{lv.word}</Badge>
    </span>
  );
}

function MaintCell({ n, v }: { n: HANode; v: HAView }) {
  return (
    <div data-ha-maint-cell="" className="min-w-0">
      <HAMaintenance node={n} v={v} />
    </div>
  );
}

/** One node as a phone card (the mockup's srow). */
function NodeCard({ n, v }: { n: HANode; v: HAView }) {
  const { short } = useHubTime();
  const lv = levelOf(n.n_minus_1);
  const until = n.maintenance ? shortOr(short, n.maintenance.until) : '';
  return (
    <div className="min-w-0 space-y-1 rounded-lg border border-border bg-surface p-3">
      <div className={cn('flex flex-wrap items-center gap-x-2 gap-y-1', WRAP)}>
        <span className="min-w-0">
          <Mono className={WRAP}>{n.name}</Mono> · {n.role} · {n.class} · {n.site || 'no record'}
        </span>
        <Ready n={n} />
      </div>
      <div className={cn('text-sm text-text-muted', WRAP)}>
        fencing: {n.fencing ? 'watchdog' : 'none'} · if it fails: <span data-n1-level={lv.level}>{lv.word}</span>
        {until ? ' · maintenance until ' + until : ''}
      </div>
      {v.enabled ? (
        <div className="pt-1">
          <MaintCell n={n} v={v} />
        </div>
      ) : null}
    </div>
  );
}

export function HANodes({ v }: { v: HAView }) {
  const nodes = v.nodes || [];
  const columns: ColumnDef<HANode>[] = [
    {
      id: 'node',
      header: 'Node',
      cell: ({ row: { original: n } }) => <Mono className={cn('inline-block max-w-[14rem]', WRAP)}>{n.name}</Mono>,
    },
    { id: 'role', header: 'Role', cell: ({ row: { original: n } }) => <span className={WRAP}>{n.role}</span> },
    { id: 'class', header: 'Class', cell: ({ row: { original: n } }) => <span className={WRAP}>{n.class}</span> },
    {
      id: 'site',
      header: 'Site',
      cell: ({ row: { original: n } }) =>
        n.site ? <span className={WRAP}>{n.site}</span> : <span className="text-text-muted">no record</span>,
    },
    { id: 'ready', header: 'Ready', cell: ({ row: { original: n } }) => <Ready n={n} /> },
    {
      id: 'fencing',
      header: 'Fencing',
      cell: ({ row: { original: n } }) => <Badge variant={n.fencing ? 'success' : 'warn'}>{n.fencing ? 'watchdog' : 'none'}</Badge>,
    },
    { id: 'n1', header: 'If it fails (N−1)', cell: ({ row: { original: n } }) => <Level n={n} /> },
    { id: 'maint', header: 'Maintenance', cell: ({ row: { original: n } }) => <MaintCell n={n} v={v} /> },
  ];
  return (
    <SettingsCard id="ha-nodes" title="Nodes">
      {nodes.length ? (
        <div className="space-y-3">
          <div data-ha-nodes="" className="min-w-0">
            <DataTable
              columns={columns}
              data={nodes}
              rowProps={(n) => ({ 'data-ha-node': n.name })}
              renderCard={(n) => <NodeCard n={n} v={v} />}
            />
          </div>
          {v.enabled ? <p className="text-xs text-text-muted">{MAINT_FOOT}</p> : null}
        </div>
      ) : (
        <p className="text-sm text-text-muted">No node listed.</p>
      )}
    </SettingsCard>
  );
}

const Members = ({ list }: { list?: string[] | null }) => (
  <span className={cn('text-xs', WRAP)}>
    {(list || []).map((m, i) => (
      <React.Fragment key={i}>
        {i ? ' ' : null}
        <Mono className="text-xs">{m}</Mono>
      </React.Fragment>
    ))}
  </span>
);

export function HASites({ sites }: { sites?: HASite[] | null }) {
  const wide = useMediaQuery('(min-width: 768px)');
  if (!wide || !sites || !sites.length) return null;
  const columns: ColumnDef<HASite>[] = [
    {
      id: 'site',
      header: 'Site',
      cell: ({ row: { original: s } }) => (
        <span className={WRAP}>
          {s.name}
          {s.primary ? (
            <>
              {' '}
              <Badge variant="info" className="align-middle">
                primary
              </Badge>
            </>
          ) : null}
        </span>
      ),
    },
    { id: 'nodes', header: 'Nodes', cell: ({ row: { original: s } }) => <Members list={s.nodes} /> },
    { id: 'servers', header: 'Servers', cell: ({ row: { original: s } }) => <Members list={s.servers} /> },
    { id: 'ingress', header: 'Ingress', cell: ({ row: { original: s } }) => <Members list={s.ingress} /> },
    {
      id: 'gateway',
      header: 'Mesh gateway',
      cell: ({ row: { original: s } }) => (s.gateway ? <Mono className="text-xs">{s.gateway}</Mono> : <Badge variant="danger">none</Badge>),
    },
    {
      id: 'rtt',
      header: 'Worst round trip',
      cell: ({ row: { original: s } }) => <span className="tabular-nums">{s.rtt_ms == null ? '—' : s.rtt_ms + ' ms'}</span>,
    },
  ];
  return (
    <SettingsCard id="ha-sites" title="Sites">
      <div data-ha-sites="" className="min-w-0">
        <DataTable columns={columns} data={sites} rowProps={(s) => ({ 'data-ha-site': s.name })} />
      </div>
    </SettingsCard>
  );
}
