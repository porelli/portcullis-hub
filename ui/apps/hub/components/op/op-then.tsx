'use client';

/**
 * <OpThen instance record onShow>: once the operation shown has ended, the
 * instance's current record (GET …/op without op_id) is read 2000 ms later
 * and every 2000 ms after (the old opThen; paused while the tab is
 * hidden). When it is a newer operation's, the sheet says
 * "then: <short> (<phase>) show" (data-opp-then) and *show* opens it.
 */
import * as React from 'react';
import { api, unwrap, type OpRecord } from '@portcullis/api';
import { usePoll } from '@portcullis/ui';
import { opPhase, opWords, type OpPhase } from './op-words';

export const THEN_MS = 2000;

/** The old OPP_THEN_STATE: a phase in words. */
const THEN_STATE: Record<OpPhase, string> = {
  running: 'running',
  stopping: 'stopping',
  ok: 'ok',
  stopped: 'stopped',
  undo_failed: 'undo failed',
  interrupted: 'interrupted',
  failed: 'failed',
};

export interface OpThenProps {
  instance: string;
  /** The operation the sheet shows. */
  record: OpRecord;
  onShow: (opId: string) => void;
}

export function OpThen({ instance, record, onShow }: OpThenProps) {
  const ended = !record.running;
  // The first check waits THEN_MS after the end, as the old panel's did.
  const [armedFor, setArmedFor] = React.useState<string | null>(null);
  const key = record.op_id ?? '';
  React.useEffect(() => {
    if (!ended) return;
    const t = window.setTimeout(() => setArmedFor(key), THEN_MS);
    return () => window.clearTimeout(t);
  }, [ended, key]);
  const armed = ended && armedFor === key;

  const current = usePoll(
    ['op-record', instance, 'then'],
    async () => unwrap<OpRecord>(await api.GET('/api/instances/{id}/op', { params: { path: { id: instance } } })),
    THEN_MS,
    { enabled: armed }
  );
  const next = armed ? current.data : undefined;
  if (!next || !next.op || !next.op_id || next.op_id === record.op_id) return null;

  return (
    <p data-opp-then-line="" className="rounded border border-border px-3 py-2 text-sm text-text-muted">
      then: {opWords(next.op, next).short} ({THEN_STATE[opPhase(next)] ?? 'ended'}){' '}
      <button
        type="button"
        data-opp-then=""
        className="inline-flex items-center text-accent underline-offset-2 hover:underline"
        style={{ minHeight: 'var(--pc-touch)' }}
        onClick={() => onShow(next.op_id!)}
      >
        show
      </button>
    </p>
  );
}
