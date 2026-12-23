'use client';

import * as React from 'react';
import { Eye, ExternalLink, Loader, XCircle } from 'lucide-react';
import { Button } from '@portcullis/ui';
import { api, unwrap, type MailAdminViewResponse } from '@portcullis/api';
import { adminViewWarning, openAdminView } from '../../lib/mail/admin-view';

// The Mail tab's card and heading classes (mail-tab.tsx; kept here, as that
// file imports this one).
const CARD = 'rounded-lg border border-border bg-surface p-4 text-sm';
const H2 = 'mb-2 text-base font-semibold';

export interface AdminViewCardProps {
  /**
   * The mail provider's label (e.g., "Stalwart"). Used in the warning and
   * button text.
   */
  label?: string;
  /**
   * The post function that asks the Hub for a ticket. If not provided, a
   * default implementation using the API client will be used.
   */
  onPost?: () => Promise<unknown>;
}

/**
 * AdminViewCard shows the warning and the "Open ... admin (read-only)" button
 * for the mail server's own admin screen. The card has an amber left border.
 * Contract §19.13.
 */
export function AdminViewCard({ label, onPost }: AdminViewCardProps) {
  const [isOpening, setIsOpening] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleOpen = async () => {
    setError(null);
    setIsOpening(true);

    try {
      const result = await openAdminView({
        open: window.open.bind(window),
        post: onPost || (async () => {
          // Default implementation using the typed API client
          return unwrap<MailAdminViewResponse>(await api.POST('/api/mail/admin-view', { body: {} }));
        }),
      });

      if (result === 'blocked') {
        setError(
          "Your browser blocked the admin view's new tab. Allow pop-ups for this page, then click again. (No ticket was asked for.)"
        );
      }
      // If 'opened', the hand-over is happening in the background; we keep
      // the opening state until it completes or fails
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsOpening(false);
    }
  };

  const displayLabel = label || 'the mail server';
  const warning = adminViewWarning(label);

  return (
    <section
      className={CARD}
      data-mail-admin-view=""
      data-testid="mail-admin-view"
      style={{ borderLeft: '3px solid var(--pc-warn)' }}
    >
      <h2 className={`${H2} flex items-center gap-2`}>
        <Eye className="h-5 w-5" aria-hidden="true" />
        The mail server&apos;s own admin screen
      </h2>

      <p
        className="text-sm text-text-muted mb-3"
        data-mail-admin-view-warning=""
        data-testid="mail-admin-view-warning"
      >
        {warning}
      </p>

      <Button
        variant="default"
        onClick={handleOpen}
        disabled={isOpening}
        write
        data-mail-admin-view-open=""
        data-testid="mail-admin-view-open"
        className="mb-2"
      >
        {isOpening ? (
          <>
            <Loader className="h-4 w-4 animate-spin" aria-hidden="true" />
            Opening the admin view…
          </>
        ) : (
          <>
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            Open {displayLabel}&apos;s admin (read-only)
          </>
        )}
      </Button>

      {isOpening && (
        <p className="text-sm text-text-muted mt-2 mb-2">
          A new tab opens. Its one-time ticket is handed to it directly (valid 60 s), never put in a
          URL. The opening is audited.
        </p>
      )}

      {error && (
        <div role="alert" className="text-sm text-danger-text mt-3 flex items-start gap-2">
          <XCircle className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <p className="text-sm text-text-muted mt-3">Full administrators only.</p>
    </section>
  );
}
