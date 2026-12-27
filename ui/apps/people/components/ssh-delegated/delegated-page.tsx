'use client';

/**
 * <DelegatedSSHPage> at /ssh/: the delegates' SSH access (was the
 * myssh.js delegate tab, renderDelegate). The grants on delegable host
 * groups, New / Edit in a sheet, Delete through confirm(), and Who can
 * reach for each host group. A 403 (no ssh_access) says why and nothing
 * else (from ApiError.status, never the text). A privileged grant shows
 * "administrators only" with a lock instead of Edit and Delete: the Hub
 * refuses a delegate's privileged save anyway.
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { CircleX, Lock, Pencil, Plus, Terminal, Trash2, TriangleAlert, Users } from 'lucide-react';
import { Badge, Button, DataTable, Mono, Skeleton, confirm, groupHref } from '@portcullis/ui';
import {
  accountsText,
  useDelegatedAccess,
  useDelegatedGrants,
  useDeleteGrant,
  type DelegatedGrant,
} from '../../lib/ssh-delegated';
import { AccessTable } from './access-table';
import { GrantSheet } from './grant-sheet';

export const NO_PERMISSION = 'Granting SSH access needs the ssh_access permission. Ask an administrator.';

// Dialogs are bottom sheets below md (the people dialogs' PHONE).
const PHONE =
  'max-md:top-auto! max-md:bottom-0 max-md:left-0! max-md:max-w-none! max-md:translate-x-0! max-md:translate-y-0! max-md:rounded-b-none';

function lifetime(g: DelegatedGrant): string {
  return g.ttl_hours ? `${g.effective_ttl_hours} h` : `default (${g.effective_ttl_hours} h)`;
}

function Header({ action }: { action?: React.ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold">SSH access</h1>
        <p className="text-sm text-text-muted">
          Grant groups access to the host groups administrators made delegable. sudo, root and forwarding stay with
          administrators.
        </p>
      </div>
      {action}
    </header>
  );
}

function AdminsOnly() {
  return (
    <Badge variant="outline" className="gap-1">
      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
      administrators only
    </Badge>
  );
}

function Who({ id }: { id: string }) {
  const q = useDelegatedAccess(id);
  if (q.isPending) return <Skeleton className="h-16 w-full" />;
  if (q.isError)
    return (
      <p role="alert" className="flex items-start gap-1.5 text-sm text-danger-text">
        <CircleX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{q.error.message}</span>
      </p>
    );
  return <AccessTable rows={q.data.rows || []} title={`Who can reach ${id}`} />;
}

export function DelegatedSSHPage() {
  const q = useDelegatedGrants();
  const del = useDeleteGrant();
  const [editing, setEditing] = React.useState<{ grant: DelegatedGrant | null } | null>(null);
  const [reach, setReach] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState('');
  const ids = React.useId();
  const tall = { minHeight: 'var(--pc-touch)' };

  if (q.isPending) {
    return (
      <section className="flex flex-col gap-4 p-4 md:p-6">
        <Header />
        <Skeleton className="h-40 w-full" />
      </section>
    );
  }
  if (q.isError) {
    if (q.error.status === 403) {
      return (
        <section className="flex flex-col gap-4 p-4 md:p-6">
          <Header />
          <p
            role="note"
            className="flex items-start gap-2 rounded border border-border bg-surface-2 px-3 py-2 text-sm text-warn-text"
          >
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{NO_PERMISSION}</span>
          </p>
        </section>
      );
    }
    return (
      <section className="flex flex-col gap-4 p-4 md:p-6">
        <Header />
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          <span>{q.error.message}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}>
            Try again
          </Button>
        </div>
      </section>
    );
  }

  const grants = q.data.grants || [];
  const hgs = q.data.host_groups || [];

  const askDelete = (g: DelegatedGrant) => {
    setStatus('');
    void confirm({
      title: `Delete the grant ${g.group} → ${g.host_group}?`,
      body: (
        <p>
          Members of {g.group} can&apos;t get new certificates for {g.host_group}. Certificates already issued keep
          working until they expire (up to {g.effective_ttl_hours} h).
        </p>
      ),
      confirmLabel: 'Delete',
      danger: true,
      className: PHONE,
      onApprove: () => del.mutateAsync(g.id),
    });
  };

  const actions = (g: DelegatedGrant) =>
    g.privileged ? (
      <AdminsOnly />
    ) : (
      <div className="flex flex-wrap gap-2 md:justify-end">
        <Button
          write
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setEditing({ grant: g })}
          style={tall}
          aria-label={`Edit the grant ${g.group} → ${g.host_group}`}
        >
          <Pencil className="h-4 w-4" aria-hidden="true" />
          Edit
        </Button>
        <Button
          write
          type="button"
          size="sm"
          variant="outline"
          className="text-danger-text"
          onClick={() => askDelete(g)}
          style={tall}
          aria-label={`Delete the grant ${g.group} → ${g.host_group}…`}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete…
        </Button>
      </div>
    );

  const columns: ColumnDef<DelegatedGrant>[] = [
    {
      id: 'group',
      header: 'Group',
      cell: ({ row }) => (
        <a href={groupHref(row.original.group)} className="underline underline-offset-2">
          <Mono>{row.original.group}</Mono>
        </a>
      ),
    },
    { id: 'hg', header: 'Host group', cell: ({ row }) => <Mono>{row.original.host_group}</Mono> },
    { id: 'accounts', header: 'Accounts', cell: ({ row }) => accountsText(row.original.accounts) },
    { id: 'ttl', header: 'Certificate lifetime', cell: ({ row }) => lifetime(row.original) },
    { id: 'actions', header: () => <span className="sr-only">Actions</span>, cell: ({ row }) => actions(row.original) },
  ];

  return (
    <section className="flex min-w-0 flex-col gap-4 p-4 md:p-6">
      <Header
        action={
          hgs.length ? (
            <Button write type="button" onClick={() => setEditing({ grant: null })} style={tall}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              New grant
            </Button>
          ) : null
        }
      />
      <section
        data-ssh-delegate-form
        aria-labelledby={hgs.length ? `${ids}-h` : undefined}
        aria-label={hgs.length ? undefined : 'Grants on delegable host groups'}
        className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4"
      >
        {hgs.length === 0 ? (
          <p className="text-sm text-text-muted">No host group is delegable yet.</p>
        ) : (
          <>
            <h2 id={`${ids}-h`} className="flex items-center gap-2 text-lg font-semibold">
              <Terminal className="h-5 w-5" aria-hidden="true" />
              Grants on delegable host groups
            </h2>
            <div className="flex flex-wrap gap-2">
              {hgs.map((h) => (
                <Button
                  key={h.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-pressed={reach === h.id}
                  onClick={() => setReach(h.id)}
                  style={tall}
                >
                  <Users className="h-4 w-4" aria-hidden="true" />
                  Who can reach {h.id}
                </Button>
              ))}
            </div>
            {grants.length === 0 ? (
              <p className="text-sm text-text-muted">No grants on delegable host groups.</p>
            ) : (
              <DataTable
                columns={columns}
                data={grants}
                rowProps={(g) => ({ 'data-ssh-grant': g.id })}
                renderCard={(g) => (
                  <div className="min-w-0 space-y-1 text-sm">
                    <p className="min-w-0 break-words">
                      <Mono>{g.group}</Mono> → <Mono>{g.host_group}</Mono>
                    </p>
                    <p className="text-text-muted">{accountsText(g.accounts)}</p>
                    <p className="text-text-muted">certificate lifetime {lifetime(g)}</p>
                    <div className="pt-1">{actions(g)}</div>
                  </div>
                )}
              />
            )}
            {reach ? <Who id={reach} /> : null}
          </>
        )}
        <p role="status" className="text-sm text-text-muted">
          {status}
        </p>
      </section>
      {editing ? <GrantSheet grant={editing.grant} hgs={hgs} onClose={() => setEditing(null)} /> : null}
    </section>
  );
}
