'use client';

/**
 * <InstanceHeader inst>: the instance page's header (data-page-head,
 * instance-overview.html): the crumbs "Apps / <App>", the logo and the
 * instance's name as the h1, its mono id and main address, its status and
 * bypass buttons; then Open app ↗, the main action (<InstanceActions>) and
 * a ⋯ menu with Back up now, Logs, Expert and Delete instance….
 */
import * as React from 'react';
import Link from 'next/link';
import { ExternalLink, MoreHorizontal } from 'lucide-react';
import { api, unwrap, type AsyncOp, type InstanceView } from '@portcullis/api';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Mono,
  READ_ONLY_REASON,
  useCanWrite,
} from '@portcullis/ui';
import { appName, initials, instName, instStatus } from '../../lib/apps/model';
import { useCatalog, useInstanceOps } from '../../lib/apps/queries';
import { useLastOp } from '../../lib/instance/queries';
import { instanceHref } from '../../lib/updates/format';
import { useOpProgress } from '../op/op-progress-context';
import { AppsFilterLink } from '../apps/apps-page';
import { AppLogo } from '../apps/app-logo';
import { hostsOf } from '../apps/apps-table';
import { BypassButton, BypassDetails } from '../apps/bypass-button';
import { InstanceActions } from '../apps/instance-actions';
import { useDeleteLauncher } from '../apps/launchers';
import { StatusBadge } from '../apps/status-badge';

const ITEM = { minHeight: 'var(--pc-touch)' };

function MoreMenu({ inst, name }: { inst: InstanceView; name: string }) {
  const progress = useOpProgress();
  const del = useDeleteLauncher();
  const canWrite = useCanWrite();
  const [error, setError] = React.useState<string | null>(null);
  const id = inst.id;

  const backUp = async () => {
    setError(null);
    try {
      const op = await unwrap<AsyncOp>(await api.POST('/api/instances/{id}/backups', { params: { path: { id } } }));
      progress.open(id, op.op_id);
    } catch (err) {
      setError((err as Error).message || 'Failed');
    }
  };

  return (
    <div className="flex flex-col items-end">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label={`More actions for ${name}`} style={{ minWidth: 'var(--pc-touch)' }}>
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem disabled={!canWrite} style={ITEM} data-inst-backup={id} onSelect={() => void backUp()}>
            Back up now{!canWrite && <span className="ml-2 text-xs text-text-muted">{READ_ONLY_REASON}</span>}
          </DropdownMenuItem>
          <DropdownMenuItem asChild style={ITEM}>
            <Link href={instanceHref(id, 'logs')}>Logs</Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild style={ITEM}>
            <Link href={instanceHref(id, 'expert')}>Expert</Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={!canWrite}
            className="text-danger-text"
            style={ITEM}
            data-inst-delete={id}
            onSelect={() => del.open(id)}
          >
            Delete instance…{!canWrite && <span className="ml-2 text-xs text-text-muted">{READ_ONLY_REASON}</span>}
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

export function InstanceHeader({ inst }: { inst: InstanceView }) {
  const { data: catalog } = useCatalog();
  const { data: ops } = useInstanceOps();
  const { data: last } = useLastOp(inst.id);
  const id = inst.id;
  const name = instName(inst, catalog);
  const app = appName(inst.template, catalog);
  const op = ops?.[id];
  const status = instStatus(inst, op, last && last.running ? last : undefined);
  const t = catalog?.[inst.template];
  // A mail server has no web page of its own (the Apps list's "managed by Portcullis").
  const host = t?.mail_provider ? undefined : hostsOf(inst)[0];
  const bypass = inst.bypass || [];

  return (
    <header data-page-head="" className="space-y-3">
      <nav aria-label="Breadcrumb" className="text-sm text-text-muted">
        <Link href="/apps/" data-goto-tab="apps" className="text-accent underline-offset-2 hover:underline">
          Apps
        </Link>{' '}
        /{' '}
        <AppsFilterLink template={inst.template} className="text-accent underline-offset-2 hover:underline">
          {app}
        </AppsFilterLink>
      </nav>
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <AppLogo template={inst.template} initials={initials(app)} logo={!!t?.logo_url} className="h-10 w-10" />
          <div className="min-w-0 space-y-1">
            <h1 className="truncate text-xl font-semibold" title={name}>
              {name}
            </h1>
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-sm text-text-muted">
              <Mono className="text-sm">{id}</Mono>
              {host && (
                <>
                  <span aria-hidden="true">·</span>
                  <a
                    className="min-w-0 truncate text-accent underline-offset-2 hover:underline"
                    href={'https://' + host}
                    target="_blank"
                    rel="noopener"
                    data-inst-host={host}
                  >
                    {host} ↗
                  </a>
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge status={status} />
              {bypass.map((b, n) => (
                <BypassButton key={n} b={b} inst={inst} scope="page" i={n} />
              ))}
            </div>
          </div>
        </div>
        <div className="flex items-start gap-2">
          {host && (
            <Button asChild variant="outline" size="sm" className="grow md:grow-0">
              <a href={'https://' + host} target="_blank" rel="noopener" data-open-app={id}>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                Open app
              </a>
            </Button>
          )}
          <div className="grow md:grow-0">
            <InstanceActions inst={inst} op={op} full />
          </div>
          <MoreMenu inst={inst} name={name} />
        </div>
      </div>
      {bypass.map((b, n) => (
        <BypassDetails key={n} b={b} inst={inst} scope="page" i={n} />
      ))}
    </header>
  );
}
