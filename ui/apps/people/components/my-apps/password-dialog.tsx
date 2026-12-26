'use client';

/**
 * The file-share password, shown once (web/myapps.js showPassword; the
 * mockup's pw_dlg), with ShownOnceSecret's rules and this page's hooks:
 * the password lives only in the caller's React state (passed in), never
 * in storage, the URL, the TanStack cache or a log. "I've saved it", Esc,
 * the × and pagehide all call onClose, which must drop it (the caller sets
 * its state to null, so the node goes). An outside click doesn't close it.
 */
import * as React from 'react';
import { Copy, Lock } from 'lucide-react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
} from '@portcullis/ui';

export interface PasswordDialogProps {
  /** The app's name (text). */
  name: string;
  password: string;
  /** Must drop the password. */
  onClose: () => void;
}

const TOUCH = { minHeight: 'var(--pc-touch)' } as const;

export function PasswordDialog({ name, password, onClose }: PasswordDialogProps) {
  const [copyStatus, setCopyStatus] = React.useState('');
  const onCloseRef = React.useRef(onClose);
  React.useLayoutEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  React.useEffect(() => {
    const drop = () => onCloseRef.current();
    window.addEventListener('pagehide', drop);
    return () => window.removeEventListener('pagehide', drop);
  }, []);

  const copy = () => {
    const unavailable = "Copy isn't available here: select the password and copy it.";
    let p: Promise<void> | undefined;
    try {
      p = navigator.clipboard?.writeText(password);
    } catch {
      p = undefined;
    }
    if (!p) {
      setCopyStatus(unavailable);
      return;
    }
    p.then(
      () => setCopyStatus('Copied.'),
      () => setCopyStatus('Copy failed: select the password and copy it.')
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        closeProps={PD_DIALOG_CLOSE}
        className="ma-pw-dialog max-md:max-w-[calc(100vw-1rem)]"
        onPointerDownOutside={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle id={PD_DIALOG_TITLE_ID} className="flex items-center gap-2 pr-10 leading-snug">
            <Lock className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">Your file-share password for {name}</span>
          </DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-3 text-left text-text">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <code
                  className="ma-pw min-w-0 break-all rounded border border-border bg-surface-2 px-2.5 py-1.5 font-mono text-sm select-all"
                  data-ma-pw=""
                >
                  {password}
                </code>
                <Button type="button" variant="outline" size="sm" data-ma-pw-act="copy" onClick={copy} style={TOUCH}>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  Copy
                </Button>
              </div>
              <p className="text-sm">
                <b>This is the only time it is shown.</b> Save it in your Mac&apos;s Keychain when {name} asks. It works
                only for {name} on this server.
              </p>
              <div className="text-sm text-text-muted" data-ma-pw-status="" role="status">
                {copyStatus}
              </div>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" data-ma-pw-act="done" onClick={onClose} style={TOUCH}>
            I&apos;ve saved it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
