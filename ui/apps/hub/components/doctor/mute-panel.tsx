'use client';

/**
 * <MutePanel fp token> (the old doctor.js openMute / mute, the Plan 5
 * mockup's mute panel): "Why mute it?" (data-dr-reason, at most 200
 * characters, focused on open), Cancel and Mute (data-dr-mute-go); Enter
 * submits, as before. An empty reason is refused here ("Give a reason.").
 * The token is the finding as shown: one that changed since (its severity
 * rose) is refused with a 409, never muted unseen, and offers Run the
 * doctor again. A mute that took closes the panel (the report is read
 * again, and the card moves to the muted fold).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Input, useCanWrite } from '@portcullis/ui';
import { invalidateDoctor, useMute } from '../../lib/doctor/queries';
import { ERROR_BOX, PANEL, errorOf } from './fix-panel';

export const MUTE_CONFLICT = "This finding changed since you opened it (its severity rose). It wasn't muted.";

export interface MutePanelProps {
  fp: string;
  token: string;
  onClose: () => void;
}

export function MutePanel({ fp, token, onClose }: MutePanelProps) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const mute = useMute();
  const titleId = React.useId();
  const inputId = React.useId();
  const input = React.useRef<HTMLInputElement>(null);
  const [reason, setReason] = React.useState('');
  const [error, setError] = React.useState<{ message: string; conflict: boolean } | null>(null);

  React.useEffect(() => input.current?.focus(), []);

  const submit = () => {
    if (!canWrite || mute.isPending) return;
    const r = reason.trim();
    if (!r) {
      setError({ message: 'Give a reason.', conflict: false });
      return;
    }
    setError(null);
    mute.mutateAsync({ fp, reason: r, token }).then(onClose, (err: unknown) => {
      const e = errorOf(err, 'apply');
      setError(e.status === 409 ? { message: MUTE_CONFLICT, conflict: true } : { message: e.message, conflict: false });
    });
  };

  const reload = () => {
    onClose();
    void invalidateDoctor(qc);
  };

  return (
    <section aria-labelledby={titleId} className={PANEL}>
      <h3 id={titleId} className="font-semibold">
        Mute this finding
      </h3>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 space-y-1 sm:max-w-md">
          <label htmlFor={inputId} className="block text-sm">
            Why mute it?
          </label>
          <Input
            ref={input}
            id={inputId}
            type="text"
            data-dr-reason=""
            maxLength={200}
            placeholder="known, handled by the firewall"
            spellCheck
            value={reason}
            disabled={mute.isPending}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              submit();
            }}
          />
        </div>
        <Button type="button" size="sm" variant="outline" data-dr-cancel="" className="max-sm:w-full" onClick={onClose}>
          Cancel
        </Button>
        <Button
          write
          type="button"
          size="sm"
          data-dr-mute-go=""
          disabled={mute.isPending}
          className="max-sm:w-full"
          onClick={submit}
        >
          Mute
        </Button>
      </div>
      <p className="text-sm text-text-muted">
        A muted finding comes back by itself when what produced it changes. Everyone with Hub access sees who muted it
        and why.
      </p>
      <div data-dr-op="" className="space-y-2">
        {error && (
          <div role="alert" className={ERROR_BOX}>
            {error.message}
          </div>
        )}
        {error?.conflict && (
          <Button type="button" size="sm" variant="outline" data-dr-reload="" className="max-sm:w-full" onClick={reload}>
            Run the doctor again
          </Button>
        )}
      </div>
    </section>
  );
}
