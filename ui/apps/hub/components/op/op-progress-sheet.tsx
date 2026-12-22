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
import type { OpRecord } from '@portcullis/api';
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
import { useLastOpRecord, useOpRecord, useStopOp } from '../../lib/updates/queries';
import { OpSteps } from './op-steps';
import { opPhase, opWords, stopRefusal, type OpPhase, type OpWords } from './op-words';

const KEEPS_GOING = 'you can close this, it keeps going';

/**
 * An absolute timestamp on the browser's local clock: "14:21" today,
 * "Dec 21 14:21" on another day (the rule of the model's last-sync time).
 */
export function opClock(iso: string | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const today =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (today) return time;
  return `${d.toLocaleDateString('en-US', { month: 'short' })} ${d.getDate()} ${time}`;
}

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
}

export function OpProgressSheet({ instance, opId, onClose }: OpProgressSheetProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const last = useLastOpRecord(instance, { enabled: !opId });
  const id = opId ?? last.data?.op_id;
  const op = useOpRecord(instance, id, 'sheet');
  const record = op.data ?? (opId ? undefined : last.data);
  const error = op.error ?? last.error;
  const stop = useStopOp(instance);

  const [confirming, setConfirming] = React.useState(false);
  const [notice, setNotice] = React.useState('');
  const titleRef = React.useRef<HTMLHeadingElement>(null);
  const keepRef = React.useRef<HTMLButtonElement>(null);
  const stopRef = React.useRef<HTMLButtonElement>(null);
  const closeRef = React.useRef<HTMLButtonElement>(null);
  const pendingFocus = React.useRef<'keep' | 'stop' | 'close' | null>(null);

  const phase = record ? opPhase(record) : null;
  const words = opWords(record?.op ?? '');
  const title = record && phase ? words.title(instance, phase) : instance;

  // The live region speaks when the phase changes, never on a poll that
  // leaves it as it was (nor on the first record).
  const [live, setLive] = React.useState<{ phase: OpPhase | null; text: string }>({ phase: null, text: '' });
  if (phase && phase !== live.phase) setLive({ phase, text: live.phase ? title : '' });

  const sending = stop.isPending;
  const canStop =
    !!record?.running && !!record.stoppable && !record.point_of_no_return && !record.stopping && !sending;
  const stoppingShown = !!record?.running && (!!record.stopping || sending);
  const showConfirm = confirming && canStop;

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
    stop.mutate(sent, {
      onSuccess: ({ refused, record: r }) => {
        if (refused) setNotice(`Stop refused: ${stopRefusal(r, sent)}`);
      },
      onError: (e) => setNotice(`Stop failed: ${e instanceof Error ? e.message : String(e)}`),
    });
  };

  let sub: React.ReactNode;
  if (record && phase) sub = <SubLine record={record} phase={phase} words={words} />;
  else if (error) sub = `The operation can't be read right now: ${error.message}`;
  else sub = 'Loading…';

  const footerButton = 'w-full md:w-auto';

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        className={cn('flex flex-col gap-0 p-0', wide ? 'w-full! sm:max-w-md!' : 'max-h-[85dvh]')}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          titleRef.current?.focus();
        }}
      >
        <div className="border-b border-border p-4 pr-14">
          <SheetTitle ref={titleRef} tabIndex={-1} className="focus:outline-none">
            {title}
          </SheetTitle>
          <SheetDescription className="mt-1">{sub}</SheetDescription>
        </div>
        <p aria-live="polite" className="sr-only">
          {live.text}
        </p>
        {/* Scrolls when the steps overflow (a phone): a named region in the tab
            order, so the keyboard can scroll it (axe scrollable-region-focusable). */}
        <div
          role="region"
          aria-label="Steps"
          tabIndex={0}
          data-opp-body=""
          className="min-h-0 flex-1 overflow-y-auto p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          {notice && (
            <p role="status" className="mb-3 rounded border border-danger px-3 py-2 text-sm">
              {notice}
            </p>
          )}
          {record && <OpSteps record={record} app={instance} />}
        </div>
        <div className="sticky bottom-0 flex flex-col gap-2 border-t border-border bg-surface p-4 md:flex-row md:items-center md:justify-end">
          {showConfirm ? (
            <>
              <p id="opp-confirm-q" className="text-sm md:mr-auto">
                Stop {lcFirst(words.ing)} {instance} and undo what it did?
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
                Yes, stop
              </Button>
            </>
          ) : (
            <>
              {canStop && (
                <Button ref={stopRef} write variant="danger" size="lg" className={footerButton} data-opp-stop onClick={askStop}>
                  <Square aria-hidden="true" className="h-4 w-4" />
                  Stop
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
