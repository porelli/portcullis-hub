'use client';

/**
 * <BackupsTab inst>: the instance page's Backups tab (the old loadBackups,
 * instance-tabs.html's Backups frames, contract §11.5–11.6):
 * - Back up now (POST, the progress sheet; when the op ends ok,
 *   data-bk-result says "Backup <archive> written (<size>).");
 * - the archives: a table on desktop (Created, Reason, Size, Archive and the
 *   row's actions), a card per archive on the phone;
 * - the inline panels (data-bk-panel) under their row, one at a time:
 *   Restore here, Restore as new, Delete. The same button again closes it.
 * The list is read while the tab shows (and again after each operation).
 */
import * as React from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import type { BackupView, InstanceView } from '@portcullis/api';
import {
  Button,
  Mono,
  READ_ONLY_REASON,
  ReadOnlyReasonScope,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
  useCanWrite,
  useMediaQuery,
} from '@portcullis/ui';
import { useOpProgress } from '../op/op-progress-context';
import { fullDate } from '../../lib/instance/format';
import { archiveFile, binarySize } from '../../lib/backups/model';
import { startBackup, useBackupsList } from '../../lib/backups/queries';
import { useOpEnd } from './use-op-end';
import { Refusal } from './panel-parts';
import { RestorePanel } from './restore-panel';
import { RestoreAsPanel } from './restore-as-panel';
import { DeleteBackupPanel } from './delete-backup-panel';

type Mode = 'same' | 'new' | 'delete';
type Open = { archive: string; mode: Mode } | null;

/** The row's own hooks (the old buttons' data-bk-instance / -template / -exists). */
const rowHooks = (b: BackupView) => ({
  'data-bk-row': b.archive,
  'data-bk-instance': b.instance,
  'data-bk-template': b.template,
  'data-bk-exists': b.instance_exists ? '1' : '',
});

interface ActionsProps {
  b: BackupView;
  phone: boolean;
  toggle: (archive: string, mode: Mode) => void;
  open: Open;
}

function RowActions({ b, phone, toggle, open }: ActionsProps) {
  const shown = (mode: Mode) => !!open && open.archive === b.archive && open.mode === mode;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {b.instance_exists && (
        <Button
          write
          type="button"
          variant="outline"
          size="sm"
          data-bk-restore={b.archive}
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
        data-bk-restore-as={b.archive}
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
        className="text-danger-text"
        style={{ minWidth: 'var(--pc-touch)' }}
        aria-label={'Delete backup ' + b.archive}
        data-bk-delete={b.archive}
        aria-expanded={shown('delete')}
        onClick={() => toggle(b.archive, 'delete')}
      >
        <Trash2 className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

function Panel({ b, open, close, deleted }: { b: BackupView; open: Mode; close: () => void; deleted: () => Promise<unknown> }) {
  if (open === 'same') return <RestorePanel b={b} onClose={close} />;
  if (open === 'new') return <RestoreAsPanel b={b} onClose={close} />;
  return <DeleteBackupPanel b={b} onClose={close} onDeleted={deleted} />;
}

export function BackupsTab({ inst }: { inst: InstanceView }) {
  const id = inst.id;
  const list = useBackupsList(id);
  const progress = useOpProgress();
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const wide = useMediaQuery('(min-width: 768px)');
  const reasonId = React.useId();
  const [open, setOpen] = React.useState<Open>(null);
  const [busy, setBusy] = React.useState(false);
  const [opId, setOpId] = React.useState<string>();
  const [written, setWritten] = React.useState<{ archive: string; size: string } | null>(null);
  const [error, setError] = React.useState('');

  useOpEnd(id, opId, async (r) => {
    setOpId(undefined);
    setBusy(false);
    qc.invalidateQueries({ queryKey: ['instances'] });
    if (!r.ok) {
      setError(r.error || 'The backup failed.');
      return;
    }
    const archive = typeof r.result?.archive === 'string' ? r.result.archive : '';
    toast.success('Backup ' + archive + ' written');
    const fresh = await list.refetch();
    const entry = (fresh.data || []).find((b) => b.archive === archive);
    setWritten({ archive, size: entry ? binarySize(entry.size) : '' });
  });

  const backUp = async () => {
    setBusy(true);
    setError('');
    setWritten(null);
    try {
      const op = await startBackup(id);
      progress.open(id, op.op_id);
      setOpId(op.op_id);
    } catch (err) {
      setError((err as Error).message || 'Failed');
      setBusy(false);
    }
  };

  const toggle = (archive: string, mode: Mode) =>
    setOpen((o) => (o && o.archive === archive && o.mode === mode ? null : { archive, mode }));
  const close = () => setOpen(null);
  const deleted = async () => {
    setOpen(null);
    await list.refetch();
  };

  const backups = list.data || [];
  let body: React.ReactNode;
  if (list.error) {
    body = <Refusal text={list.error.message || 'The backups could not be read.'} />;
  } else if (!list.data) {
    body = <Skeleton className="h-32" />;
  } else if (!backups.length) {
    body = <p className="text-sm text-text-muted">No backups yet.</p>;
  } else if (wide) {
    body = (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Created</TableHead>
            <TableHead>Reason</TableHead>
            <TableHead>Size</TableHead>
            <TableHead>Archive</TableHead>
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {backups.map((b) => (
            <React.Fragment key={b.archive}>
              <TableRow {...rowHooks(b)}>
                <TableCell className="whitespace-nowrap">{fullDate(b.created_at)}</TableCell>
                <TableCell>{b.reason}</TableCell>
                <TableCell className="whitespace-nowrap">{binarySize(b.size)}</TableCell>
                <TableCell>
                  <Mono className="break-all">{b.archive}</Mono>
                </TableCell>
                <TableCell>
                  <RowActions b={b} phone={false} toggle={toggle} open={open} />
                </TableCell>
              </TableRow>
              {open && open.archive === b.archive && (
                <TableRow data-bk-panel={b.archive}>
                  <TableCell colSpan={5}>
                    <Panel key={open.mode} b={b} open={open.mode} close={close} deleted={deleted} />
                  </TableCell>
                </TableRow>
              )}
            </React.Fragment>
          ))}
        </TableBody>
      </Table>
    );
  } else {
    body = (
      <ul className="space-y-2">
        {backups.map((b) => (
          <React.Fragment key={b.archive}>
            <li {...rowHooks(b)} className="space-y-2 rounded border border-border bg-surface p-3 text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <span>{fullDate(b.created_at)}</span>
                <span className="whitespace-nowrap">{binarySize(b.size)}</span>
              </div>
              <p className="text-text-muted">
                {b.reason} · <Mono className="break-all">{archiveFile(b.archive)}</Mono>
              </p>
              <RowActions b={b} phone toggle={toggle} open={open} />
            </li>
            {open && open.archive === b.archive && (
              <li data-bk-panel={b.archive}>
                <Panel key={open.mode} b={b} open={open.mode} close={close} deleted={deleted} />
              </li>
            )}
          </React.Fragment>
        ))}
      </ul>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button write type="button" size="sm" data-bk-now={id} disabled={busy} onClick={() => void backUp()}>
          Back up now
        </Button>
        <p className="text-sm text-text-muted">
          A running instance is stopped while its volumes are copied (databases at rest), then started again.
        </p>
        <Button asChild variant="outline" size="sm" className="md:ml-auto">
          <Link href={'/backups/?instance=' + encodeURIComponent(id)}>All backups</Link>
        </Button>
      </div>
      <div data-bk-result="">
        {written && (
          <p className="text-sm">
            Backup <Mono className="break-all">{written.archive}</Mono> written{written.size ? ' (' + written.size + ')' : ''}.
          </p>
        )}
        <Refusal text={error} />
      </div>
      {!canWrite && backups.length > 0 && (
        <p id={reasonId} className="text-xs text-text-muted">
          {READ_ONLY_REASON}
        </p>
      )}
      <ReadOnlyReasonScope id={reasonId}>{body}</ReadOnlyReasonScope>
    </div>
  );
}
