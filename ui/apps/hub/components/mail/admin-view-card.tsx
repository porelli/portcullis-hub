'use client';

import * as React from 'react';
import { Eye, ExternalLink, Loader } from 'lucide-react';
import { Button } from '@portcullis/ui';
import { adminViewWarning, openAdminView } from '../../lib/mail/admin-view';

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
          // Default implementation using fetch
          const response = await fetch('/api/mail/admin-view', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({}),
          });
          if (!response.ok) {
            const data = await response.json();
            throw new Error(data.error || `HTTP ${response.status}`);
          }
          return response.json();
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
      className="card"
      data-mail-admin-view=""
      data-testid="mail-admin-view"
      style={{ borderLeft: '3px solid var(--pc-warn)' }}
    >
      <h2 className="flex items-center gap-2">
        <Eye className="h-5 w-5" aria-hidden="true" />
        The mail server's own admin screen
      </h2>

      <p
        className="text-sm text-muted-foreground mb-3"
        data-mail-admin-view-warning=""
        data-testid="mail-admin-view-warning"
      >
        {warning}
      </p>

      <Button
        variant="default"
        size="sm"
        onClick={handleOpen}
        disabled={isOpening}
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
            Open {displayLabel}'s admin (read-only)
          </>
        )}
      </Button>

      {isOpening && (
        <p className="text-sm text-muted-foreground mt-2 mb-2">
          A new tab opens. Its one-time ticket is handed to it directly (valid 60 s), never put in a
          URL. The opening is audited.
        </p>
      )}

      {error && (
        <div
          className="note bad mt-3"
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '8px',
            padding: '12px',
            borderRadius: '4px',
            backgroundColor: 'var(--pc-danger-bg)',
            color: 'var(--pc-danger-text)',
          }}
        >
          <svg
            className="h-5 w-5 flex-shrink-0"
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="12" cy="12" r="10" />
            <path d="m15 9-6 6" />
            <path d="m9 9 6 6" />
          </svg>
          <span>{error}</span>
        </div>
      )}

      <p className="text-sm text-muted-foreground mt-3">Full administrators only.</p>
    </section>
  );
}
