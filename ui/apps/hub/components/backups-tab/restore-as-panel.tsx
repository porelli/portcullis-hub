'use client';

/**
 * <RestoreAsPanel b onClose>: Restore as new (the old restorePanel with
 * asNew): the drawn lines, "New instance id" (#inst-restore-id, pre-filled
 * "<template>-", focused), Cancel and Restore into the new instance. The id
 * is checked against the instance id rule before anything is sent; then
 * POST /api/instances/restore {archive, id} and the progress sheet on the
 * new instance's op. A refusal with field "id" (a taken or invalid id)
 * shows under the input, any other one in the panel; the panel and the
 * value stay. When the op ends ok: "Restored into <id>.", Open <id> and
 * the toast.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, type BackupView } from '@portcullis/api';
import { Button, Input, Label, Mono, toast } from '@portcullis/ui';
import { useOpProgress } from '../op/op-progress-context';
import { startRestoreAs } from '../../lib/backups/queries';
import { instanceIdProblem } from '../../lib/backups/model';
import { useOpEnd } from './use-op-end';
import { CancelButton, PanelBox, Refusal, RestoredNote, type Restored } from './panel-parts';

export function RestoreAsPanel({ b, onClose }: { b: BackupView; onClose: () => void }) {
  const progress = useOpProgress();
  const qc = useQueryClient();
  const [value, setValue] = React.useState(b.template + '-');
  const [busy, setBusy] = React.useState(false);
  const [fieldError, setFieldError] = React.useState('');
  const [error, setError] = React.useState('');
  const [watch, setWatch] = React.useState<{ target: string; opId: string } | null>(null);
  const [restored, setRestored] = React.useState<Restored | null>(null);
  const input = React.useRef<HTMLInputElement>(null);
  const errId = React.useId();

  React.useEffect(() => input.current?.focus(), []);

  useOpEnd(watch?.target ?? '', watch?.opId, (r) => {
    const target = watch!.target;
    setBusy(false);
    setWatch(null);
    qc.invalidateQueries({ queryKey: ['instances'] });
    if (!r.ok) {
      setError(r.error || 'The restore failed.');
      return;
    }
    setRestored({ target, warnings: r.warnings || [], asNew: true });
    toast.success('Restored into ' + target);
  });

  const run = async () => {
    const target = value.trim();
    setError('');
    setRestored(null);
    const problem = instanceIdProblem(target);
    setFieldError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const op = await startRestoreAs(b.archive, target);
      progress.open(target, op.op_id);
      setWatch({ target, opId: op.op_id });
    } catch (err) {
      const msg = (err as Error).message || 'Failed';
      if (err instanceof ApiError && err.field === 'id') setFieldError(msg);
      else setError(msg);
      setBusy(false);
    }
  };

  return (
    <PanelBox label={'Restore ' + b.archive + ' into a new instance'}>
      <p className="font-semibold" data-bk-title="">
        Restore <Mono className="break-all">{b.archive}</Mono> into a new instance
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          The new instance is created stopped, with default hostnames on the main domain, new empty groups{' '}
          <Mono>users_&lt;id&gt;</Mono> / <Mono>admin_&lt;id&gt;</Mono> and new Keycloak client secrets.
        </li>
        <li>Its data, settings, policies and custom override come from the backup.</li>
        <li>
          Settings of type <Mono>path</Mono> keep the same host directory: the two instances would share it.
        </li>
        <li>Templates with fixed hostnames (e.g. a Matrix server name) are refused: restore into the same instance instead.</li>
      </ul>
      <div className="space-y-1">
        <Label htmlFor="inst-restore-id">New instance id</Label>
        <Input
          ref={input}
          id="inst-restore-id"
          className="font-mono md:w-80"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          maxLength={31}
          aria-invalid={fieldError ? true : undefined}
          aria-describedby={fieldError ? errId : undefined}
        />
        <Refusal text={fieldError} id={errId} />
      </div>
      <div className="flex flex-wrap gap-2">
        <CancelButton onClick={onClose} />
        <Button write type="button" size="sm" data-bk-go-new={b.archive} disabled={busy} onClick={() => void run()}>
          Restore into the new instance
        </Button>
      </div>
      <Refusal text={error} />
      {restored && <RestoredNote r={restored} />}
    </PanelBox>
  );
}
