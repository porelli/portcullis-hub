'use client';

/**
 * <JoinCodeDialog id answer node? onClose> (was web/servers.js
 * codeDialogHtml / openCodeDialog; the Servers mockup's code_dlg): the
 * join code of a server just added, shown once (data-srv-code-dialog,
 * titled #srv-code-title).
 *
 * - A worker: "Join code for <id>", "On the new server, in its Portcullis
 *   checkout, run:" and <Mono data-srv-cmd>./portcullis worker join</Mono>.
 * - A cluster node: "Join code for a <role> node", the answer's notice
 *   (data-srv-notice), its warnings as a list (data-srv-warnings), "On the
 *   new machine, run:" and the one-liner (data-srv-cmd). The one-liner
 *   never holds the code: join.sh asks for it.
 * - Then the expiry sentence, <Mono data-srv-code> with Copy, and for a
 *   node "Progress" with <EnrolProgress> (data-srv-progress), read only
 *   while this dialog shows.
 * - The buttons (data-srv-code-act): Copy code ("copy": the toast "Code
 *   copied."; a clipboard failure says COPY_FAILED inline and selects the
 *   code, logging nothing) and Done ("close").
 *
 * The shown-once rule (Plan 7f Global Constraints, Review Focus 1; Plan
 * 6's <CodeDialog>): the code lives only in this dialog's React state. A
 * click outside doesn't close it; Done, × (Close), Esc and pagehide do:
 * the state is emptied (so no node holds the code, even if the page keeps
 * passing it), any selection is dropped, then onClose tells the page to
 * drop its own copy. It never goes to the URL, storage, a toast, a log or
 * a query cache (the op record never holds it).
 *
 * Every server value (notice, warnings, command, role) is a text node.
 */
import * as React from 'react';
import { AlertTriangle, Copy } from 'lucide-react';
import type { AddServerAnswer } from '@portcullis/api';
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Mono, cn, toast } from '@portcullis/ui';
import { useHubTime } from '../../../lib/time/hub-time';
import { PHONE } from '../../ssh/code-dialog';
import { EnrolProgress } from './enrol-progress';

/** POST /api/servers' answer: §17.3's, plus a cluster node's (contract §20.1). */
export type JoinAnswer = AddServerAnswer & {
  role?: string;
  class?: string;
  site?: string;
  ingress?: boolean;
  storage?: boolean;
  warnings?: string[] | null;
  notice?: string;
  command?: string;
};

export const WORKER_COMMAND = './portcullis worker join';
export const CODE_COPIED = 'Code copied.';
export const COPY_FAILED = 'Select the code and copy it.';
export const COMMAND_COPIED = 'Command copied.';
export const COMMAND_COPY_FAILED = 'Select the command and copy it.';

const article = (w: string) => (/^[aeiou]/i.test(w) ? 'an' : 'a');

/** Select el's text, for a copy by hand. */
function selectText(el: Element | null | undefined) {
  const sel = typeof window !== 'undefined' ? window.getSelection() : null;
  if (!el || !sel) return;
  const r = document.createRange();
  r.selectNodeContents(el);
  sel.removeAllRanges();
  sel.addRange(r);
}

/** writeText, then ok or failed; a failure's reason is never read or logged. */
function writeClipboard(text: string, ok: () => void, failed: () => void) {
  try {
    const p = navigator.clipboard?.writeText(text);
    if (!p) failed();
    else p.then(ok, () => failed());
  } catch {
    failed();
  }
}

export interface JoinCodeDialogProps {
  /** The id typed in the Add sheet (the worker's title). */
  id: string;
  answer: JoinAnswer;
  /** A cluster node's answer: the one-liner, the notice, the warnings and the progress. */
  node?: boolean;
  onClose: () => void;
}

export function JoinCodeDialog({ id, answer, node = false, onClose }: JoinCodeDialogProps) {
  const { short } = useHubTime();
  const [held, setHeld] = React.useState(answer.code || '');
  const [note, setNote] = React.useState('');
  const codeBox = React.useRef<HTMLDivElement>(null);
  const cmdBox = React.useRef<HTMLDivElement>(null);
  const closeRef = React.useRef(onClose);
  React.useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  const close = React.useCallback(() => {
    setHeld('');
    setNote('');
    window.getSelection()?.removeAllRanges();
    closeRef.current();
  }, []);

  React.useEffect(() => {
    window.addEventListener('pagehide', close);
    return () => window.removeEventListener('pagehide', close);
  }, [close]);

  const copyCode = () => {
    if (!held) return;
    writeClipboard(
      held,
      () => {
        setNote('');
        toast.success(CODE_COPIED);
      },
      () => {
        selectText(codeBox.current?.querySelector('[data-srv-code]'));
        setNote(COPY_FAILED);
      }
    );
  };
  const command = node ? answer.command || '' : WORKER_COMMAND;
  const copyCommand = () =>
    writeClipboard(
      command,
      () => {
        setNote('');
        toast.success(COMMAND_COPIED);
      },
      () => {
        selectText(cmdBox.current?.querySelector('[data-srv-cmd]'));
        setNote(COMMAND_COPY_FAILED);
      }
    );

  const role = answer.role || 'cluster';
  const title = node ? `Join code for ${article(role)} ${role} node` : `Join code for ${id}`;
  const until = short(answer.expires_at);
  const warnings = (node && answer.warnings) || [];
  const open = held !== '';

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      {open && (
        <DialogContent
          data-srv-code-dialog=""
          aria-labelledby="srv-code-title"
          aria-describedby={undefined}
          className={cn(PHONE, 'max-h-dvh overflow-y-auto sm:max-w-[600px]')}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle className="pr-8 [overflow-wrap:anywhere]">
              <span id="srv-code-title">{title}</span>
            </DialogTitle>
          </DialogHeader>
          <div className="min-w-0 space-y-3 text-sm">
            {node && answer.notice ? (
              <div data-srv-notice="" className="flex items-start gap-2 rounded border border-warn/60 bg-warn/10 p-3">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn-text" aria-hidden="true" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{answer.notice}</span>
              </div>
            ) : null}
            {warnings.length ? (
              <ul data-srv-warnings="" className="space-y-1">
                {warnings.map((w, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn-text" aria-hidden="true" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{w}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <p>{node ? 'On the new machine, run:' : 'On the new server, in its Portcullis checkout, run:'}</p>
            <div ref={cmdBox} className="flex min-w-0 items-center gap-2 rounded border border-border bg-surface-2 p-2">
              <Mono data-srv-cmd="" className="min-w-0 flex-1 break-all">
                {command}
              </Mono>
              <Button type="button" variant="ghost" size="sm" onClick={copyCommand}>
                <Copy className="h-4 w-4" aria-hidden="true" />
                <span aria-hidden="true">Copy</span>
                <span className="sr-only">Copy the command</span>
              </Button>
            </div>
            <p>
              {node
                ? `and paste this code when the script asks (never on the command line). It works once, until ${until}. It's shown only here: closing this box forgets it.`
                : `and paste this code when it asks. It works once, until ${until}. It's shown only here: closing this box forgets it.`}
            </p>
            <div ref={codeBox} className="flex min-w-0 items-center gap-2 rounded border border-border bg-surface-2 p-2">
              <Mono data-srv-code="" className="min-w-0 flex-1 break-all">
                {held}
              </Mono>
              <Button type="button" variant="ghost" size="sm" onClick={copyCode}>
                <Copy className="h-4 w-4" aria-hidden="true" />
                <span aria-hidden="true">Copy</span>
                <span className="sr-only">Copy the code</span>
              </Button>
            </div>
            {node ? (
              <>
                <h3 className="text-sm font-medium">Progress</h3>
                <div data-srv-progress="">
                  <EnrolProgress poll={answer.poll} open={open} />
                </div>
              </>
            ) : null}
            <p role="status" className={note ? 'text-warn-text' : 'text-text-muted'}>
              {note}
            </p>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" data-srv-code-act="copy" onClick={copyCode}>
              <Copy className="h-4 w-4" aria-hidden="true" />
              Copy code
            </Button>
            <Button type="button" data-srv-code-act="close" onClick={close}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
