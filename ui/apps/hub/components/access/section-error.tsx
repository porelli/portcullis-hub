'use client';

/**
 * <SectionError error onRetry what>: one Access read failed (the Access
 * mockups' error state): "The <what> couldn't be loaded: <status>
 * <message>." with Try again, which refetches only that read. The status
 * is an ApiError's HTTP status; a network failure has none.
 */
import * as React from 'react';
import { ApiError } from '@portcullis/api';
import { Button } from '@portcullis/ui';

export interface SectionErrorProps {
  error: Error;
  onRetry: () => void;
  /** "SSH settings", "hosts", "VPN devices"… */
  what: string;
}

export function SectionError({ error, onRetry, what }: SectionErrorProps) {
  const message = (error.message || 'failed').trim().replace(/\.+$/, '');
  const status = error instanceof ApiError && error.status ? `${error.status} ` : '';
  return (
    <div
      role="alert"
      data-access-error=""
      className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
    >
      <span className="min-w-0 break-words">
        The {what} couldn&apos;t be loaded: {status}
        {message}.
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
