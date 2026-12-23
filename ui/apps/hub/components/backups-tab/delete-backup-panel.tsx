'use client';

/**
 * <DeleteBackupPanel b onClose onDeleted> (the old deleteBackupPanelHtml +
 * runDeleteBackup, contract §11.5): "Delete the backup <archive> for
 * good?", the drawn lines (and, for a deleted instance's archive, that it
 * may be the only copy), the archive name typed, Cancel first, then the
 * red Delete this backup, enabled only on an exact match (typedConfirm's
 * rule: spaces count, so a trailing space keeps it disabled). It sends
 * DELETE /api/backups/<id>/<name> {confirm: what was typed}, each segment
 * encoded; the 204 is a toast and the list is read again. A refusal stays
 * inline with the typed name.
 */
import * as React from 'react';
import type { BackupView } from '@portcullis/api';
import { Button, Input, Mono, toast } from '@portcullis/ui';
import { deleteBackup } from '../../lib/backups/queries';
import { CancelButton, PanelBox, Refusal } from './panel-parts';

export function DeleteBackupPanel({
  b,
  onClose,
  onDeleted,
}: {
  b: BackupView;
  onClose: () => void;
  onDeleted: () => void | Promise<unknown>;
}) {
  const [typed, setTyped] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const input = React.useRef<HTMLInputElement>(null);
  const inputId = React.useId();
  const matches = typed === b.archive;

  React.useEffect(() => input.current?.focus(), []);

  const run = async () => {
    if (!matches) return;
    setBusy(true);
    setError('');
    try {
      await deleteBackup(b.archive, typed);
      toast.success('Backup ' + b.archive + ' deleted');
      await onDeleted();
    } catch (err) {
      setError((err as Error).message || 'Failed');
      setBusy(false);
    }
  };

  return (
    <PanelBox label={'Delete the backup ' + b.archive}>
      <p className="font-semibold" data-bk-title="">
        Delete the backup <Mono className="break-all">{b.archive}</Mono> for good?
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>The archive is removed from the Hub&apos;s backups directory: it can&apos;t be restored afterwards.</li>
        {!b.instance_exists && (
          <li className="text-danger-text">
            <Mono>{b.instance}</Mono> was deleted: this may be the only copy of its data.
          </li>
        )}
        <li>
          Copies already in core backups (<Mono>./portcullis backup</Mono>, <Mono>--offsite</Mono>) are not touched.
        </li>
      </ul>
      <div className="space-y-1">
        <label htmlFor={inputId} className="block text-sm font-medium">
          Type <Mono className="break-all">{b.archive}</Mono> to confirm
        </label>
        <Input
          ref={input}
          id={inputId}
          className="font-mono"
          data-bk-del-confirm={b.archive}
          placeholder={b.archive}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          spellCheck={false}
          autoComplete="off"
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <CancelButton onClick={onClose} />
        <Button
          write
          type="button"
          variant="danger"
          size="sm"
          data-bk-go-delete={b.archive}
          disabled={!matches || busy}
          onClick={() => void run()}
        >
          Delete this backup
        </Button>
      </div>
      <Refusal text={error} />
    </PanelBox>
  );
}
