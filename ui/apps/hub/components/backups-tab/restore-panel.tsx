'use client';

/**
 * <RestorePanel b onClose>: Restore here (the old restorePanel, same
 * instance): the four drawn lines, Cancel (focused, first) and the red
 * Replace the data of <id>. It POSTs /api/instances/{id}/restore {archive},
 * opens the progress sheet on the op, and when the op ends ok says what
 * was restored, with the pre-restore backup and any warnings, plus the
 * toast "Restored into <id>". A refusal stays inline.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { BackupView } from '@portcullis/api';
import { Button, Mono, toast } from '@portcullis/ui';
import { useOpProgress } from '../op/op-progress-context';
import { startRestore } from '../../lib/backups/queries';
import { useOpEnd } from './use-op-end';
import { CancelButton, PanelBox, Refusal, RestoredNote, type Restored } from './panel-parts';

export function RestorePanel({ b, onClose }: { b: BackupView; onClose: () => void }) {
  const target = b.instance;
  const progress = useOpProgress();
  const qc = useQueryClient();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [opId, setOpId] = React.useState<string>();
  const [restored, setRestored] = React.useState<Restored | null>(null);
  const cancel = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => cancel.current?.focus(), []);

  useOpEnd(target, opId, (r) => {
    setBusy(false);
    setOpId(undefined);
    qc.invalidateQueries({ queryKey: ['backups', target] });
    qc.invalidateQueries({ queryKey: ['instances'] });
    if (!r.ok) {
      setError(r.error || 'The restore failed.');
      return;
    }
    const pre = r.result?.pre_restore_backup;
    setRestored({ target, pre: typeof pre === 'string' ? pre : undefined, warnings: r.warnings || [], asNew: false });
    toast.success('Restored into ' + target);
  });

  const run = async () => {
    setBusy(true);
    setError('');
    setRestored(null);
    try {
      const op = await startRestore(target, b.archive);
      progress.open(target, op.op_id);
      setOpId(op.op_id);
    } catch (err) {
      setError((err as Error).message || 'Failed');
      setBusy(false);
    }
  };

  return (
    <PanelBox label={'Restore ' + b.archive}>
      <p className="font-semibold" data-bk-title="">
        Restore <Mono className="break-all">{b.archive}</Mono> into <Mono>{target}</Mono>?
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Its volumes, env, custom override, settings and policies are replaced by the backup&apos;s (volumes the backup lacks are emptied).</li>
        <li>Its current hostnames and label are kept.</li>
        <li>A pre-restore backup is taken first (the instance is stopped); if any step fails it is put back.</li>
        <li>An enabled instance is started again afterwards.</li>
      </ul>
      <div className="flex flex-wrap gap-2">
        <CancelButton ref={cancel} onClick={onClose} />
        <Button
          write
          type="button"
          variant="danger"
          size="sm"
          data-bk-go-same={b.archive}
          data-bk-instance={target}
          disabled={busy}
          onClick={() => void run()}
        >
          Replace the data of {target}
        </Button>
      </div>
      <Refusal text={error} />
      {restored && <RestoredNote r={restored} />}
    </PanelBox>
  );
}
