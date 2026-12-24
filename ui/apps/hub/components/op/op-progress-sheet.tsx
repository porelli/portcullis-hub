'use client';

/**
 * <OpProgressSheet instance opId onClose>: one operation's progress
 * (contract §11.7), generic over every op (Plan 3 reuses it). A right-hand
 * sheet from md up, a bottom sheet below, with a sticky footer: Stop (an
 * inline confirm, Keep going focused) and Close ("it keeps going"). The
 * record polls every second while it runs (useOpRecord 'sheet'); an
 * aria-live region announces phase changes only.
 */
import * as React from 'react';
import { Square } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, type InstanceView, type OpRecord } from '@portcullis/api';
import {
  Button,
  Mono,
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
  cn,
  useMediaQuery,
} from '@portcullis/ui';
import { opClock } from '../../lib/updates/format';
import { useLastOpRecord, useOpRecord, useStopOp } from '../../lib/updates/queries';
import { instName, type CatalogMap } from '../../lib/apps/model';
import { OpSteps } from './op-steps';
import { OpThen } from './op-then';
import { STOP_QUESTIONS, opPhase, opWords, stopRefusal, type OpPhase, type OpWords } from './op-words';
import { opEndpoints } from './op-endpoints';

const KEEPS_GOING = 'you can close this, it keeps going';

function Clock({ iso }: { iso: string | undefined }) {
  return <Mono>{opClock(iso)}</Mono>;
}

function SubLine({ record, phase, words }: { record: OpRecord; phase: OpPhase; words: OpWords }) {
  const start = record.steps?.find((s) => s.started_at)?.started_at ?? record.at;
  const started = (
    <>
      Started by {record.actor || words.nobody} at <Clock iso={start} />
    </>
  );
  const stoppedBy = (
    <>
      Stopped by {record.stopped_by || 'the Hub'} at <Clock iso={record.stopped_at} />
    </>
  );
  switch (phase) {
    case 'running':
      return (
        <>
          {started} · {KEEPS_GOING}
        </>
      );
    case 'stopping':
      return (
        <>
          {stoppedBy} · {KEEPS_GOING}
        </>
      );
    case 'stopped':
      return (
        <>
          {stoppedBy} · {words.stopped}
        </>
      );
    case 'undo_failed':
      return stoppedBy;
    case 'interrupted':
      return started;
    default:
      return (
        <>
          {started} · ended at <Clock iso={record.at} />
        </>
      );
  }
}

const lcFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export interface OpProgressSheetProps {
  instance: string;
  /** The operation; without it, the instance's last one. */
  opId?: string;
  onClose: () => void;
  /** Opens another operation of the instance (the "then:" note's show). */
  onOpen?: (opId: string) => void;
}

/** The instance's name as the Apps list says it, from the cached list (else its id). */
function useInstanceName(instance: string): string {
  const qc = useQueryClient();
  const list = qc.getQueryData<InstanceView[]>(['instances']);
  const inst = list?.find((i) => i.id === instance);
  return inst ? instName(inst, qc.getQueryData<CatalogMap>(['templates'])) : instance;
}

export function OpProgressSheet({ instance, opId, onClose, onOpen }: OpProgressSheetProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const last = useLastOpRecord(instance, { enabled: !opId });
  const id = opId ?? last.data?.op_id;
  const op = useOpRecord(instance, id, 'sheet');
  const name = useInstanceName(instance);
  const fetched = op.data ?? (opId ? undefined : last.data);
  const error = op.error ?? last.error;
  // Asked by op id: a 404 means the Hub no longer keeps it (rotated away);
  // another op id's answer is never shown as this one's.
  const gone = !!id && op.error instanceof ApiError && op.error.status === 404;
  const otherOp = !gone && !!fetched && !!id && fetched.op_id !== id;
  const record: OpRecord | undefined = otherOp
    ? undefined
    : gone
      ? { ...(fetched ?? { op: '', at: '' }), op_id: id, running: false, stopping: false, stoppable: false, ok: false }
      : fetched;
  const stop = useStopOp(instance);
  const [stopSent, setStopSent] = React.useState(false);

  const [confirming, setConfirming] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const titleRef = React.useRef<HTMLHeadingElement>(null);
  const keepRef = React.useRef<HTMLButtonElement>(null);
  const stopRef = React.useRef<HTMLButtonElement>(null);
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const pendingFocus = React.useRef<'keep' | 'stop' | 'close' | null>(null);

  const phase = record ? opPhase(record) : null;
  const words = opWords(record?.op ?? '', record);
  let title = name;
  if (gone) title = `${words.ing} ${name} — its record is no longer kept`;
  else if (record && phase) title = words.title(name, phase);

  // The live region speaks when the phase changes, never on a poll that
  // leaves it as it was (nor on the first record).
  const [live, setLive] = React.useState<{ phase: OpPhase | null; text: string }>({ phase: null, text: '' });
  if (phase && phase !== live.phase) setLive({ phase, text: live.phase ? title : '' });

  const sending = stop.isPending;
  // A running op, or one that ended half-undone (interrupted, its undo
  // failed): Stop undoes what is left.
  const resumable = phase === 'interrupted' || phase === 'undo_failed';
  const hasStopEndpoint = !!opEndpoints(instance).stop;
  const canStop =
    !gone &&
    hasStopEndpoint &&
    (!!record?.running || resumable) &&
    !!record?.stoppable &&
    !record.point_of_no_return &&
    !record.stopping &&
    !sending;
  const stoppingShown = !!record && (!!record.running || resumable) && (!!record.stopping || sending);
  const showConfirm = confirming && canStop;
  // The op's own question when its Stop undoes nothing (a measurement keeps what it measured).
  const stopAsk = STOP_QUESTIONS[record?.op ?? ''] ?? {
    q: `Stop ${lcFirst(words.ing)} ${name} and undo what it did?`,
    yes: 'Yes, stop',
  };

  React.useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    ({ keep: keepRef, stop: stopRef, close: closeRef })[target].current?.focus();
  });

  const askStop = () => {
    pendingFocus.current = 'keep';
    setConfirming(true);
  };
  const keepGoing = () => {
    pendingFocus.current = 'stop';
    setConfirming(false);
  };
  const yesStop = () => {
    if (!record?.op_id) return;
    const sent = record.op_id;
    pendingFocus.current = 'close';
    setConfirming(false);
    setNotice('');
    setStopSent(true);
    stop.mutate(sent, {
      onSuccess: ({ refused, record: r }) => {
        if (refused) setNotice(`Stop refused: ${stopRefusal(r, sent)}`);
      },
      onError: (e) => setNotice(`Stop failed: ${e instanceof Error ? e.message : String(e)}`),
    });
  };

  let sub: React.ReactNode;
  if (otherOp) sub = "The record can't be read right now: the Hub answered another operation.";
  else if (gone) sub = fetched?.at ? <SubLine record={record!} phase="interrupted" words={words} /> : '';
  else if (record && phase) sub = <SubLine record={record} phase={phase} words={words} />;
  else if (error) sub = `The operation can't be read right now: ${error.message}`;
  else sub = 'Loading…';

  const footerButton = 'w-full md:w-auto';

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        id="op-panel"
        className={cn('flex flex-col gap-0 p-0', wide ? 'w-full! sm:max-w-md!' : 'max-h-[85dvh]')}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          titleRef.current?.focus();
        }}
      >
        <div className="border-b border-border p-4 pr-14">
          {/* The old ids on spans inside Radix's title and description, whose
              own ids label and describe the dialog. */}
          <SheetTitle ref={titleRef} tabIndex={-1} className="[overflow-wrap:anywhere] focus:outline-none">
            <span id="opp-title">{title}</span>
          </SheetTitle>
          <SheetDescription className="mt-1">
            <span id="opp-sub">{sub}</span>
          </SheetDescription>
        </div>
        <p id="opp-live" aria-live="polite" className="sr-only">
          {live.text}
        </p>
        {/* Scrolls when the steps overflow (a phone): a named region in the tab
            order, so the keyboard can scroll it (axe scrollable-region-focusable). */}
        <div
          role="region"
          aria-label="Steps"
          tabIndex={0}
          id="opp-body"
          data-opp-body=""
          className="min-h-0 flex-1 overflow-y-auto p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          {notice && (
            <p role="status" className="mb-3 rounded border border-danger px-3 py-2 text-sm">
              {notice}
            </p>
          )}
          {record && (
            <OpSteps record={record} instance={instance} onLeave={onClose} stopSent={stopSent} gone={gone} />
          )}
          {record && !gone && !record.running && onOpen && (
            <div className="mt-3">
              <OpThen instance={instance} record={record} onShow={onOpen} />
            </div>
          )}
        </div>
        <div
          id="opp-actions"
          className="sticky bottom-0 flex flex-col gap-2 border-t border-border bg-surface p-4 md:flex-row md:items-center md:justify-end"
        >
          {showConfirm ? (
            <>
              <p id="opp-confirm-q" className="text-sm md:mr-auto">
                {stopAsk.q}
              </p>
              <Button ref={keepRef} variant="outline" size="lg" className={footerButton} data-opp-stop-cancel onClick={keepGoing}>
                Keep going
              </Button>
              <Button
                write
                variant="danger"
                size="lg"
                className={footerButton}
                data-opp-stop-go
                aria-describedby="opp-confirm-q"
                onClick={yesStop}
              >
                {stopAsk.yes}
              </Button>
            </>
          ) : (
            <>
              {canStop && (
                <Button ref={stopRef} write variant="danger" size="lg" className={footerButton} data-opp-stop onClick={askStop}>
                  <Square aria-hidden="true" className="h-4 w-4" />
                  {phase === 'undo_failed' ? 'Stop again' : 'Stop'}
                </Button>
              )}
              {stoppingShown && (
                <Button variant="danger" size="lg" className={footerButton} disabled>
                  Stopping…
                </Button>
              )}
              <SheetClose asChild>
                <Button ref={closeRef} variant="outline" size="lg" className={footerButton} data-opp-close>
                  Close
                </Button>
              </SheetClose>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
