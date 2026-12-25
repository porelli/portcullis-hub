'use client';

/**
 * <RecheckDialog folder>: Re-check identity (was web/folders.js
 * openRecheck / applyRecheck; the Storage mockup's "Re-check identity: a
 * different directory"), drawn by <FolderDialogsProvider>.
 *
 * Titled "Re-check the identity of <name>?", the sub-line "<id> · <path>"
 * plus " on <server>" for a worker's folder. The preview (POST
 * …/recheck/preview, an empty body) is the IdentityCheck: its lines as
 * text; when different_directory, an amber note (the device and inode
 * now and as recorded) and the box data-fd-recheck-confirm.
 *
 * Cancel has the focus. The apply button is *Apply* (teal), or a red *Use
 * this directory* for another directory; it is enabled only when the
 * check says changed and, for another directory, the box is ticked; a
 * write. Impersonating (R36: the Hub refuses every POST, the check
 * included) the ⋯ menu's Re-check identity… is off; should the dialog be
 * open anyway, it sends nothing and its plan slot shows READ_ONLY_REASON. It POSTs
 * {plan_hash, confirm_different_directory}: "The folder’s new identity is
 * stored." in the op slot and the lists are read again; a refusal shows
 * there, a 409 with *Check again* (data-fd-repreview). Nothing on disk
 * changes and no app restarts, so nothing here is busy for long: the
 * dialog only holds while the request is in flight.
 */
import * as React from 'react';
import { CheckCircle2, AlertTriangle } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type FolderAnswer, type FolderView, type IdentityCheck } from '@portcullis/api';
import { Button, Mono, READ_ONLY_REASON, cn, useCanWrite } from '@portcullis/ui';
import { planText, serverName } from '../../../lib/hub-settings/storage/model';
import { invalidateFolders, useFolderPreview, useServersForFolders } from '../../../lib/hub-settings/storage/queries';
import { shownRefusal, type Refusal } from '../../../lib/hub-settings/refusal';
import { RefusalAgain } from './folder-apply';
import { FolderDialog } from './folder-dialog';
import { TextNodes } from './text-nodes';

export const RECHECK_NOTHING = 'Nothing changes until you click Apply. Nothing on disk is changed, and no app is restarted.';
export const CHECKING = 'Checking the folder…';
export const STORED = 'The folder’s new identity is stored.';
export const CONFIRM_LABEL = 'This is another directory, and I want the folder to be it';
export const CONFIRM_NOTE = 'The last apply is forgotten (Undo last fix isn’t possible afterwards).';
const WRAP = '[overflow-wrap:anywhere]';
/**
 * The amber note's frame: body text, an amber icon and border. warn-text
 * on the bg-warn/10 tint is only 4.2:1 in the light theme (the doctor's
 * WARN_NOTE has the same rule).
 */
export const OTHER_NOTE = 'flex items-start gap-1.5 rounded-lg border border-warn/60 bg-warn/10 px-3 py-2 text-text';

/** The amber note of another directory (the mockup's words). */
export function otherDirectoryNote(c: Pick<IdentityCheck, 'old' | 'new'>): string {
  return `It isn’t the directory recorded: device ${c.new.dev} inode ${c.new.ino} (recorded ${c.old.dev} inode ${c.old.ino}).`;
}

export interface RecheckDialogProps {
  folder: FolderView;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
}

type Phase = 'idle' | 'sending' | 'stored';

export function RecheckDialog({ folder, onBusy, onClose }: RecheckDialogProps) {
  const id = folder.id;
  const qc = useQueryClient();
  const servers = useServersForFolders(!!folder.server);
  const canWrite = useCanWrite();
  const preview = useFolderPreview(
    'recheck',
    id,
    async () => unwrap<IdentityCheck>(await api.POST('/api/folders/{id}/recheck/preview', { params: { path: { id } }, body: {} })),
    canWrite
  );
  const check = preview.data;
  const checkErr = preview.error ? shownRefusal(preview.error) : null;
  const [confirmed, setConfirmed] = React.useState(false);
  const [phase, setPhase] = React.useState<Phase>('idle');
  const [applyErr, setApplyErr] = React.useState<Refusal | null>(null);
  const alive = React.useRef(true);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const boxId = React.useId();

  const other = !!check?.different_directory;
  const ready = !!check && check.changed && (!other || confirmed) && phase === 'idle' && !applyErr;

  const apply = async () => {
    if (!check || !ready) return;
    setPhase('sending');
    onBusy(true);
    try {
      await unwrap<FolderAnswer>(
        await api.POST('/api/folders/{id}/recheck/apply', {
          params: { path: { id } },
          body: { plan_hash: check.plan_hash, confirm_different_directory: other && confirmed },
        })
      );
      if (!alive.current) return;
      setPhase('stored');
      void invalidateFolders(qc);
    } catch (err) {
      if (!alive.current) return;
      setPhase('idle');
      setApplyErr(shownRefusal(err));
    } finally {
      onBusy(false);
    }
  };

  /** Check again (after a 409): the old check, its box and the refusal go at once. */
  const again = () => {
    setApplyErr(null);
    setConfirmed(false);
    preview.again();
  };

  const on = folder.server ? ` on ${serverName(folder, servers.data?.servers)}` : '';
  return (
    <FolderDialog
      title={`Re-check the identity of ${folder.name}?`}
      sub={
        <>
          <Mono>{folder.id}</Mono> · <Mono>{folder.path}</Mono>
          {on}
        </>
      }
      busy={phase === 'sending'}
      onClose={onClose}
      closeLabel={phase === 'idle' && !applyErr ? 'Cancel' : 'Close'}
      actions={
        phase === 'stored' ? null : (
          <Button
            write
            type="button"
            data-fd-apply=""
            variant={other ? 'danger' : 'default'}
            disabled={!ready}
            onClick={() => void apply()}
          >
            {other ? 'Use this directory' : 'Apply'}
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-2 text-sm">
        <p className={WRAP}>
          After a reboot on btrfs or LVM the folder’s device number can change. This reads <Mono>{folder.path}</Mono> again and
          stores what it finds.
        </p>
        <p className="text-text-muted">{RECHECK_NOTHING}</p>
      </div>
      <div data-fd-plan="" className="flex min-w-0 flex-col gap-3 text-sm">
        {!canWrite ? (
          <p data-fd-readonly="" className="text-text-muted">
            {READ_ONLY_REASON}
          </p>
        ) : check ? (
          <>
            {(check.lines || []).length ? (
              <ul className="list-disc space-y-1 pl-5">
                {check.lines.map((l, i) => (
                  <li key={i} className={WRAP}>
                    <TextNodes nodes={planText(l)} />
                  </li>
                ))}
              </ul>
            ) : null}
            {other ? (
              <>
                <p data-fd-other-note="" className={cn(OTHER_NOTE, WRAP)}>
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn-text" aria-hidden="true" />
                  <span className="min-w-0">{otherDirectoryNote(check)}</span>
                </p>
                <div className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    id={boxId}
                    data-fd-recheck-confirm=""
                    checked={confirmed}
                    disabled={phase !== 'idle'}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    aria-describedby={boxId + '-d'}
                    className="shrink-0"
                    style={{ minWidth: 'var(--pc-touch)', minHeight: 'var(--pc-touch)' }}
                  />
                  <div className="min-w-0 pt-2">
                    <label htmlFor={boxId} className="font-medium">
                      {CONFIRM_LABEL}
                    </label>
                    <div id={boxId + '-d'} className="text-text-muted">
                      {CONFIRM_NOTE}
                    </div>
                  </div>
                </div>
              </>
            ) : null}
          </>
        ) : checkErr ? (
          <p role="alert" className={cn('text-danger-text', WRAP)}>
            {checkErr.text}
          </p>
        ) : (
          <p className="text-text-muted">{CHECKING}</p>
        )}
      </div>
      <div data-fd-op="" className="min-w-0">
        {phase === 'stored' ? (
          <p role="status" className="flex items-start gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            <span>{STORED}</span>
          </p>
        ) : null}
        {applyErr ? <RefusalAgain refusal={applyErr} onAgain={again} again="Check again" /> : null}
      </div>
    </FolderDialog>
  );
}
