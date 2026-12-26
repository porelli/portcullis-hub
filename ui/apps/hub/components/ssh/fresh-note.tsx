'use client';

/**
 * The on-demand fresh sign-in note (data-ssh-fresh, the old ssh.js
 * write()): a save answered fresh_auth_required shows "This change needs a
 * fresh sign-in." (plus the sheet's own reason) and Confirm with a fresh
 * sign-in. Its click calls retry({onStatus}) at once, so the popup opens
 * inside the click; Plan 1's status text shows while it runs, and a
 * failure shows its text inline (role="alert"). A cancelled sign-in shows
 * nothing.
 */
import * as React from 'react';
import { Lock } from 'lucide-react';
import { Button } from '@portcullis/ui';
import type { FreshOptions } from '../../lib/access/fresh';

export interface FreshNoteProps {
  /** useFreshRetry's retry (and what follows a save): called from the click. */
  retry: (opts?: FreshOptions) => Promise<unknown>;
  /** The sheet's reason, e.g. "switching host certificates off changes what people's machines trust." */
  reason?: string;
  /** The whole sentence instead of "This change needs a fresh sign-in." (and the reason), e.g. Settings → SSH's own words. */
  text?: string;
}

export function FreshNote({ retry, reason, text }: FreshNoteProps) {
  const [status, setStatus] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const live = React.useRef(true);
  React.useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const onClick = () => {
    setError('');
    setBusy(true);
    // No await before retry(): it opens the popup synchronously.
    retry({ onStatus: (t) => live.current && setStatus(t) }).then(
      () => {
        if (!live.current) return;
        setBusy(false);
        setStatus('');
      },
      (err: unknown) => {
        if (!live.current) return;
        setBusy(false);
        setStatus('');
        setError(err instanceof Error ? err.message : String(err));
      }
    );
  };

  return (
    <div data-ssh-fresh="" className="flex flex-col gap-2 rounded border border-warn/60 bg-warn/10 p-3 text-sm">
      <p>{text ? text : reason ? `This change needs a fresh sign-in: ${reason}` : 'This change needs a fresh sign-in.'}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button write type="button" size="sm" onClick={onClick} disabled={busy}>
          <Lock className="h-4 w-4" aria-hidden="true" />
          Confirm with a fresh sign-in
        </Button>
        <span role="status" className="text-text-muted">
          {status}
        </span>
      </div>
      {error && (
        <p role="alert" className="text-danger-text">
          {error}
        </p>
      )}
    </div>
  );
}
