'use client';

/**
 * <HostGroups> (web/ssh.js renderHostGroups(); mockup (b) Host groups):
 * SSH access → Host groups, ACCESS_SLOTS.ssh.hostgroups.
 *
 * - Reads useHostGroups() (no polling; again after each write).
 * - From md up a table: Host group (<Mono> id, a built-in badge, the
 *   label under it), Hosts and name patterns ("every host" for the
 *   built-in all), From (source-address; "anywhere" when empty, "· VPN
 *   only"), Options (badges in words), Grants, then Who can reach…,
 *   Edit… and a ⋯ menu with Delete… (never on the built-in all). Each row
 *   is data-ssh-hg="<id>". A group with a trust command or hints gets a
 *   detail row (data-ssh-hg-detail): "Unmanaged hosts in <id>: run once on
 *   each", the command with Copy, and the account names to create by
 *   hand. Drawn by hand (DataTable has no detail rows); below md
 *   DataTable's cards, as drawn.
 * - deleteHostGroup(g): <DeleteHostGroupDialog>, "Delete host group
 *   <id>?" with "It can't be deleted while grants or hosts use it.". A
 *   group in use (grant_ids or hosts) adds the refusal, its Delete is off
 *   and Cancel reads Close; otherwise a red Delete <id>. A server in_use
 *   answer (its error kind, never its text) reads the groups again and
 *   shows the same refusal. A dialog of its own, not confirm(): its
 *   approve button follows the refusal.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ChevronRight, MoreHorizontal } from 'lucide-react';
import { ApiError, api, unwrap, type SSHHostGroupView } from '@portcullis/api';
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Mono,
  READ_ONLY_REASON,
  Skeleton,
  toast,
  useCanWrite,
  useMediaQuery,
} from '@portcullis/ui';
import { invalidateSSH, useHostGroups } from '../../lib/access/queries';
import { SectionError } from '../access/section-error';
import type { SlotProps } from '../access/slots';
import { PHONE } from './code-dialog';
import { HostGroupSheet } from './host-group-sheet';
import { CopyTrust } from './hosts';
import { WhoCanReach, type ReachTarget } from './who-can-reach';

const HEADS = ['Host group', 'Hosts and name patterns', 'From (source-address)', 'Options', 'Grants'];

/** The error kind of a delete refused while grants or hosts use the group (contract §18.13). */
export const IN_USE = 'in_use';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const isAll = (g: SSHHostGroupView) => g.builtin && g.id === 'all';

/** "web-1, web-2 · *.lab.example.org"; "every host" for the built-in all. */
export function hostsText(g: SSHHostGroupView): string {
  if (isAll(g)) return 'every host';
  return [(g.hosts || []).join(', '), (g.patterns || []).join(', ')].filter(Boolean).join(' · ') || '—';
}

/** "10.0.0.0/8 · VPN only"; "anywhere" when there are no networks. */
export function fromText(g: SSHHostGroupView): string {
  return ((g.source_cidrs || []).join(', ') || 'anywhere') + (g.vpn_only ? ' · VPN only' : '');
}

/** "Refused: lab is used by 1 grant (lab-users) and 3 hosts (build-1, nas, old-pi). Move or remove them first."; '' when unused. */
export function inUseSentence(g: Pick<SSHHostGroupView, 'id' | 'grant_ids' | 'hosts'>): string {
  const grants = g.grant_ids || [];
  const hosts = g.hosts || [];
  const parts: string[] = [];
  if (grants.length) parts.push(`${plural(grants.length, 'grant', 'grants')} (${grants.join(', ')})`);
  if (hosts.length) parts.push(`${plural(hosts.length, 'host', 'hosts')} (${hosts.join(', ')})`);
  return parts.length ? `Refused: ${g.id} is used by ${parts.join(' and ')}. Move or remove them first.` : '';
}

const hasDetail = (g: SSHHostGroupView) => !!g.trust_command || (g.hints || []).length > 0;

function Options({ g }: { g: SSHHostGroupView }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {g.host_certs ? <Badge variant="success">host certs</Badge> : <Badge variant="secondary">no host certs</Badge>}
      {g.delegable && <Badge variant="info">delegable</Badge>}
      {g.create_shared && <Badge variant="info">shared accounts</Badge>}
    </span>
  );
}

function Detail({ g }: { g: SSHHostGroupView }) {
  const hints = g.hints || [];
  return (
    <div className="min-w-0 space-y-2 break-words text-sm">
      {g.trust_command && (
        <>
          <p>
            Unmanaged hosts in <Mono>{g.id}</Mono>: run once on each
          </p>
          <CopyTrust group={g.id} command={g.trust_command} />
        </>
      )}
      {hints.length > 0 && (
        <p>
          Account names to create by hand on them:{' '}
          {hints.map((h, i) => (
            <React.Fragment key={h}>
              {i > 0 && ', '}
              <Mono>{h}</Mono>
            </React.Fragment>
          ))}
        </p>
      )}
    </div>
  );
}

interface RowCtx {
  reach: (t: ReachTarget) => void;
  edit: (g: SSHHostGroupView) => void;
  remove: (g: SSHHostGroupView) => void;
  wide: boolean;
  canWrite: boolean;
}

function Actions({ g, ctx }: { g: SSHHostGroupView; ctx: RowCtx }) {
  return (
    <div className="flex flex-wrap items-start justify-end gap-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`Who can reach ${g.id}…`}
        onClick={() => ctx.reach({ kind: 'hostgroups', id: g.id })}
      >
        Who can reach…
      </Button>
      <Button type="button" variant="outline" size="sm" aria-label={`Edit ${g.id}…`} onClick={() => ctx.edit(g)}>
        Edit…
      </Button>
      {!g.builtin &&
        (ctx.wide ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`More actions for ${g.id}`}
                style={{ minWidth: 'var(--pc-touch)' }}
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                disabled={!ctx.canWrite}
                className="min-h-[var(--pc-touch)] text-danger-text"
                onSelect={() => ctx.remove(g)}
              >
                Delete…
                {!ctx.canWrite && <span className="ml-2 text-xs text-text-muted">{READ_ONLY_REASON}</span>}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Button
            write
            type="button"
            variant="ghost"
            size="sm"
            className="text-danger-text"
            aria-label={`Delete ${g.id}…`}
            onClick={() => ctx.remove(g)}
          >
            Delete…
          </Button>
        ))}
    </div>
  );
}

function GroupCell({ g }: { g: SSHHostGroupView }) {
  return (
    <div className="min-w-0 max-w-[14rem]">
      <span className="inline-flex flex-wrap items-center gap-1">
        <Mono title={g.id} className="truncate">
          {g.id}
        </Mono>
        {g.builtin && <Badge variant="secondary">built-in</Badge>}
      </span>
      {g.label && (
        <span className="block truncate text-xs text-text-muted" title={g.label}>
          {g.label}
        </span>
      )}
    </div>
  );
}

function Table({ groups, ctx }: { groups: SSHHostGroupView[]; ctx: RowCtx }) {
  return (
    <div className="relative w-full overflow-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-border">
          <tr>
            {HEADS.map((t) => (
              <th key={t} className="h-10 px-2 text-left align-middle font-medium text-text-muted">
                {t}
              </th>
            ))}
            <th className="h-10 px-2">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <React.Fragment key={g.id}>
              <tr data-ssh-hg={g.id} className={hasDetail(g) ? '' : 'border-b border-border'}>
                <td className="p-2 align-top">
                  <GroupCell g={g} />
                </td>
                <td className="max-w-[20rem] break-words p-2 align-top">{hostsText(g)}</td>
                <td className="p-2 align-top">{fromText(g)}</td>
                <td className="p-2 align-top">
                  <Options g={g} />
                </td>
                <td className="p-2 align-top tabular-nums">{g.grants}</td>
                <td className="p-2 align-top">
                  <Actions g={g} ctx={ctx} />
                </td>
              </tr>
              {hasDetail(g) && (
                <tr data-ssh-hg-detail={g.id} className="border-b border-border">
                  <td colSpan={6} className="px-2 pb-3">
                    <details open className="group rounded border border-border bg-surface-2/50 p-2">
                      <summary className="flex min-h-[var(--pc-touch)] cursor-pointer list-none items-center gap-1 text-sm font-medium [&::-webkit-details-marker]:hidden">
                        <ChevronRight className="h-4 w-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
                        About {g.id}
                      </summary>
                      <Detail g={g} />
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

function Card({ g, ctx }: { g: SSHHostGroupView; ctx: RowCtx }) {
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-border bg-surface p-3 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <Mono title={g.id} className="min-w-0 max-w-full truncate font-semibold">
          {g.id}
        </Mono>
        {g.label && <span className="min-w-0 break-words">{g.label}</span>}
        {g.builtin && <Badge variant="secondary">built-in</Badge>}
      </div>
      <p className="break-words text-text-muted">{hostsText(g)}</p>
      <p className="break-words text-text-muted">{`from ${fromText(g)} · ${plural(g.grants, 'grant', 'grants')}`}</p>
      <Options g={g} />
      {hasDetail(g) && <Detail g={g} />}
      <Actions g={g} ctx={ctx} />
    </div>
  );
}

export interface DeleteHostGroupDialogProps {
  group: SSHHostGroupView | null;
  onClose: () => void;
}

export function DeleteHostGroupDialog({ group: g, onClose }: DeleteHostGroupDialogProps) {
  const qc = useQueryClient();
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  // The caller keys this dialog on the group, so the state starts afresh.
  const [refusal, setRefusal] = React.useState(() => (g ? inUseSentence(g) : ''));
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const live = React.useRef(true);
  React.useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const close = () => {
    if (busy) return;
    onClose();
  };

  const submit = async () => {
    if (!g || refusal || busy) return;
    setBusy(true);
    setError('');
    try {
      await unwrap<void>(await api.DELETE('/api/ssh/hostgroups/{id}', { params: { path: { id: g.id } } }));
      void invalidateSSH(qc);
      toast.success(`Deleted host group ${g.id}.`);
      if (live.current) {
        setBusy(false);
        onClose();
      }
    } catch (err) {
      if (err instanceof ApiError && err.kind === IN_USE) {
        await invalidateSSH(qc);
        const now = qc.getQueryData<SSHHostGroupView[]>(['ssh', 'hostgroups'])?.find((x) => x.id === g.id);
        if (!live.current) return;
        setBusy(false);
        setRefusal((now && inUseSentence(now)) || err.message);
        return;
      }
      void invalidateSSH(qc);
      if (!live.current) return;
      setBusy(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Dialog open={!!g} onOpenChange={(o) => !o && close()}>
      {g && (
        <DialogContent
          className={PHONE}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            cancelRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="break-all">Delete host group {g.id}?</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2">
                <p>It can&apos;t be deleted while grants or hosts use it.</p>
                {refusal && (
                  <p role="alert" data-ssh-hg-refused="" className="break-words text-danger-text">
                    {refusal}
                  </p>
                )}
              </div>
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="break-words text-sm text-danger-text">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button ref={cancelRef} type="button" variant="outline" onClick={close}>
              {refusal ? 'Close' : 'Cancel'}
            </Button>
            <Button write type="button" variant="danger" disabled={!!refusal || busy} onClick={() => void submit()}>
              <span className="truncate">Delete {g.id}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}

const CARD_COLUMNS: ColumnDef<SSHHostGroupView>[] = [{ id: 'hg', header: 'Host group', cell: ({ row }) => row.original.id }];
const cardRowProps = (g: SSHHostGroupView) => ({ 'data-ssh-hg': g.id });

export function HostGroups({ go }: SlotProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const canWrite = useCanWrite();
  const q = useHostGroups();
  const [reach, setReach] = React.useState<ReachTarget | null>(null);
  const [editing, setEditing] = React.useState<SSHHostGroupView | null>(null);
  const [deleting, setDeleting] = React.useState<SSHHostGroupView | null>(null);
  const ctx: RowCtx = { reach: setReach, edit: setEditing, remove: setDeleting, wide, canWrite };

  if (q.error && !q.data) {
    return <SectionError what="host groups" error={q.error} onRetry={() => void q.refetch()} />;
  }
  const groups = q.data;
  if (!groups) return <Skeleton data-ssh-loading="" className="h-32 w-full" />;

  return (
    <div className="min-w-0 space-y-3">
      {!groups.length ? (
        <EmptyState data-ssh-hg-empty="" title="No host groups yet" description="Create a host group to grant on." />
      ) : wide ? (
        <Table groups={groups} ctx={ctx} />
      ) : (
        <DataTable
          columns={CARD_COLUMNS}
          data={groups}
          rowProps={cardRowProps}
          renderCard={(g) => <Card g={g} ctx={ctx} />}
        />
      )}
      <WhoCanReach target={reach} onClose={() => setReach(null)} go={go} />
      <HostGroupSheet
        group={editing || undefined}
        open={!!editing}
        onOpenChange={(o) => {
          if (!o) setEditing(null);
        }}
      />
      <DeleteHostGroupDialog key={deleting?.id || ''} group={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}
