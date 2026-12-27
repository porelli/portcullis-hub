'use client';

/**
 * <GroupsList>: /groups/ (the mockup's glist; the old renderGroups /
 * renderGroupTable and the New group form). The search filters by group
 * and app, in the component only. Administrators get New group; anyone
 * else reads the list with the note. Below md each row is a card that is
 * all one link. Server text is text.
 */
import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { Plus } from 'lucide-react';
import { api, unwrap } from '@portcullis/api';
import {
  Badge,
  Button,
  DataTable,
  Input,
  Mono,
  groupHref,
  invalidateDirectory,
  toast,
  useRoles,
  type AnyDirectoryView,
} from '@portcullis/ui';
import { appName, appNames, GivesAccess, KindTag, permsOf } from './parts';
import type { DirGroup } from '../../lib/groups/rows';

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** The header's status line: counts of groups, rule-based ones and those that give extra rights. */
export function groupsStatus(dir: AnyDirectoryView): string {
  const gs = dir.groups as DirGroup[];
  const rule = gs.filter((g) => g.rule).length;
  // Extra rights: a delegated permission, or an app admin / privileged-value
  // group (the ones the any-field option is offered on).
  const extra = gs.filter(
    (g) =>
      permsOf(g.name, dir.permissions).length > 0 ||
      typeof (g as { allow_any_field?: unknown }).allow_any_field === 'boolean'
  ).length;
  return `${plural(gs.length, 'group')} · ${rule} rule-based · ${extra} give${extra === 1 ? 's' : ''} extra rights`;
}

/** The groups whose name or an app (id or name) holds q, any case. */
export function filterGroups(gs: readonly DirGroup[], q: string, names: ReadonlyMap<string, string>): DirGroup[] {
  const s = q.trim().toLowerCase();
  if (!s) return [...gs];
  return gs.filter(
    (g) =>
      g.name.toLowerCase().includes(s) ||
      (g.used_by || []).some((a) => a.toLowerCase().includes(s) || appName(a, names).toLowerCase().includes(s))
  );
}

function NewGroupForm() {
  const router = useRouter();
  const qc = useQueryClient();
  const [name, setName] = React.useState('');
  const [err, setErr] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    setErr('');
    try {
      await unwrap(await api.POST('/api/directory/groups', { body: { name: n } as never }));
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
      setBusy(false);
      return;
    }
    // The new group's page reads it from the directory: refetch first, so
    // it never flashes "There is no group named …".
    await invalidateDirectory(qc);
    setBusy(false);
    setName('');
    toast.success(`Group ${n} created`);
    router.push(groupHref(n));
  };
  return (
    <form data-form="new-group" onSubmit={submit} className="flex min-w-0 flex-wrap items-start gap-2">
      <div className="min-w-0 flex-1 sm:flex-none">
        <label className="sr-only" htmlFor="pd-ng-name">
          New group name
        </label>
        <Input
          id="pd-ng-name"
          className="w-full font-mono sm:w-56"
          placeholder="e.g. users_myapp"
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={err ? true : undefined}
          aria-describedby={err ? 'pd-ng-err' : undefined}
        />
        {err ? (
          <p id="pd-ng-err" role="alert" className="mt-1 text-sm text-danger-text [overflow-wrap:anywhere]">
            {err}
          </p>
        ) : null}
      </div>
      <Button write type="submit" disabled={busy || !name.trim()}>
        <Plus className="size-4" aria-hidden="true" />
        New group
      </Button>
    </form>
  );
}

/** Below md: the row as one link (the wrapper carries data-group); the apps are words here, not links. */
function GroupCard({ g, names, permissions }: Omit<RowProps, 'admin'> & { g: DirGroup }) {
  const n = (g.members || []).length;
  return (
    <Link
      href={groupHref(g.name)}
      className="block min-w-0 space-y-1 rounded border border-border bg-surface p-3 hover:bg-surface-2"
    >
      <span className="flex flex-wrap items-center gap-2">
        <Mono className="[overflow-wrap:anywhere]">{g.name}</Mono>
        <KindTag g={g} />
        {g.admin ? <Badge variant="info">administrators</Badge> : null}
      </span>
      <span className="block text-sm text-text-muted [overflow-wrap:anywhere]">
        {plural(n, 'person', 'people')} · gives access to{' '}
        <GivesAccess g={g} admin={false} names={names} permissions={permissions} />
      </span>
    </Link>
  );
}

type RowProps = { names: ReadonlyMap<string, string>; admin: boolean; permissions?: Record<string, string> };

export function GroupsList({ dir }: { dir: AnyDirectoryView }) {
  const { admin } = useRoles();
  const [q, setQ] = React.useState('');
  const all = dir.groups as DirGroup[];
  const names = React.useMemo(() => appNames(dir as { suggestions?: { app: string; app_name: string }[] }), [dir]);
  const list = filterGroups(all, q, names);
  const permissions = dir.permissions;

  const columns = React.useMemo<ColumnDef<DirGroup>[]>(
    () => [
      {
        id: 'group',
        header: 'Group',
        cell: ({ row }) => (
          <span className="flex flex-wrap items-center gap-2">
            <Link
              href={groupHref(row.original.name)}
              className="font-mono text-accent underline-offset-2 hover:underline [overflow-wrap:anywhere]"
            >
              {row.original.name}
            </Link>
            {row.original.admin ? <Badge variant="info">administrators</Badge> : null}
          </span>
        ),
      },
      { id: 'kind', header: 'Kind', cell: ({ row }) => <KindTag g={row.original} /> },
      { id: 'people', header: '#People', cell: ({ row }) => (row.original.members || []).length },
      {
        id: 'access',
        header: 'Gives access to',
        cell: ({ row }) => (
          <span className="text-sm [overflow-wrap:anywhere]">
            <GivesAccess g={row.original} admin={admin} names={names} permissions={permissions} />
          </span>
        ),
      },
    ],
    [admin, names, permissions]
  );

  return (
    <div className="min-w-0 space-y-4">
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">Groups</h1>
          <p className="text-sm text-text-muted">{groupsStatus(dir)}</p>
        </div>
        {admin ? <NewGroupForm /> : null}
      </header>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <label className="sr-only" htmlFor="pd-gsearch">
          Search groups
        </label>
        <Input
          id="pd-gsearch"
          type="search"
          className="min-w-0 flex-1 md:max-w-80"
          placeholder="Search groups or apps"
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="pd-gcount text-sm text-text-muted" aria-live="polite">
          {list.length} of {all.length}
        </span>
      </div>
      {list.length ? (
        <div className="pd-glist min-w-0">
          <DataTable
            columns={columns}
            data={list}
            rowProps={(g) => ({ 'data-group': g.name, className: 'pd-row pd-grow' })}
            renderCard={(g) => <GroupCard g={g} names={names} permissions={permissions} />}
          />
        </div>
      ) : (
        <p role="status" className="rounded border border-border p-4 text-sm text-text-muted">
          {q.trim() ? 'No group matches.' : 'No groups yet.'}
        </p>
      )}
      {admin ? null : (
        <p className="text-sm text-text-muted">Admins manage groups. A group’s page shows who is in it.</p>
      )}
    </div>
  );
}
