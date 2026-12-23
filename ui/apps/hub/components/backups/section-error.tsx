'use client';

/**
 * <SectionError error onRetry>: one Backups section's read failed. It shows
 * in place of that section's content, and Try again refetches only its
 * query: the other sections load on their own.
 */
import * as React from 'react';
import { Button } from '@portcullis/ui';

export function SectionError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const message = (error.message || 'Failed').replace(/\.+$/, '');
  return (
    <div
      role="alert"
      data-bk-section-error=""
      className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
    >
      <span>Can&apos;t be read: {message}. The other sections still load.</span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
