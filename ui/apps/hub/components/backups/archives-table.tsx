'use client';

/**
 * <ArchivesTable rows> (data-bk-table; the old web/backups.js rowHtml /
 * tableHtml, the Plan 4 mockup's archive list): the filtered archives'
 * totalLine (data-bk-total), then a table from md (Created with the file
 * name under it, Instance, Reason in words, Size, In core backup and the
 * row's actions) or a card per archive below md.
 *
 * - A deleted instance's archive: a warn "deleted" badge, no Restore here.
 * - While the instance runs a backup, restore or delete (useInstanceOps):
 *   "Backing up…" / "Restoring…" / "Deleting…" (data-bk-op) and Show
 *   progress (data-op-show), which opens the op sheet.
 * - Restore here, Restore as new and Delete open the Backups tab's panels
 *   (data-bk-panel) under their row, one at a time; the same button again
 *   closes it. A delete, and the end of any operation the page watches,
 *   reads the archives and the sidebar's counts again (invalidateBackups).
 * - The first PAGE_SIZE rows, then "Showing 8 of 14" and Show all; an open
 *   panel's row is always kept.
 */
import * as React from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import type { BackupEntry, OpRecord, OpSummary } from '@portcullis/api';
import {
  Badge,
  Button,
  Mono,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
  useMediaQuery,
} from '@portcullis/ui';
import { useOpProgress } from '../op/op-progress-context';
import { RestorePanel } from '../backups-tab/restore-panel';
import { RestoreAsPanel } from '../backups-tab/restore-as-panel';
import { DeleteBackupPanel } from '../backups-tab/delete-backup-panel';
import { useInstanceOps } from '../../lib/apps/queries';
import { IN_CORE, PAGE_SIZE, archiveFile, fmtSize, reasonWord, totalLine, totals } from '../../lib/backups/model';
import { invalidateBackups } from '../../lib/backups/queries';
import { useHubTime } from '../../lib/time/hub-time';

type Mode = 'same' | 'new' | 'delete';
type Open = { archive: string; mode: Mode } | null;

/** The old OP_SHORT: the operations that change an instance's archives. */
const OP_SHORT: Record<string, string> = { backup: 'Backing up…', restore: 'Restoring…', delete: 'Deleting…' };

const FOOT = 'In core backup: the archive was in a core backup at least once (offsite = restic). Core and restic retention may have pruned it since.';
const FOOT_PHONE = 'In core backup: in a core backup at least once (offsite = restic); retention may have pruned it since.';

const LINK =
  'inline-flex items-center text-sm text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';

/**
 * Reads the archives again when an operation ends: an op record the page
 * reads (a panel's or the sheet's) turning not running, or an instance's
 * backup / restore / delete leaving the instances' op summaries' running
 * state. Each op_id once.
 */
function useRefreshOnOpEnd(qc: QueryClient) {
  React.useEffect(() => {
    const done = new Set<string>();
    const running = new Map<string, string>();
    const end = (opId: string) => {
      if (done.has(opId)) return;
      done.add(opId);
      void invalidateBackups(qc);
    };
    return qc.getQueryCache().subscribe((e) => {
      if (e.type !== 'updated' || e.action.type !== 'success') return;
      const key = e.query.queryKey;
      if (key[0] === 'op-record') {
        const r = e.query.state.data as OpRecord | undefined;
        if (r && r.op_id && !r.running) end(r.op_id);
      } else if (key[0] === 'instance-ops') {
        const ops = (e.query.state.data || {}) as Record<string, OpSummary>;
        for (const [id, opId] of running) {
          const o = ops[id];
          if (!o || o.op_id !== opId || !o.running) {
            running.delete(id);
            end(opId);
          }
        }
        for (const [id, o] of Object.entries(ops)) if (o.running && OP_SHORT[o.op]) running.set(id, o.op_id);
      }
    });
  }, [qc]);
}

function InCoreBadge({ b }: { b: BackupEntry }) {
  const ic = IN_CORE[b.in_core] ?? IN_CORE.unknown;
  return (
    <Badge variant={ic.variant} data-bk-incore={ic.word}>
      {ic.word}
    </Badge>
  );
}

function OpChip({ id, op }: { id: string; op?: OpSummary }) {
  const progress = useOpProgress();
  if (!op || !op.running || !OP_SHORT[op.op]) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Badge variant="info" data-bk-op="">
        {OP_SHORT[op.op]}
      </Badge>
      <button
        type="button"
        className={LINK}
        style={{ minHeight: 'var(--pc-touch)' }}
        data-op-show={id}
        onClick={() => progress.open(id, op.op_id)}
      >
        Show progress
      </button>
    </span>
  );
}

interface ActionsProps {
  b: BackupEntry;
  phone: boolean;
  open: Open;
  toggle: (archive: string, mode: Mode) => void;
}

function RowActions({ b, phone, open, toggle }: ActionsProps) {
  const shown = (mode: Mode) => !!open && open.archive === b.archive && open.mode === mode;
  const grow = phone ? 'flex-1' : undefined;
  return (
    <div className={cn('flex items-center gap-2', phone ? 'w-full' : 'flex-wrap justify-end')}>
      {b.instance_exists && (
        <Button
          write
          type="button"
          variant="outline"
          size="sm"
          className={grow}
          data-bk-restore={b.archive}
          data-bk-instance={b.instance}
          aria-expanded={shown('same')}
          onClick={() => toggle(b.archive, 'same')}
        >
          Restore here…
        </Button>
      )}
      <Button
        write
        type="button"
        variant="outline"
        size="sm"
        className={grow}
        data-bk-restore-as={b.archive}
        data-bk-template={b.template}
        aria-expanded={shown('new')}
        onClick={() => toggle(b.archive, 'new')}
      >
        {phone ? 'As new…' : 'Restore as new…'}
      </Button>
      <Button
        write
        type="button"
        variant="outline"
        size="sm"
        className="shrink-0 text-danger-text"
        style={{ minWidth: 'var(--pc-touch)' }}
        aria-label={'Delete backup ' + b.archive}
        data-bk-delete={b.archive}
        data-bk-instance={b.instance}
        data-bk-exists={b.instance_exists ? '1' : ''}
        aria-expanded={shown('delete')}
        onClick={() => toggle(b.archive, 'delete')}
      >
        <Trash2 className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

function Panel({ b, mode, close, deleted }: { b: BackupEntry; mode: Mode; close: () => void; deleted: () => Promise<unknown> }) {
  if (mode === 'same') return <RestorePanel b={b} onClose={close} />;
  if (mode === 'new') return <RestoreAsPanel b={b} onClose={close} />;
  return <DeleteBackupPanel b={b} onClose={close} onDeleted={deleted} />;
}

/** The instance's mono id, truncated with its title, and the deleted badge. */
function InstanceId({ b }: { b: BackupEntry }) {
  return (
    <>
      <Mono className="min-w-0 truncate" title={b.instance} data-bk-instance={b.instance}>
        {b.instance}
      </Mono>
      {!b.instance_exists && <Badge variant="warn">deleted</Badge>}
    </>
  );
}

export function ArchivesTable({ rows }: { rows: BackupEntry[] }) {
  const qc = useQueryClient();
  const t = useHubTime();
  const { data: ops } = useInstanceOps();
  const wide = useMediaQuery('(min-width: 768px)');
  const [open, setOpen] = React.useState<Open>(null);
  const [all, setAll] = React.useState(false);
  useRefreshOnOpEnd(qc);

  const toggle = (archive: string, mode: Mode) =>
    setOpen((o) => (o && o.archive === archive && o.mode === mode ? null : { archive, mode }));
  const close = () => setOpen(null);
  const deleted = async () => {
    setOpen(null);
    await invalidateBackups(qc);
  };

  const shown = all ? rows : rows.filter((b, i) => i < PAGE_SIZE || (open && open.archive === b.archive));
  const panelOf = (b: BackupEntry) =>
    open && open.archive === b.archive ? (
      <Panel key={open.mode} b={b} mode={open.mode} close={close} deleted={deleted} />
    ) : null;

  let list: React.ReactNode;
  if (wide) {
    list = (
      <Table data-bk-table="">
        <TableHeader>
          <TableRow>
            <TableHead>Created</TableHead>
            <TableHead>Instance</TableHead>
            <TableHead>Reason</TableHead>
            <TableHead>Size</TableHead>
            <TableHead>In core backup</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((b) => {
            const panel = panelOf(b);
            return (
              <React.Fragment key={b.archive}>
                <TableRow data-bk-row={b.archive}>
                  <TableCell className="max-w-[16rem]">
                    <div className="whitespace-nowrap">{t.dateTime(b.created_at)}</div>
                    <Mono className="block truncate text-xs text-text-muted" title={b.archive}>
                      {archiveFile(b.archive)}
                    </Mono>
                  </TableCell>
                  <TableCell className="max-w-[14rem]">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <InstanceId b={b} />
                      <OpChip id={b.instance} op={ops?.[b.instance]} />
                    </div>
                  </TableCell>
                  <TableCell>{reasonWord(b.reason)}</TableCell>
                  <TableCell className="whitespace-nowrap">{fmtSize(b.size)}</TableCell>
                  <TableCell>
                    <InCoreBadge b={b} />
                  </TableCell>
                  <TableCell>
                    <RowActions b={b} phone={false} open={open} toggle={toggle} />
                  </TableCell>
                </TableRow>
                {panel && (
                  <TableRow data-bk-panel={b.archive}>
                    <TableCell colSpan={6}>{panel}</TableCell>
                  </TableRow>
                )}
              </React.Fragment>
            );
          })}
        </TableBody>
      </Table>
    );
  } else {
    list = (
      <ul data-bk-table="" className="space-y-2">
        {shown.map((b) => {
          const panel = panelOf(b);
          return (
            <React.Fragment key={b.archive}>
              <li data-bk-row={b.archive} className="min-w-0 space-y-2 rounded border border-border bg-surface p-3 text-sm">
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <InstanceId b={b} />
                  </div>
                  <Mono className="shrink-0 whitespace-nowrap">{fmtSize(b.size)}</Mono>
                </div>
                <div className="flex flex-wrap items-center gap-1 text-text-muted">
                  {t.dateTime(b.created_at)} · {reasonWord(b.reason)} · <InCoreBadge b={b} />
                </div>
                <Mono className="block truncate text-xs text-text-muted" title={b.archive}>
                  {archiveFile(b.archive)}
                </Mono>
                <OpChip id={b.instance} op={ops?.[b.instance]} />
                <RowActions b={b} phone open={open} toggle={toggle} />
              </li>
              {panel && <li data-bk-panel={b.archive}>{panel}</li>}
            </React.Fragment>
          );
        })}
      </ul>
    );
  }

  const more = !all && shown.length < rows.length;
  return (
    <div className="min-w-0 space-y-2">
      <p data-bk-total="" className="text-sm text-text-muted">
        {totalLine(totals(rows))}
      </p>
      {list}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-text-muted">
        <p className="min-w-0 flex-1" data-bk-foot="">
          {wide ? FOOT : FOOT_PHONE}
        </p>
        {more && (
          <>
            <span data-bk-shown="">
              Showing {shown.length} of {rows.length}
            </span>
            <button
              type="button"
              className={LINK}
              style={{ minHeight: 'var(--pc-touch)' }}
              data-bk-show-all=""
              onClick={() => setAll(true)}
            >
              {wide ? 'Show all' : 'Show all ' + rows.length}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
