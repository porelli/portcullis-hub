'use client';

/**
 * <AppsTable groups attention ops>: the installed instances grouped by app
 * (apps.html). Each app has a header row (logo, name, instance count, Add
 * instance for a multi-instance app), then one row per instance: its name
 * and id, address, users group, status with its bypass buttons, the main
 * action and a ⋯ menu. A bypass button opens its details below the row.
 * Below md the rows stack as cards under their app's header.
 */
import * as React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { MoreHorizontal } from 'lucide-react';
import { api, unwrap, type AsyncOp, type DirectoryView, type InstanceView, type OpSummary } from '@portcullis/api';
import {
  Badge,
  Button,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Mono,
  READ_ONLY_REASON,
  cn,
  useCanWrite,
  useMediaQuery,
  useSession,
} from '@portcullis/ui';
import { instName, instStatus, type AppGroup, type CatalogMap } from '../../lib/apps/model';
import { useCatalog, useDirectory } from '../../lib/apps/queries';
import { useOpRecord } from '../../lib/updates/queries';
import { instanceHref, plural } from '../../lib/updates/format';
import { useOpProgress } from '../op/op-progress-context';
import { AppLogo } from './app-logo';
import { BypassButton, BypassDetails } from './bypass-button';
import { InstanceActions, refusedReasons } from './instance-actions';
import { useDeleteLauncher, useSetupLauncher } from './launchers';
import { CompatBadge, StatusBadge } from './status-badge';

type Ctx = {
  catalog: CatalogMap | undefined;
  directory: DirectoryView | null | undefined;
  peopleURL: string;
  ops: Record<string, OpSummary>;
  attention: Set<string>;
};

const TableContext = React.createContext<Ctx | null>(null);

function useTable(): Ctx {
  const ctx = React.useContext(TableContext);
  if (!ctx) throw new Error('needs an <AppsTable>');
  return ctx;
}

/** The instance's hosts, by router name (the old instLineHtml's order). */
function hostsOf(i: InstanceView): string[] {
  const h = i.hosts || {};
  return Object.keys(h)
    .sort()
    .map((r) => h[r]!)
    .filter(Boolean);
}

function groupHref(peopleURL: string, g: string): string {
  return peopleURL + '#groups/' + encodeURIComponent(g);
}

/** Does the main action show Enable (with a refused verdict's reasons next to it)? */
function enableShown(i: InstanceView, op?: OpSummary): boolean {
  return !(op && op.running) && !['deleting', 'restoring', 'enabled'].includes(i.state);
}

function InstanceName({ i, multi }: { i: InstanceView; multi: boolean }) {
  const { catalog } = useTable();
  const name = instName(i, catalog);
  // A long name is cut with an ellipsis; the whole name is its title.
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
      <a
        className="block min-w-0 max-w-full truncate font-medium text-accent underline-offset-2 hover:underline"
        href={instanceHref(i.id)}
        title={name}
      >
        {name}
      </a>
      {multi && <Mono className="text-xs text-text-muted">{i.id}</Mono>}
    </div>
  );
}

function Address({ i }: { i: InstanceView }) {
  const { catalog } = useTable();
  if (catalog?.[i.template]?.mail_provider) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <span className="text-text-muted" data-managed-by-portcullis="">
          managed by Portcullis
        </span>
        <Badge variant="outline" data-mail-badge="">
          mail server
        </Badge>
      </span>
    );
  }
  const hosts = hostsOf(i);
  if (!hosts.length) {
    return (
      <span className="text-text-muted" data-no-web-page="">
        no web page
      </span>
    );
  }
  return (
    <span className="inline-flex min-w-0 max-w-full items-baseline">
      <a
        className="min-w-0 truncate text-accent underline-offset-2 hover:underline"
        href={'https://' + hosts[0]}
        target="_blank"
        rel="noopener"
        title={hosts[0]}
      >
        {hosts[0]}
      </a>
      {hosts.length > 1 && <span className="shrink-0 whitespace-pre text-text-muted"> +{hosts.length - 1}</span>}
    </span>
  );
}

function UsersGroup({ i }: { i: InstanceView }) {
  const { directory, peopleURL } = useTable();
  const g = i.access_group;
  if (!g) return <span className="text-text-muted">—</span>;
  const grp = directory && directory.available !== false ? (directory.groups || []).find((x) => x.name === g) || null : undefined;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <a className="text-accent underline-offset-2 hover:underline" href={groupHref(peopleURL, g)}>
        <Mono className="text-xs">{g}</Mono>
      </a>
      {grp === null ? (
        <Badge variant="danger" data-group-missing="">
          missing
        </Badge>
      ) : grp ? (
        <span className="text-text-muted">({(grp.members || []).length})</span>
      ) : null}
    </span>
  );
}

function Status({ i }: { i: InstanceView }) {
  const { ops } = useTable();
  const progress = useOpProgress();
  const op = ops[i.id];
  const record = useOpRecord(i.id, op && op.running ? op.op_id : undefined, 'detail').data;
  const st = instStatus(i, op, op && op.running ? record : undefined);
  const failed = op && !op.running && op.ok === false;
  const reasons = !enableShown(i, op) ? refusedReasons(i) : null;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusBadge status={st} />
        <CompatBadge compat={i.compat} />
        {(i.bypass || []).map((b, n) => (
          <BypassButton key={n} b={b} inst={i} scope="line" i={n} />
        ))}
        {failed && (
          <span className="text-xs text-text-muted">
            {' · '}
            <button
              type="button"
              className="inline-flex items-center text-accent underline underline-offset-2"
              style={{ minHeight: 'var(--pc-touch)' }}
              data-op-steps={i.id}
              onClick={() => progress.open(i.id, op.op_id)}
            >
              show steps
            </button>
          </span>
        )}
      </div>
      {reasons && (
        <div className="text-xs text-danger-text" data-compat-reasons="">
          {reasons.join('; ')}
        </div>
      )}
    </div>
  );
}

function RowMenu({ i }: { i: InstanceView }) {
  const { catalog } = useTable();
  const progress = useOpProgress();
  const del = useDeleteLauncher();
  const canWrite = useCanWrite();
  const [error, setError] = React.useState<string | null>(null);
  const name = instName(i, catalog);
  const host = hostsOf(i)[0];

  const backUp = async () => {
    setError(null);
    try {
      const op = await unwrap<AsyncOp>(
        await api.POST('/api/instances/{id}/backups', { params: { path: { id: i.id } } })
      );
      progress.open(i.id, op.op_id);
    } catch (err) {
      setError((err as Error).message || 'Failed');
    }
  };

  return (
    <div className="flex flex-col items-end">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={`More actions for ${name}`} style={{ minWidth: 'var(--pc-touch)' }}>
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild style={{ minHeight: 'var(--pc-touch)' }}>
            <a href={instanceHref(i.id)}>Open page</a>
          </DropdownMenuItem>
          {host && (
            <DropdownMenuItem asChild style={{ minHeight: 'var(--pc-touch)' }}>
              <a href={'https://' + host} target="_blank" rel="noopener">
                Open app ↗
              </a>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            disabled={!canWrite}
            style={{ minHeight: 'var(--pc-touch)' }}
            data-inst-backup={i.id}
            onSelect={() => void backUp()}
          >
            Back up now{!canWrite && <span className="ml-2 text-xs text-text-muted">{READ_ONLY_REASON}</span>}
          </DropdownMenuItem>
          <DropdownMenuItem asChild style={{ minHeight: 'var(--pc-touch)' }}>
            <a href={instanceHref(i.id, 'logs')}>Logs</a>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={!canWrite}
            className="text-danger-text"
            style={{ minHeight: 'var(--pc-touch)' }}
            data-inst-delete={i.id}
            onSelect={() => del.open(i.id)}
          >
            Delete…{!canWrite && <span className="ml-2 text-xs text-text-muted">{READ_ONLY_REASON}</span>}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {error && (
        <div role="alert" className="text-xs text-danger-text">
          {error}
        </div>
      )}
    </div>
  );
}

function AddInstance({ g, full }: { g: AppGroup; full?: boolean }) {
  const setup = useSetupLauncher();
  if (!g.multi) return null;
  return (
    <Button
      write
      variant="outline"
      size="sm"
      className={full ? 'w-full' : undefined}
      data-add-instance={g.template}
      onClick={() => setup.open(g.template, { another: true })}
    >
      Add instance
    </Button>
  );
}

function GroupHead({ g, compact }: { g: AppGroup; compact?: boolean }) {
  const { catalog } = useTable();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <AppLogo template={g.template} initials={g.initials} logo={!!catalog?.[g.template]?.logo_url} />
      <span className="font-semibold">{g.name}</span>
      <span className="text-sm text-text-muted">{compact ? '· ' + g.instances.length : plural(g.instances.length, 'instance')}</span>
      <span className="grow" />
      <AddInstance g={g} />
    </div>
  );
}

function Details({ i }: { i: InstanceView }) {
  return (
    <>
      {(i.bypass || []).map((b, n) => (
        <BypassDetails key={n} b={b} inst={i} scope="line" i={n} className="my-2" />
      ))}
    </>
  );
}

function Row({ i, multi }: { i: InstanceView; multi: boolean }) {
  const { ops, attention } = useTable();
  const needs = attention.has(i.id);
  return (
    <>
      <tr
        data-inst-line={i.id}
        data-attention={needs ? '' : undefined}
        className={cn('border-b border-border', needs && 'shadow-[inset_3px_0_0_var(--pc-danger)]')}
      >
        <td className="p-2 align-middle">
          <InstanceName i={i} multi={multi} />
        </td>
        <td className="p-2 align-middle">
          <Address i={i} />
        </td>
        <td className="p-2 align-middle">
          <UsersGroup i={i} />
        </td>
        <td className="p-2 align-middle">
          <Status i={i} />
        </td>
        <td className="p-2 align-middle">
          <div className="flex items-start justify-end gap-1">
            <InstanceActions inst={i} op={ops[i.id]} />
            <RowMenu i={i} />
          </div>
        </td>
      </tr>
      {(i.bypass || []).length > 0 && (
        <tr data-bypass-row={i.id}>
          <td colSpan={5} className="px-2 py-0">
            <Details i={i} />
          </td>
        </tr>
      )}
    </>
  );
}

function Card({ i, multi }: { i: InstanceView; multi: boolean }) {
  const { ops, attention } = useTable();
  return (
    <div
      className={cn(
        'space-y-2 rounded-lg border bg-surface p-4 text-sm',
        attention.has(i.id) ? 'border-danger' : 'border-border'
      )}
      data-attention={attention.has(i.id) ? '' : undefined}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 grow">
          <InstanceName i={i} multi={multi} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-text-muted">
        <Address i={i} />
        <span aria-hidden="true">·</span>
        <UsersGroup i={i} />
      </div>
      <Status i={i} />
      <Details i={i} />
      <div className="flex items-start gap-2 pt-1">
        <div className="flex-1">
          <InstanceActions inst={i} op={ops[i.id]} full />
        </div>
        <RowMenu i={i} />
      </div>
    </div>
  );
}

const CARD_COLUMNS: ColumnDef<InstanceView>[] = [{ id: 'instance', header: 'Instance', cell: ({ row }) => row.original.id }];
const cardRowProps = (i: InstanceView) => ({ 'data-inst-line': i.id });

export interface AppsTableProps {
  groups: AppGroup[];
  /** The instances that need attention (attentionIds). */
  attention: Set<string>;
  /** Each instance's last operation (GET /api/instances/ops). */
  ops: Record<string, OpSummary>;
}

export function AppsTable({ groups, attention, ops }: AppsTableProps) {
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const { data: catalog } = useCatalog();
  const { data: directory } = useDirectory();
  const { people_url: peopleURL } = useSession();
  const ctx: Ctx = { catalog, directory, peopleURL, ops, attention };

  if (!isDesktop) {
    return (
      <TableContext.Provider value={ctx}>
        <div className="space-y-6" data-apps-table="">
          {groups.map((g) => (
            <section key={g.template} data-app-block={g.template} className="space-y-3">
              <GroupHead g={g} compact />
              <DataTable
                columns={CARD_COLUMNS}
                data={g.instances}
                rowProps={cardRowProps}
                renderCard={(i) => <Card i={i} multi={g.multi} />}
              />
            </section>
          ))}
        </div>
      </TableContext.Provider>
    );
  }

  return (
    <TableContext.Provider value={ctx}>
      <div className="relative w-full overflow-auto" data-apps-table="">
        <table className="w-full text-sm">
          <thead className="border-b border-border">
            <tr>
              {['Instance', 'Address', 'Users group', 'Status'].map((h) => (
                <th key={h} className="h-10 px-2 text-left align-middle font-medium text-text-muted">
                  {h}
                </th>
              ))}
              <th className="h-10 px-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.template}>
              <tr data-app-block={g.template} className="border-b border-border bg-surface-2">
                <td colSpan={5} className="p-2">
                  <GroupHead g={g} />
                </td>
              </tr>
              {g.instances.map((i) => (
                <Row key={i.id} i={i} multi={g.multi} />
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </TableContext.Provider>
  );
}
