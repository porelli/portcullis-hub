'use client';

/**
 * The shown-once enrolment code (data-ssh-code-box, the old ssh.js
 * showCode()). The code lives only in this dialog's React state: never in
 * the URL, storage or the query cache. A click outside doesn't close it;
 * Done and Esc do, and closing (or pagehide) drops the code from the state,
 * so no node holds it afterwards, then tells the page (onClose) to drop its
 * own copy. The textarea is focused and selected on open.
 */
import * as React from 'react';
import { AlertTriangle } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Mono,
} from '@portcullis/ui';

export const ENROL_COMMAND = 'sudo portcullis host enroll < code.txt';

// Dialogs are bottom sheets below md (the Plan 2 dialogs' classes).
export const PHONE = 'max-md:top-auto! max-md:bottom-0 max-md:left-0! max-md:max-w-none! max-md:translate-x-0! max-md:translate-y-0! max-md:rounded-b-none';

export interface CodeDialogProps {
  id: string;
  code: string;
  onClose: () => void;
}

export function CodeDialog({ id, code, onClose }: CodeDialogProps) {
  const [held, setHeld] = React.useState(code);
  const [copyNote, setCopyNote] = React.useState<{ text: string; warn: boolean } | null>(null);
  const area = React.useRef<HTMLTextAreaElement>(null);
  const closeRef = React.useRef(onClose);
  React.useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  const close = React.useCallback(() => {
    setHeld('');
    setCopyNote(null);
    if (area.current) area.current.value = '';
    closeRef.current();
  }, []);

  React.useEffect(() => {
    window.addEventListener('pagehide', close);
    return () => window.removeEventListener('pagehide', close);
  }, [close]);

  const copy = (text: string, selectOnFail: boolean) => {
    const done = () => setCopyNote({ text: 'Copied.', warn: false });
    const failed = () => {
      if (selectOnFail) {
        area.current?.focus();
        area.current?.select();
      }
      setCopyNote({ text: selectOnFail ? 'Select the code and copy it.' : 'Select the command and copy it.', warn: true });
    };
    try {
      const p = navigator.clipboard?.writeText(text);
      if (!p) failed();
      else p.then(done, failed);
    } catch {
      failed();
    }
  };

  const open = held !== '';
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      {open && (
        <DialogContent
          data-ssh-code-box=""
          className={PHONE}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            area.current?.focus();
            area.current?.select();
          }}
        >
          <DialogHeader>
            <DialogTitle className="truncate" title={`Enrol ${id}`}>
              Enrol {id}
            </DialogTitle>
            <DialogDescription>
              Enrolment code for <Mono className="break-all">{id}</Mono>. It&apos;s shown once and works for 15 minutes.
              Save it on the host as <Mono>code.txt</Mono> and run:
            </DialogDescription>
          </DialogHeader>
          <div className="flex min-w-0 items-center gap-2 rounded border border-border bg-surface-2 p-2">
            <Mono className="min-w-0 flex-1 break-all">{ENROL_COMMAND}</Mono>
            <Button type="button" variant="outline" size="sm" onClick={() => copy(ENROL_COMMAND, false)}>
              <span aria-hidden="true">Copy</span>
              <span className="sr-only">Copy the command</span>
            </Button>
          </div>
          <textarea
            ref={area}
            data-ssh-code=""
            aria-label={`Enrolment code for ${id}`}
            readOnly
            rows={3}
            spellCheck={false}
            autoComplete="off"
            value={held}
            className="w-full resize-none break-all rounded border border-border bg-bg p-2 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          />
          <p className="flex items-start gap-2 text-sm text-warn-text">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              It isn&apos;t stored in the browser or the address bar. Closing this box drops it; get a new one from the
              host&apos;s ⋯ menu if you need it again.
            </span>
          </p>
          <p role="status" className={copyNote?.warn ? 'text-sm text-warn-text' : 'text-sm text-text-muted'}>
            {copyNote?.text ?? ''}
          </p>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => copy(held, true)}>
              Copy the code
            </Button>
            <Button type="button" onClick={close}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
}
