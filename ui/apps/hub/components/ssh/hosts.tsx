'use client';

/**
 * <Hosts> (web/ssh.js renderHosts(); Access mockup (a)): SSH access →
 * Hosts, ACCESS_SLOTS.ssh.hosts.
 *
 * - Reads useSSHHosts() and useHostGroups() (no polling; again after each
 *   write and on Try again).
 * - From md up a table: Host (<Mono> id, names and addresses under it),
 *   Host groups, State (HOST_STATE's badge, plus "<n> findings" in warn),
 *   Last sync, Bundle applied / current ("12 / 14 behind"), Host
 *   certificate until, then Who can reach… and the ⋯ menu. Each row is
 *   data-ssh-host="<id>". A host with notes, findings, or unmanaged gets a
 *   detail row under it (a <details>, open): the notes, each finding as
 *   "subject: detail", and for an unmanaged host each of its groups'
 *   trust command in <Mono> (data-ssh-trust="<group>") with Copy. The
 *   table is drawn by hand (DataTable has no detail rows); below md it is
 *   DataTable's stacked cards, as drawn.
 * - Every server string (notes, findings, trust commands) is a text node.
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ChevronRight } from 'lucide-react';
import type { SSHHostGroupView, SSHHostView } from '@portcullis/api';
import { Badge, Button, DataTable, EmptyState, Mono, Skeleton, useMediaQuery } from '@portcullis/ui';
import { bundleText, hostState } from '../../lib/access/model';
import { useHostGroups, useSSHHosts } from '../../lib/access/queries';
import { useHubTime, type HubTime } from '../../lib/time/hub-time';
import { SectionError } from '../access/section-error';
import type { SlotProps } from '../access/slots';
import { HostMenu } from './host-menu';
import { WhoCanReach, type ReachTarget } from './who-can-reach';

const HEADS = ['Host', 'Host groups', 'State', 'Last sync', 'Bundle applied / current', 'Host certificate until'];

/** An unmanaged host's groups that have a trust command. */
function trustOf(h: SSHHostView, groups: SSHHostGroupView[]): { g: string; cmd: string }[] {
  if (h.managed) return [];
  return (h.host_groups || [])
    .map((g) => ({ g, cmd: groups.find((x) => x.id === g)?.trust_command || '' }))
    .filter((x) => x.cmd);
}

/** A detail row only when it has something to say: notes, findings or a trust command. */
const hasDetail = (h: SSHHostView, groups: SSHHostGroupView[]) =>
  (h.notes || []).length > 0 || (h.findings || []).length > 0 || trustOf(h, groups).length > 0;

const addresses = (h: SSHHostView) => [...(h.names || []), ...(h.addrs || [])].join(', ');

function State({ h }: { h: SSHHostView }) {
  const s = hostState(h.state);
  const n = (h.findings || []).length;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant={s.variant}>{s.word}</Badge>
      {n > 0 && <Badge variant="warn">{n === 1 ? '1 finding' : `${n} findings`}</Badge>}
    </span>
  );
}

/** A trust command (data-ssh-trust="<group>", exact text) with Copy; also used by Host groups. */
export function CopyTrust({ group, command }: { group: string; command: string }) {
  const [note, setNote] = React.useState('');
  const copy = () => {
    const failed = () => setNote('Select the command and copy it.');
    try {
      const p = navigator.clipboard?.writeText(command);
      if (!p) failed();
      else p.then(() => setNote('Copied.'), failed);
    } catch {
      failed();
    }
  };
  return (
    <div className="space-y-1">
      <div className="flex min-w-0 items-start gap-2 rounded border border-border bg-surface-2 p-2">
        <Mono data-ssh-trust={group} className="min-w-0 flex-1 whitespace-pre-wrap break-all">
          {command}
        </Mono>
        <Button type="button" variant="outline" size="sm" onClick={copy} aria-label={`Copy the trust command for ${group}`}>
          Copy
        </Button>
      </div>
      <p role="status" className="text-xs text-text-muted">
        {note}
      </p>
    </div>
  );
}

/** The detail of a host: notes, findings as text, an unmanaged host's trust commands. */
function Detail({ h, groups }: { h: SSHHostView; groups: SSHHostGroupView[] }) {
  const trust = trustOf(h, groups);
  return (
    <div className="min-w-0 space-y-2 break-words text-sm">
      {(h.notes || []).map((n, i) => (
        <p key={'n' + i}>{n.text}</p>
      ))}
      {(h.findings || []).length > 0 && (
        <ul className="list-disc space-y-1 pl-5">
          {h.findings.map((f, i) => (
            <li key={'f' + i}>{`${f.subject}: ${f.detail}`}</li>
          ))}
        </ul>
      )}
      {trust.map(({ g, cmd }) => (
        <div key={g} className="space-y-1">
          <p>
            <b>Unmanaged:</b> it trusts the CA through host group <Mono>{g}</Mono>. Run once on the host:
          </p>
          <CopyTrust group={g} command={cmd} />
        </div>
      ))}
    </div>
  );
}

interface RowCtx {
  t: HubTime;
  groups: SSHHostGroupView[];
  reach: (t: ReachTarget) => void;
  go: SlotProps['go'];
}

function Actions({ h, ctx }: { h: SSHHostView; ctx: RowCtx }) {
  return (
    <div className="flex items-start justify-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`Who can reach ${h.id}…`}
        onClick={() => ctx.reach({ kind: 'hosts', id: h.id })}
      >
        Who can reach…
      </Button>
      <HostMenu host={h} go={ctx.go} />
    </div>
  );
}

const lastSync = (h: SSHHostView, t: HubTime) => (h.managed && h.last_sync ? t.short(h.last_sync) : '—');
const certUntil = (h: SSHHostView, t: HubTime) => (h.host_cert_until ? t.date(h.host_cert_until) : '—');

function HostCell({ h }: { h: SSHHostView }) {
  const more = addresses(h);
  return (
    <div className="min-w-0 max-w-[16rem]">
      <Mono title={h.id} className="block truncate">
        {h.id}
      </Mono>
      {more && (
        <span className="block truncate text-xs text-text-muted" title={more}>
          {more}
        </span>
      )}
    </div>
  );
}

function Groups({ h }: { h: SSHHostView }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {(h.host_groups || []).map((g, i) => (
        <React.Fragment key={g}>
          {i > 0 && ', '}
          <Mono>{g}</Mono>
        </React.Fragment>
      ))}
    </span>
  );
}

function Table({ hosts, ctx }: { hosts: SSHHostView[]; ctx: RowCtx }) {
  return (
    <div className="relative w-full overflow-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-border">
          <tr>
            {HEADS.map((t) => (
              <th
                key={t}
                className="h-10 px-2 text-left align-middle font-medium text-text-muted"
                title={t.startsWith('Bundle') ? 'bundle serial applied on the host / current' : undefined}
              >
                {t}
              </th>
            ))}
            <th className="h-10 px-2">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {hosts.map((h) => (
            <React.Fragment key={h.id}>
              <tr data-ssh-host={h.id} className={hasDetail(h, ctx.groups) ? '' : 'border-b border-border'}>
                <td className="p-2 align-top">
                  <HostCell h={h} />
                </td>
                <td className="p-2 align-top">
                  <Groups h={h} />
                </td>
                <td className="p-2 align-top">
                  <State h={h} />
                </td>
                <td className="whitespace-nowrap p-2 align-top tabular-nums">{lastSync(h, ctx.t)}</td>
                <td className="whitespace-nowrap p-2 align-top tabular-nums">{bundleText(h)}</td>
                <td className="whitespace-nowrap p-2 align-top tabular-nums">{certUntil(h, ctx.t)}</td>
                <td className="p-2 align-top">
                  <Actions h={h} ctx={ctx} />
                </td>
              </tr>
              {hasDetail(h, ctx.groups) && (
                <tr data-ssh-detail={h.id} className="border-b border-border">
                  <td colSpan={7} className="px-2 pb-3">
                    <details open className="group rounded border border-border bg-surface-2/50 p-2">
                      <summary className="flex min-h-[var(--pc-touch)] cursor-pointer list-none items-center gap-1 text-sm font-medium [&::-webkit-details-marker]:hidden">
                        <ChevronRight className="h-4 w-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
                        About {h.id}
                      </summary>
                      <Detail h={h} groups={ctx.groups} />
                    </details>
                  </td>
                </tr>
              )}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The phone card's third line: "synced 22 Dec, 08:29 · bundle 12 / 14 · host cert until 29 Dec 2026". */
function cardLine(h: SSHHostView, t: HubTime): string {
  const parts: string[] = [];
  if (!h.managed || h.state === 'unmanaged') parts.push('never reports back');
  else {
    parts.push(h.last_sync ? `synced ${t.short(h.last_sync)}` : 'never synced');
    parts.push(`bundle ${h.applied} / ${h.serial}`);
  }
  if (h.host_cert_until) parts.push(`host cert until ${t.date(h.host_cert_until)}`);
  return parts.join(' · ');
}

function Card({ h, ctx }: { h: SSHHostView; ctx: RowCtx }) {
  const s = hostState(h.state);
  const n = (h.findings || []).length;
  const second = [addresses(h), (h.host_groups || []).join(', ')].filter(Boolean).join(' · ');
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-border bg-surface p-3 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
        <Mono title={h.id} className="min-w-0 max-w-full truncate font-semibold">
          {h.id}
        </Mono>
        <span aria-hidden="true"> · </span>
        <Badge variant={s.variant}>{s.word}</Badge>
        {n > 0 && <Badge variant="warn">{n === 1 ? '1 finding' : `${n} findings`}</Badge>}
      </div>
      {second && <p className="break-words text-text-muted">{second}</p>}
      <p className="break-words text-text-muted">{cardLine(h, ctx.t)}</p>
      {hasDetail(h, ctx.groups) && <Detail h={h} groups={ctx.groups} />}
      <Actions h={h} ctx={ctx} />
    </div>
  );
}

const CARD_COLUMNS: ColumnDef<SSHHostView>[] = [{ id: 'host', header: 'Host', cell: ({ row }) => row.original.id }];
const cardRowProps = (h: SSHHostView) => ({ 'data-ssh-host': h.id });

export function Hosts({ go }: SlotProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const t = useHubTime();
  const hostsQ = useSSHHosts();
  const groupsQ = useHostGroups();
  const [reach, setReach] = React.useState<ReachTarget | null>(null);
  const ctx: RowCtx = { t, groups: groupsQ.data || [], reach: setReach, go };

  if (hostsQ.error && !hostsQ.data) {
    return <SectionError what="hosts" error={hostsQ.error} onRetry={() => void hostsQ.refetch()} />;
  }
  const hosts = hostsQ.data;
  if (!hosts) return <Skeleton data-ssh-loading="" className="h-32 w-full" />;

  return (
    <div className="min-w-0 space-y-3">
      {!hosts.length ? (
        <EmptyState
          data-ssh-hosts-empty=""
          title="No hosts yet"
          description="Add a host to give people short-lived SSH certificates for it. Create a host group first if you need one other than the built-in all."
        />
      ) : wide ? (
        <Table hosts={hosts} ctx={ctx} />
      ) : (
        <DataTable columns={CARD_COLUMNS} data={hosts} rowProps={cardRowProps} renderCard={(h) => <Card h={h} ctx={ctx} />} />
      )}
      <p data-ssh-hosts-footer="" className="text-sm text-text-muted">
        Managed hosts sync every 5 min. Unmanaged hosts trust the CA with <Mono>portcullis host trust</Mono> and never
        report back.
      </p>
      <WhoCanReach target={reach} onClose={() => setReach(null)} go={go} />
    </div>
  );
}
