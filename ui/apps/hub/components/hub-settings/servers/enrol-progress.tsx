'use client';

/**
 * <EnrolProgress poll open?> (was web/servers.js stepsHtml and the code
 * dialog's progress panel; the Servers mockup's code_dlg "Progress"): the
 * enrolment op at poll, read through useEnrolmentOp (every 2 s while it
 * runs, 5 s after a failed read, only while open; an unsafe URL is never
 * read). The op record never holds the join code.
 *
 * - One <li data-step="<key>" data-state="<state>"> per step: a lucide icon
 *   per state (hidden), the state in words ("done: "), the label and its
 *   detail. An unknown state shows its own text.
 * - Once the op ends: "done" (success), or its error ("stopped" without
 *   one), in data-srv-progress-end; onEnd(ok) is told once (the join
 *   dialog drops the code after a done).
 *
 * Labels, details and the error are server text: text nodes only.
 */
import * as React from 'react';
import { Check, Circle, Loader2, Minus, X, type LucideIcon } from 'lucide-react';
import { Badge } from '@portcullis/ui';
import { stepsRows } from '../../../lib/hub-settings/servers/model';
import { useEnrolmentOp } from '../../../lib/hub-settings/servers/queries';

/** A step's state in words (the screen reader's, and the icon's meaning). */
export const STATE_WORDS: Readonly<Record<string, string>> = {
  done: 'done',
  running: 'running',
  waiting: 'waiting',
  failed: 'failed',
  stopped: 'stopped',
  undone: 'undone',
};

const ICONS: Readonly<Record<string, { icon: LucideIcon; cls: string }>> = {
  done: { icon: Check, cls: 'text-success-text' },
  running: { icon: Loader2, cls: 'motion-safe:animate-spin text-info-text' },
  failed: { icon: X, cls: 'text-danger-text' },
  stopped: { icon: Minus, cls: 'text-text-muted' },
  undone: { icon: Minus, cls: 'text-text-muted' },
};

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export function EnrolProgress({
  poll,
  open = true,
  onEnd,
}: {
  poll: string | undefined | null;
  open?: boolean;
  /** Told once when the op ends: ok true for done, false for an error or a stop. */
  onEnd?: (ok: boolean) => void;
}) {
  const q = useEnrolmentOp(poll, open);
  const { rows, end } = stepsRows(q.data);
  const ended = end ? end.ok : null;
  const told = React.useRef(false);
  React.useEffect(() => {
    if (ended === null || told.current) return;
    told.current = true;
    onEnd?.(ended);
  }, [ended, onEnd]);

  if (!q.data) {
    return (
      <p role="status" className="text-sm text-text-muted [overflow-wrap:anywhere]">
        {q.error ? `The progress couldn't be read: ${q.error.message}. Trying again…` : 'Waiting for the first report…'}
      </p>
    );
  }
  return (
    <div className="min-w-0 space-y-2">
      <ol className="min-w-0 space-y-1 text-sm">
        {rows.map((r, i) => {
          const { icon: Icon, cls } = has(ICONS, r.state) ? ICONS[r.state]! : { icon: Circle, cls: 'text-text-muted' };
          return (
            <li key={r.key + i} data-step={r.key} data-state={r.state} className="flex min-w-0 items-start gap-2">
              <Icon className={'mt-0.5 h-4 w-4 shrink-0 ' + cls} aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="sr-only">{(has(STATE_WORDS, r.state) ? STATE_WORDS[r.state] : r.state) + ': '}</span>
                {r.label}
                {r.detail ? <span className="text-text-muted"> {r.detail}</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
      {end ? (
        end.ok ? (
          <div>
            <Badge variant="success" data-srv-progress-end="" className="inline-flex">
              {end.text}
            </Badge>
          </div>
        ) : (
          <p data-srv-progress-end="" className="text-sm text-warn-text [overflow-wrap:anywhere]">
            {end.text}
          </p>
        )
      ) : null}
    </div>
  );
}
